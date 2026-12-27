import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ball } from './api';
import { isBig, spokenLine } from './text';

const synth: SpeechSynthesis | undefined = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
export const canSpeak = Boolean(synth) && typeof SpeechSynthesisUtterance !== 'undefined';

interface Line { text: string; big: boolean }

/** An Indian English voice if the device has one, else any English one. Voices can load late, so look each time. */
function pickVoice() {
  const all = synth!.getVoices();
  const lang = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-').toLowerCase();
  return all.find((v) => lang(v) === 'en-in') ?? all.find((v) => lang(v).startsWith('en') && v.default) ?? all.find((v) => lang(v).startsWith('en'));
}

/**
 * Calls each live ball aloud with the browser's own speech. It reads a line made from the ball itself, not the
 * AI commentary, which can arrive half a minute later. Off until the fan turns it on: browsers need a tap first.
 * It never falls behind: at most one line waits, and wickets, fours, sixes and results come first.
 */
export function useVoice({ ball, live, result, muted }: { ball: Ball | undefined; live: boolean; result: string | null; muted: boolean }) {
  const [on, setOn] = useState(false);
  const now = useRef<(Line & { u: SpeechSynthesisUtterance }) | null>(null); // held, or Chrome may drop its end event
  const next = useRef<Line | null>(null);
  const seen = useRef<number | null>(null);

  const speak = useCallback(function speak(line: Line) {
    const u = new SpeechSynthesisUtterance(line.text);
    const voice = pickVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? 'en-US';
    u.rate = 1.15;
    const cur = (now.current = { ...line, u });
    u.onend = u.onerror = () => {
      if (now.current !== cur) return; // cut off by a bigger moment
      now.current = null;
      const n = next.current;
      next.current = null;
      if (n) speak(n);
    };
    synth!.speak(u);
  }, []);

  const say = useCallback((line: Line) => {
    // `speaking` and `pending` both false: the browser stopped without telling us, so don't wait for it.
    if (!now.current || (!synth!.speaking && !synth!.pending)) { next.current = null; speak(line); return; }
    if (line.big && !now.current.big) { next.current = null; now.current = null; synth!.cancel(); speak(line); return; }
    if (line.big || !next.current?.big) next.current = line;
  }, [speak]);

  const hush = useCallback(() => {
    now.current = next.current = null;
    synth?.cancel();
  }, []);

  const toggle = useCallback(() => {
    if (on) hush(); else speak({ text: 'Voice on.', big: false });
    setOn(!on);
  }, [on, hush, speak]);

  const active = on && !muted;
  useEffect(() => { if (on && muted) hush(); }, [on, muted, hush]);
  useEffect(() => hush, [hush]);

  useEffect(() => {
    if (!ball || !live) { seen.current = null; return; }
    const isNext = seen.current !== null && ball.seq === seen.current + 1; // not a replayed ball
    seen.current = ball.seq;
    if (isNext && active) say({ text: spokenLine(ball), big: isBig(ball) });
  }, [ball, live, active, say]);

  const lastResult = useRef(result);
  useEffect(() => {
    if (result && result !== lastResult.current && active) say({ text: `${result}.`, big: true });
    lastResult.current = result;
  }, [result, active, say]);

  return { on, toggle };
}
