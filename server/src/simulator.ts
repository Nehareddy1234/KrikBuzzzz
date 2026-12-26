import type { Db } from './db.js';
import type { MatchBus } from './events.js';
import { MatchEngine, type Rng, type Team } from './cricket/engine.js';
import { DEMO_TEAMS } from './cricket/teams.js';
import { ballsForCycle, rowToBall } from './balls.js';

export interface SimulatorOptions {
  matchId?: string;
  intervalMs: number;
  overs: number;
  teams?: [Team, Team];
  rng?: Rng;
  /** Ticks to wait after a match ends before the next loop starts. Default: about RESULT_MS. */
  breakTicks?: number;
}

/** How long the result stays up before the next match. Below the client's 20 s dead-socket limit. */
const RESULT_MS = 12_500;

/**
 * Drives the always-live demo match: one delivery per tick, persisted with the next
 * sequence number and then published on the bus. Loops forever by starting a new cycle.
 */
export class Simulator {
  readonly matchId: string;
  intervalMs: number;
  private engine!: MatchEngine;
  private cycle = 1;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private breakLeft = 0;
  private readonly teams: [Team, Team];
  private readonly rng: Rng;

  constructor(private db: Db, private bus: MatchBus, private opts: SimulatorOptions) {
    this.matchId = opts.matchId ?? 'demo';
    this.intervalMs = opts.intervalMs;
    this.teams = opts.teams ?? DEMO_TEAMS;
    this.rng = opts.rng ?? Math.random;
  }

  get running() { return this.timer !== null; }

  /** Ensures the match row exists and rebuilds engine state from stored balls (restart-safe). */
  async init() {
    const [a, b] = this.teams;
    await this.db.query(
      `INSERT INTO matches (id, title, team_a, team_b, overs, status)
       VALUES ($1, $2, $3, $4, $5, 'live') ON CONFLICT (id) DO NOTHING`,
      [this.matchId, `${a.name} vs ${b.name}`, a.name, b.name, this.opts.overs],
    );
    const { rows } = await this.db.query('SELECT cycle, overs FROM matches WHERE id = $1', [this.matchId]);
    this.cycle = rows[0].cycle;
    this.engine = new MatchEngine(this.teams, rows[0].overs);
    for (const ball of await ballsForCycle(this.db, this.matchId, this.cycle)) this.engine.apply(ball);
    if (this.engine.done) this.breakLeft = 0; // finished before the restart: next tick starts a new loop
  }

  start(intervalMs = this.intervalMs) {
    this.stop();
    this.intervalMs = Math.max(200, intervalMs);
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    try { await this.step(); } catch (e) { console.error('[simulator] tick failed', e); }
  }

  /** Bowls exactly one delivery (or advances the between-matches break). Returns the ball, if any. */
  async step() {
    if (this.busy) return null;
    this.busy = true;
    try {
      if (this.engine.done) {
        if (this.breakLeft-- > 0) return null;
        await this.newCycle();
      }
      const d = this.engine.next(this.rng);
      const row = await this.db.tx(async (q) => {
        // The row lock on matches serializes seq assignment, even with several writers.
        const { rows: [m] } = await q.query(
          `UPDATE matches SET last_seq = last_seq + 1, status = 'live' WHERE id = $1 RETURNING last_seq, cycle`,
          [this.matchId],
        );
        const { rows: [b] } = await q.query(
          `INSERT INTO balls (match_id, seq, cycle, innings, batting_team, over, ball_in_over, batter, non_striker,
             bowler, runs_bat, extras, extra_type, is_legal, is_wicket, wicket_kind, dismissed,
             total_runs, total_wickets, legal_balls)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
          [this.matchId, m.last_seq, m.cycle, d.innings, d.batting_team, d.over, d.ball_in_over, d.batter,
            d.non_striker, d.bowler, d.runs_bat, d.extras, d.extra_type, d.is_legal, d.is_wicket,
            d.wicket_kind, d.dismissed, d.total_runs, d.total_wickets, d.legal_balls],
        );
        return b;
      });
      const result = this.engine.apply(d);
      const ball = rowToBall(row);
      this.bus.publish(this.matchId, ball);

      if (result.overCompleted || result.inningsEnded)
        this.bus.publish(this.matchId, { type: 'over_end', innings: d.innings, over: d.over, seq: ball.seq, cycle: this.cycle });
      if (result.matchEnded) {
        await this.db.query(`UPDATE matches SET status = 'completed', result = $2 WHERE id = $1`, [this.matchId, this.engine.result]);
        this.breakLeft = this.opts.breakTicks ?? Math.max(1, Math.floor(RESULT_MS / this.intervalMs) - 1);
        this.bus.publish(this.matchId, { type: 'match_end', result: this.engine.result, cycle: this.cycle, nextInMs: (this.breakLeft + 1) * this.intervalMs });
      } else if (result.inningsEnded) {
        await this.db.query(`UPDATE matches SET status = 'innings_break' WHERE id = $1`, [this.matchId]);
        this.bus.publish(this.matchId, { type: 'innings_end', innings: d.innings, runs: d.total_runs, wickets: d.total_wickets, target: this.engine.target, cycle: this.cycle });
      }
      return ball;
    } finally {
      this.busy = false;
    }
  }

  /** Starts the next loop of the demo match. Sequence numbers keep increasing across loops. */
  async newCycle() {
    const { rows } = await this.db.query(
      `UPDATE matches SET cycle = cycle + 1, status = 'live', result = NULL WHERE id = $1 RETURNING cycle, overs`,
      [this.matchId],
    );
    this.cycle = rows[0].cycle;
    this.engine = new MatchEngine(this.teams, rows[0].overs);
    this.bus.publish(this.matchId, { type: 'match_start', cycle: this.cycle });
  }
}
