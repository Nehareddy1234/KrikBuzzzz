import type { Db } from './db.js';
import type { MatchBus, MatchMessage } from './events.js';
import type { Llm } from './llm.js';
import type { ApiBall } from './balls.js';
import { numbersIn } from './grounding.js';

/** The only data the commentator ever sees: one delivery. */
export function ballFacts(b: ApiBall) {
  return {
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

const SYSTEM = `You are a lively T20 cricket commentator. Write ONE line of commentary (max 20 words) for the delivery in the JSON.
Use ONLY facts in the JSON: these names, these runs, this score. Do not invent stats, records, milestones, fielders, shot locations claimed as fact, or history.
No hashtags, no emojis, no quotes. Output the line only.`;

/** Accept a model line only if it is one short line and every number in it appears in the ball data. */
export function acceptLine(line: string, b: ApiBall): string | null {
  const clean = line.replace(/^["'\s]+|["'\s]+$/g, '').split('\n')[0].trim();
  if (!clean || clean.length > 180) return null;
  const allowed = numbersIn(JSON.stringify(ballFacts(b)));
  for (const n of numbersIn(clean)) if (!allowed.has(n)) return null;
  return clean;
}

export interface CommentaryOptions { concurrency?: number; maxQueue?: number; timeoutMs?: number }

/**
 * One commentary line per ball, generated after the ball is already live (never blocks the feed).
 * Bounded queue: if the LLM falls behind, the oldest pending balls get the template line instead.
 */
export class CommentaryWorker {
  private queue: ApiBall[] = [];
  private active = 0;
  private idleWaiters: Array<() => void> = [];
  private readonly opts: Required<CommentaryOptions>;

  constructor(private db: Db, private bus: MatchBus, private llm: Llm | null, opts: CommentaryOptions = {}) {
    this.opts = { concurrency: 2, maxQueue: 20, timeoutMs: 3000, ...opts };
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
    while (this.active < this.opts.concurrency && this.queue.length) {
      const b = this.queue.shift()!;
      this.active++;
      void this.generate(b).finally(() => {
        this.active--;
        this.pump();
        if (!this.active && !this.queue.length) this.idleWaiters.splice(0).forEach((f) => f());
      });
    }
  }

  /** Resolves when nothing is queued or in flight (for tests and graceful shutdown). */
  idle() {
    return !this.active && !this.queue.length ? Promise.resolve() : new Promise<void>((r) => this.idleWaiters.push(r));
  }

  private async generate(b: ApiBall) {
    if (this.llm?.enabled) {
      try {
        const reply = await this.llm.complete({
          system: SYSTEM, user: JSON.stringify(ballFacts(b)), maxTokens: 60, temperature: 0.8, timeoutMs: this.opts.timeoutMs,
        });
        const line = acceptLine(reply, b);
        if (line) return this.finish(b, line, 'llm');
      } catch (e) {
        console.warn('[commentary] LLM failed, using template:', (e as Error).message);
      }
    }
    return this.finish(b, templateLine(b), 'template');
  }

  private async finish(b: ApiBall, text: string, source: 'llm' | 'template') {
    try {
      const { rows } = await this.db.query(
        'UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2 AND commentary IS NULL RETURNING seq',
        [b.matchId, b.seq, text]);
      if (rows.length) this.bus.publish(b.matchId, { type: 'commentary', seq: b.seq, text, source });
    } catch (e) {
      console.error('[commentary] save failed', e);
    }
  }
}
