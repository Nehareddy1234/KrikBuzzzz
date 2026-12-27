import type { Db } from './db.js';
import type { MatchBus, MatchMessage } from './events.js';
import { LlmRateLimitError, type Llm } from './llm.js';
import type { ApiBall } from './balls.js';
import { numbersIn } from './grounding.js';

/** What happened, in words, so the model doesn't have to infer it from zeros and nulls. */
function resultOf(b: ApiBall): string {
  if (b.is_wicket) return `WICKET: ${b.dismissed} is out, ${b.wicket_kind}`;
  const runs = b.runs_bat ? `${b.runs_bat} off the bat` : b.extras ? '' : 'dot ball, no run';
  const extra = b.extra_type ? `${b.extras} extra (${b.extra_type})` : '';
  return [extra, runs, 'nobody is out'].filter(Boolean).join('; ');
}

/** The only data the commentator ever sees: one delivery. */
export function ballFacts(b: ApiBall) {
  return {
    result: resultOf(b),
    over: `${b.over - 1}.${b.ball_in_over}`,
    bowler: b.bowler,
    batter: b.batter,
    batting_team: b.batting_team,
    runs_off_bat: b.runs_bat,
    extras: b.extras,
    extra_type: b.extra_type,
    wicket: b.is_wicket ? { how: b.wicket_kind, out: b.dismissed } : null,
    score_after: `${b.total_runs}/${b.total_wickets}`,
  };
}

const pickFrom = <T>(seq: number, xs: T[]) => xs[seq % xs.length];

/** Deterministic fallback line. Uses only fields of the ball, so it's grounded by construction. */
export function templateLine(b: ApiBall): string {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.is_wicket) {
    const how = b.wicket_kind === 'run out' ? 'run out' : b.wicket_kind;
    return `${who}, OUT! ${b.dismissed} is ${how}. ${b.batting_team} ${b.total_runs}/${b.total_wickets}.`;
  }
  switch (b.extra_type) {
    case 'wide': return `${who}, wide, strays down the leg side.`;
    case 'noball': return `${who}, no-ball${b.runs_bat ? `, and ${b.runs_bat} off the bat` : ''}. Free hit coming.`;
    case 'bye': return `${who}, beats everyone, ${b.extras} bye${b.extras > 1 ? 's' : ''}.`;
    case 'legbye': return `${who}, off the pad, ${b.extras} leg bye${b.extras > 1 ? 's' : ''}.`;
  }
  switch (b.runs_bat) {
    case 0: return `${who}, ${pickFrom(b.seq, ['dot ball, well defended.', 'beaten outside off!', 'straight to the fielder, no run.'])}`;
    case 1: return `${who}, ${pickFrom(b.seq, ['worked away for a single.', 'pushed into the gap, they take one.', 'quick single.'])}`;
    case 2: return `${who}, driven into the deep, they come back for two.`;
    case 3: return `${who}, superb running, three taken.`;
    case 4: return `${who}, FOUR! ${pickFrom(b.seq, ['Cracked through the covers.', 'Pulled away to the fence.', 'Glorious drive.'])}`;
    case 6: return `${who}, SIX! ${pickFrom(b.seq, ['Launched over long-on.', 'Into the stands!', 'Massive hit over midwicket.'])}`;
    default: return `${who}, ${b.runs_bat} runs.`;
  }
}

const SYSTEM = `You are a lively T20 cricket commentator. The input is a JSON list of deliveries, each with an "id".
For EACH delivery write one line of commentary (max 20 words), formatted exactly as: id|commentary
Use ONLY facts from that delivery's own JSON: its names, its runs, its score. Never mix deliveries. The bowler bowls to the batter; only the batter scores runs. Do not invent stats, records, milestones, fielders, shot locations claimed as fact, or history.
No hashtags, no emojis, no quotes. Output only these lines.`;

const surname = (name: string) => name.split(' ').pop()!.toLowerCase();

/** Accept a model line only if it is one short line whose numbers and big events match the ball. */
export function acceptLine(line: string, b: ApiBall): string | null {
  const clean = line.replace(/^["'\s]+|["'\s]+$/g, '').split('\n')[0].trim();
  if (!clean || clean.length > 180) return null;
  const allowed = numbersIn(JSON.stringify(ballFacts(b)));
  for (const n of numbersIn(clean)) if (!allowed.has(n)) return null;
  // Numbers written as words, and wickets, must match this ball too.
  if (/\bfour\b/i.test(clean) && b.runs_bat !== 4 && b.extras !== 4) return null;
  if (/\bsix\b/i.test(clean) && b.runs_bat !== 6) return null;
  const saysOut = /\b(out(?! of)|wickets?|dismiss(ed|al|es)|is bowled|bowled him|caught|stumped|lbw|departs|gone|falls)\b/i.test(clean) && !/\bnot out\b/i.test(clean);
  if (saysOut !== b.is_wicket) return null; // no invented wickets, and no wicket left unsaid
  const total = b.runs_bat + b.extras;
  if (total !== 1 && /\bsingle\b/i.test(clean)) return null;
  if (total !== 0 && /\b(dot ball|no runs?)\b/i.test(clean)) return null;
  // Roles: the batter doesn't bowl and the bowler doesn't bat.
  const doing = (name: string, verbs: string) => new RegExp(`\\b${surname(name)} (${verbs})\\b`, 'i').test(clean);
  if (doing(b.batter, 'bowls|delivers|concedes') || doing(b.bowler, 'hits|smashes|drives|scores')) return null;
  return clean;
}

/** Splits an "id|line" reply into checked lines by seq. A line naming a player from another ball is dropped. */
export function parseBatch(reply: string, batch: ApiBall[]): Map<number, string> {
  const names = (b: ApiBall) => [b.bowler, b.batter, b.dismissed].filter((x): x is string => Boolean(x)).map(surname);
  const everyone = new Set(batch.flatMap(names));
  const out = new Map<number, string>();
  for (const raw of reply.split('\n')) {
    const m = raw.match(/^\W*(\d+)\s*\|\s*(.+)$/);
    const b = m && batch.find((x) => x.seq === Number(m[1]));
    if (!m || !b || out.has(b.seq)) continue;
    const line = acceptLine(m[2], b);
    const own = new Set(names(b));
    const words = new Set(line?.toLowerCase().match(/[a-z]+/g) ?? []);
    if (line && ![...everyone].some((n) => !own.has(n) && words.has(n))) out.set(b.seq, line);
  }
  return out;
}

/** Short and safe to show publicly: provider messages can contain account details. */
export function failureReason(e: Error): string {
  const codes = e.message.match(/HTTP \d{3}|rate limited|timeout|no content/gi);
  return codes ? [...new Set(codes)].join(', ') : 'request failed';
}

export interface CommentaryOptions {
  maxBatch?: number;
  maxQueue?: number;
  timeoutMs?: number;
  /** Minimum time between LLM calls. Balls bowled meanwhile share the next call. */
  minGapMs?: number;
  /** False when nobody is watching: those balls get the template and cost no quota. */
  hasAudience?: () => boolean;
}

/**
 * One commentary line per ball, generated after the ball is already live (never blocks the feed).
 * Balls are batched so AI covers every ball within the provider's request limit. Whenever the LLM
 * is off, rate limited, wrong or too far behind, balls get the template line instead.
 */
export class CommentaryWorker {
  private queue: ApiBall[] = [];
  private busy = false;
  private timer: NodeJS.Timeout | null = null;
  private nextCallAt = 0;
  private pausedUntil = 0;
  /** Since startup, for /api/stats: how many lines came from the AI, and why the others didn't. */
  readonly stats = { ai: 0, template: 0, rejected: 0, lastFailure: null as null | { reason: string; at: string } };
  private idleWaiters: Array<() => void> = [];
  private readonly opts: Required<CommentaryOptions>;

  constructor(private db: Db, private bus: MatchBus, private llm: Llm | null, opts: CommentaryOptions = {}) {
    this.opts = { maxBatch: 15, maxQueue: 20, timeoutMs: 8000, minGapMs: 0, hasAudience: () => true, ...opts };
    bus.on('match', (_id: string, msg: MatchMessage) => {
      if (msg.type === 'ball') this.enqueue(msg as unknown as ApiBall);
    });
  }

  private enqueue(b: ApiBall) {
    this.queue.push(b);
    while (this.queue.length > this.opts.maxQueue) {
      const stale = this.queue.shift()!;
      void this.finish(stale, templateLine(stale), 'template');
    }
    this.pump();
  }

  private pump() {
    if (this.busy || !this.queue.length) return;
    const now = Date.now();
    const useLlm = Boolean(this.llm?.enabled) && now >= this.pausedUntil && this.opts.hasAudience();
    if (useLlm && now < this.nextCallAt) {
      this.timer ??= setTimeout(() => { this.timer = null; this.pump(); }, this.nextCallAt - now).unref();
      return;
    }
    const batch = this.queue.splice(0, useLlm ? this.opts.maxBatch : this.queue.length);
    if (useLlm) this.nextCallAt = now + this.opts.minGapMs;
    this.busy = true;
    void this.generate(batch, useLlm).finally(() => {
      this.busy = false;
      this.pump();
      if (!this.busy && !this.queue.length) this.idleWaiters.splice(0).forEach((f) => f());
    });
  }

  /** Resolves when nothing is queued or in flight (for tests and graceful shutdown). */
  idle() {
    return !this.busy && !this.queue.length ? Promise.resolve() : new Promise<void>((r) => this.idleWaiters.push(r));
  }

  private async generate(batch: ApiBall[], useLlm: boolean) {
    let lines = new Map<number, string>();
    if (useLlm) {
      try {
        const reply = await this.llm!.complete({
          system: SYSTEM, user: JSON.stringify(batch.map((b) => ({ id: b.seq, ...ballFacts(b) }))),
          maxTokens: 45 * batch.length, temperature: 0.8, timeoutMs: this.opts.timeoutMs,
        });
        lines = parseBatch(reply, batch);
        this.stats.rejected += batch.length - lines.size;
      } catch (e) {
        if (e instanceof LlmRateLimitError) this.pausedUntil = Date.now() + Math.min(e.retryAfterMs, 10 * 60_000);
        this.stats.lastFailure = { reason: failureReason(e as Error), at: new Date().toISOString() };
        console.warn('[commentary] LLM failed, using template:', (e as Error).message);
      }
    }
    for (const b of batch) {
      const line = lines.get(b.seq);
      await this.finish(b, line ?? templateLine(b), line ? 'llm' : 'template');
    }
  }

  private async finish(b: ApiBall, text: string, source: 'llm' | 'template') {
    try {
      const { rows } = await this.db.query(
        'UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2 AND commentary IS NULL RETURNING seq',
        [b.matchId, b.seq, text]);
      if (rows.length) this.stats[source === 'llm' ? 'ai' : 'template']++;
      if (rows.length) this.bus.publish(b.matchId, { type: 'commentary', seq: b.seq, text, source });
    } catch (e) {
      console.error('[commentary] save failed', e);
    }
  }
}
