import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ball } from './api';
import { isBig } from './text';
import { GENERAL, MAX_SCORE, NAMES, PLAYER, TEAMS, VOICE_PATH, slug } from './voiceLines';

export const canSpeak = typeof window !== 'undefined' && 'AudioContext' in window;

const surname = (name: string) => name.split(' ').pop()!;
const lastPick = new Map<string, number>();
let lastNamed = '';

/** One of the ways to say it, never the same one twice in a row. */
function pick(key: string, count: number): number {
  let i = Math.floor(Math.random() * count);
  if (count > 1 && i === lastPick.get(key)) i = (i + 1) % count;
  lastPick.set(key, i);
  return i;
}
const general = (k: string) => `${k}-${pick(k, GENERAL[k].length)}`;

/** A recorded line that names the player, or a general one for a name that wasn't recorded. */
function named(k: string, player: string, fallback: string): string {
  const n = surname(player);
  return NAMES.includes(n) && PLAYER[k] ? `${slug(n)}-${slug(k)}-${pick(k, PLAYER[k].length)}` : general(fallback);
}

/** The clips for one ball, straight from its data. The last ball of an over adds the score. */
export function clipsFor(b: Ball): string[] {
  const score = b.is_legal && b.ball_in_over === 6 && TEAMS.includes(b.batting_team) && b.total_runs <= MAX_SCORE
    ? [`runs-${b.total_runs}`, `for-${b.total_wickets}`] : [];
  if (b.is_wicket) return [named(b.wicket_kind ?? '', b.dismissed ?? '', 'out'), ...score];
  if (b.runs_bat === 6) return [named('six', b.batter, 'six'), ...score];
  if (b.runs_bat === 4) return [named('four', b.batter, 'four'), ...score];
  if (score.length) return [`over-${slug(b.batting_team)}`, ...score]; // an ordinary last ball: the score says enough
  if (b.extra_type) return [general(b.extra_type)];
  if (b.runs_bat >= 2) return [general(b.runs_bat === 2 ? 'two' : 'three')];
  const k = b.runs_bat ? 'one' : 'dot';
  const byName = named(k, b.batter, k);
  if (Math.random() > 0.3 || byName === lastNamed) return [general(k)];
  return [(lastNamed = byName)];
}

/** Plays recorded clips over a crowd. Created on a tap, which is when browsers allow sound. */
class Commentator {
  private ctx = new AudioContext();
  private voice = this.ctx.createGain();
  private crowd = this.ctx.createGain();
  private clips = new Map<string, Promise<AudioBuffer | null>>();
  private playing: AudioBufferSourceNode[] = [];
  private turn = 0;

  constructor() {
    this.voice.connect(this.ctx.destination);
    this.crowd.connect(this.ctx.destination);
    void this.ctx.resume();
    void this.loop('crowd-hum', 0.07);
    void this.clip('crowd-cheer');
  }

  private clip(id: string) {
    let c = this.clips.get(id);
    if (!c) {
      c = fetch(`${VOICE_PATH}/${id}.mp3`)
        .then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return this.ctx.decodeAudioData(await r.arrayBuffer()); })
        .catch(() => { this.clips.delete(id); return null; }); // try again next time
      this.clips.set(id, c);
    }
    return c;
  }

  private start(buffer: AudioBuffer, out: AudioNode, at = 0, loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = loop;
    s.connect(out);
    s.start(at);
    return s;
  }

  private async loop(id: string, volume: number) {
    const b = await this.clip(id);
    if (!b || this.ctx.state === 'closed') return;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    g.connect(this.crowd);
    this.start(b, g, 0, true);
  }

  /** The crowd roars under the call. */
  async cheer(volume: number) {
    const b = await this.clip('crowd-cheer');
    if (!b || this.ctx.state === 'closed') return;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    g.connect(this.crowd);
    this.start(b, g);
  }

  /** Plays clips back to back. Resolves true when finished, or false if something cut them off. */
  async say(ids: string[]): Promise<boolean> {
    const turn = ++this.turn;
    const buffers = (await Promise.all(ids.map((id) => this.clip(id)))).filter((b) => b !== null);
    if (turn !== this.turn || this.ctx.state === 'closed') return false;
    let at = this.ctx.currentTime;
    this.playing = buffers.map((b) => { const s = this.start(b, this.voice, at); at += b.duration; return s; });
    await new Promise((r) => setTimeout(r, (at - this.ctx.currentTime) * 1000));
    return turn === this.turn;
  }

  cut() {
    this.turn++;
    for (const s of this.playing) try { s.stop(); } catch { /* already finished */ }
    this.playing = [];
  }

  mute(quiet: boolean) { this.crowd.gain.value = quiet ? 0 : 1; }
  close() { this.cut(); void this.ctx.close(); }
}

interface Line { ids: string[]; big: boolean }

/**
 * Calls each live ball aloud with recorded clips over a crowd. It follows the ball data, not the AI commentary,
 * which can arrive half a minute later. Off until the fan turns it on: browsers need a tap first.
 * It never falls behind: at most one line waits, and wickets, fours, sixes and results come first.
 */
export function useVoice({ ball, live, result, muted }: { ball: Ball | undefined; live: boolean; result: string | null; muted: boolean }) {
  const [on, setOn] = useState(false);
  const mic = useRef<Commentator | null>(null);
  const now = useRef<Line | null>(null);
  const next = useRef<Line | null>(null);
  const seen = useRef<number | null>(null);

  const speak = useCallback(async function speak(line: Line) {
    now.current = line;
    if (line.big) void mic.current?.cheer(0.4);
    const finished = await mic.current?.say(line.ids);
    if (!finished || now.current !== line) return; // cut off by a bigger moment
    now.current = null;
    const n = next.current;
    next.current = null;
    if (n) void speak(n);
  }, []);

  const say = useCallback((line: Line) => {
    if (!now.current) void speak(line);
    else if (line.big && !now.current.big) { next.current = null; mic.current?.cut(); void speak(line); }
    else if (line.big || !next.current?.big) next.current = line;
  }, [speak]);

  const hush = useCallback(() => {
    now.current = next.current = null;
    mic.current?.cut();
  }, []);

  const toggle = useCallback(() => {
    if (on) { hush(); mic.current?.close(); mic.current = null; }
    else { mic.current = new Commentator(); void speak({ ids: [general('welcome')], big: false }); }
    setOn(!on);
  }, [on, hush, speak]);

  const active = on && !muted;
  useEffect(() => { if (muted) hush(); mic.current?.mute(muted); }, [muted, on, hush]);
  useEffect(() => () => { hush(); mic.current?.close(); mic.current = null; }, [hush]);

  useEffect(() => {
    if (!live) { seen.current = null; return; }
    if (!ball) return; // between matches: seq carries on, so the first ball still counts as next
    const isNext = seen.current !== null && ball.seq === seen.current + 1; // not a replayed ball
    seen.current = ball.seq;
    if (isNext && active) say({ ids: clipsFor(ball), big: isBig(ball) });
  }, [ball, live, active, say]);

  const lastResult = useRef(result);
  useEffect(() => {
    if (result && result !== lastResult.current && active) {
      const team = TEAMS.find((t) => result.startsWith(t));
      say({ ids: [team ? `win-${slug(team)}` : general('tie')], big: true });
    }
    lastResult.current = result;
  }, [result, active, say]);

  return { on, toggle };
}
