import { Router } from 'express';
import { z } from 'zod';
import type { Db, Queryable } from './db.js';
import type { MatchBus, MatchMessage } from './events.js';
import { requireAuth, verifyToken } from './auth.js';
import { BUCKETS, bucketFor, pointsFor, type Bucket } from './cricket/buckets.js';

export interface OverRef { innings: number; over: number }
export interface LeaderRow { rank: number; userId: number; name: string; points: number; scored: number; exact: number; pending: number }

type SubmitResult =
  | { ok: true; prediction: any }
  | { ok: false; status: number; code: string; error: string };

const cmp = (a: OverRef, b: OverRef) => a.innings - b.innings || a.over - b.over;

/**
 * Over-by-over runs predictions.
 * - Open: any over of the current loop that hasn't had a delivery yet (a wide counts as the over starting).
 * - Locked: checked inside a transaction holding the match row lock, which the simulator also takes to
 *   insert a ball. A prediction and the over's first ball can't interleave.
 * - One per fan per over: a unique constraint, so concurrent double-submits can't both succeed.
 * - Scored when the simulator publishes `over_end`; the update only touches `points IS NULL`, so it is idempotent.
 */
export class PredictionService {
  private lastOpen = new Map<string, string>();

  constructor(private db: Db, private bus: MatchBus) {
    bus.on('match', (matchId: string, msg: MatchMessage & Record<string, any>) => {
      if (msg.type === 'over_end') void this.scoreOver(matchId, msg.cycle, msg.innings, msg.over).catch(logErr);
      if (['ball', 'innings_end', 'match_end', 'match_start'].includes(msg.type)) void this.announceOpen(matchId).catch(logErr);
    });
  }

  /** Where the match is now: the over of the last delivery in the current loop. */
  private async position(q: Queryable, matchId: string, lock = false) {
    const { rows: [m] } = await q.query(
      `SELECT id, cycle, overs, status FROM matches WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [matchId]);
    if (!m) return null;
    const { rows: [last] } = await q.query(
      'SELECT innings, over FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq DESC LIMIT 1', [matchId, m.cycle]);
    const current: OverRef = last ? { innings: last.innings, over: last.over } : { innings: 1, over: 0 };
    // Once innings 1 is over (break, or innings 2 under way), its remaining overs will never be bowled.
    const minInnings = m.status === 'innings_break' || current.innings === 2 ? 2 : 1;
    return { match: m, current, minInnings };
  }

  /** The next over to be bowled, i.e. the one the UI should ask fans about. Null when the match is over. */
  async openOver(matchId: string, q: Queryable = this.db): Promise<(OverRef & { cycle: number }) | null> {
    const p = await this.position(q, matchId);
    if (!p || p.match.status === 'completed') return null;
    const { match, current, minInnings } = p;
    if (minInnings === 2 && current.innings === 1) return { cycle: match.cycle, innings: 2, over: 1 };
    if (current.over < match.overs) return { cycle: match.cycle, innings: current.innings, over: current.over + 1 };
    return current.innings === 1 ? { cycle: match.cycle, innings: 2, over: 1 } : null;
  }

  async submit(userId: number, matchId: string, t: OverRef & { bucket: Bucket }): Promise<SubmitResult> {
    return this.db.tx(async (q) => {
      const p = await this.position(q, matchId, true);
      if (!p) return { ok: false, status: 404, code: 'MATCH_NOT_FOUND', error: 'Match not found' };
      const { match, current, minInnings } = p;
      if (t.over > match.overs) return { ok: false, status: 400, code: 'INVALID_OVER', error: `Over must be between 1 and ${match.overs}` };
      if (match.status === 'completed')
        return { ok: false, status: 409, code: 'PREDICTION_LOCKED', error: 'The match is over' };
      if (cmp(t, current) <= 0 || t.innings < minInnings)
        return { ok: false, status: 409, code: 'PREDICTION_LOCKED', error: `Innings ${t.innings} over ${t.over} has already started` };
      const { rows } = await q.query(
        `INSERT INTO predictions (user_id, match_id, cycle, innings, over, bucket) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, match_id, cycle, innings, over) DO NOTHING
         RETURNING id, cycle, innings, over, bucket, points, created_at`,
        [userId, matchId, match.cycle, t.innings, t.over, t.bucket],
      );
      if (!rows[0]) return { ok: false, status: 409, code: 'ALREADY_PREDICTED', error: 'You already predicted this over' };
      return { ok: true, prediction: predictionDto(rows[0]) };
    });
  }

  /** Scores one finished over. Safe to call more than once. */
  async scoreOver(matchId: string, cycle: number, innings: number, over: number) {
    const { rows: [o] } = await this.db.query(
      `SELECT COALESCE(SUM(runs_bat + extras), 0)::int AS runs, COUNT(*)::int AS n
       FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4`,
      [matchId, cycle, innings, over]);
    if (!o.n) return null; // never bowled (e.g. the chase finished early): those predictions stay void
    const actual = bucketFor(o.runs);
    const [p0, p1, p2] = BUCKETS.map((b) => pointsFor(b, actual));
    const { rows } = await this.db.query(
      `UPDATE predictions SET points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND points IS NULL
       RETURNING user_id, points`,
      [matchId, cycle, innings, over, p0, p1, p2]);
    const summary = { type: 'over_scored', cycle, innings, over, runs: o.runs, bucket: actual, scored: rows.length };
    this.bus.publish(matchId, summary);
    if (rows.length) this.bus.publish(matchId, { type: 'leaderboard', leaderboard: await this.leaderboard(matchId, { limit: 10 }) });
    return summary;
  }

  /** After a restart, scores overs that finished while the server was down. */
  async scorePending(matchId: string) {
    const { rows: [m] } = await this.db.query('SELECT cycle, status FROM matches WHERE id = $1', [matchId]);
    if (!m) return;
    const { rows } = await this.db.query(
      `SELECT DISTINCT p.cycle, p.innings, p.over FROM predictions p
       WHERE p.match_id = $1 AND p.points IS NULL
         AND (p.cycle < $2 OR $3 = 'completed'
              OR EXISTS (SELECT 1 FROM balls b WHERE b.match_id = p.match_id AND b.cycle = p.cycle
                         AND (b.innings > p.innings OR (b.innings = p.innings AND (b.over > p.over OR (b.over = p.over AND b.ball_in_over = 6))))))`,
      [matchId, m.cycle, m.status]);
    for (const r of rows) await this.scoreOver(matchId, r.cycle, r.innings, r.over);
  }

  async leaderboard(matchId: string, opts: { cycle?: number; limit?: number } = {}): Promise<LeaderRow[]> {
    const params: unknown[] = [matchId, opts.cycle ?? null, opts.limit ?? 50];
    const { rows } = await this.db.query(`${STANDINGS} ORDER BY points DESC, exact DESC, user_id LIMIT $3`, params);
    return rows.map(leaderDto);
  }

  /** One fan's row, however far down the table they are. */
  async standing(matchId: string, userId: number, cycle?: number): Promise<LeaderRow | null> {
    const { rows: [r] } = await this.db.query(`${STANDINGS} WHERE user_id = $3`, [matchId, cycle ?? null, userId]);
    return r ? leaderDto(r) : null;
  }

  async mine(userId: number, matchId: string) {
    const { rows } = await this.db.query(
      `SELECT id, cycle, innings, over, bucket, points, created_at FROM predictions
       WHERE user_id = $1 AND match_id = $2 ORDER BY cycle DESC, innings DESC, over DESC LIMIT 100`,
      [userId, matchId]);
    return rows.map(predictionDto);
  }

  private async announceOpen(matchId: string) {
    const open = await this.openOver(matchId);
    const key = JSON.stringify(open);
    if (this.lastOpen.get(matchId) === key) return;
    this.lastOpen.set(matchId, key);
    this.bus.publish(matchId, { type: 'prediction_open', open });
  }
}

// Standard competition ranking: equal points share a rank. $1 = match, $2 = loop or null for all.
const STANDINGS = `SELECT * FROM (
  SELECT t.*, RANK() OVER (ORDER BY t.points DESC)::int AS rank FROM (
    SELECT u.id AS user_id, u.name,
           COALESCE(SUM(p.points), 0)::int AS points,
           COUNT(p.points)::int AS scored,
           COUNT(*) FILTER (WHERE p.points = 10)::int AS exact,
           COUNT(*) FILTER (WHERE p.points IS NULL)::int AS pending
    FROM predictions p JOIN users u ON u.id = p.user_id
    WHERE p.match_id = $1 AND ($2::int IS NULL OR p.cycle = $2::int)
    GROUP BY u.id, u.name) t) ranked`;

const leaderDto = (r: any): LeaderRow => ({
  rank: r.rank, userId: r.user_id, name: r.name, points: r.points, scored: r.scored, exact: r.exact, pending: r.pending,
});

const logErr = (e: unknown) => console.error('[predictions]', e);

const predictionDto = (r: any) => ({
  id: r.id, cycle: r.cycle, innings: r.innings, over: r.over, bucket: r.bucket, points: r.points,
  createdAt: new Date(r.created_at).toISOString(),
});

const submitSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1),
  bucket: z.enum(BUCKETS),
});

const optionalUser = (h?: string) => (h?.startsWith('Bearer ') ? verifyToken(h.slice(7)) : null);

export function predictionsRouter(svc: PredictionService) {
  const r = Router();

  r.post('/:id/predictions', requireAuth, async (req, res) => {
    const parsed = submitSchema.safeParse(req.body ?? {});
    if (!parsed.success)
      return res.status(400).json({ error: 'Body must be {innings: 1|2, over: >=1, bucket: "0-5"|"6-10"|"11+"}', code: 'INVALID_PREDICTION' });
    const out = await svc.submit(req.user!.id, String(req.params.id), parsed.data);
    if (!out.ok) return res.status(out.status).json({ error: out.error, code: out.code });
    res.status(201).json({ prediction: out.prediction });
  });

  r.get('/:id/predictions/open', async (req, res) => {
    const open = await svc.openOver(String(req.params.id));
    const user = optionalUser(req.headers.authorization);
    const mine = user && open
      ? (await svc.mine(user.id, String(req.params.id))).find((p) => p.cycle === open.cycle && p.innings === open.innings && p.over === open.over) ?? null
      : null;
    res.json({ open, mine });
  });

  r.get('/:id/predictions/me', requireAuth, async (req, res) => {
    res.json({ predictions: await svc.mine(req.user!.id, String(req.params.id)) });
  });

  r.get('/:id/leaderboard', async (req, res) => {
    const c = req.query.cycle;
    const cycle = c === undefined ? undefined : Number(c);
    if (cycle !== undefined && !Number.isInteger(cycle)) return res.status(400).json({ error: 'cycle must be an integer' });
    const leaderboard = await svc.leaderboard(String(req.params.id), { cycle, limit: 50 });
    const user = optionalUser(req.headers.authorization);
    const me = user ? await svc.standing(String(req.params.id), user.id, cycle) : null;
    res.json({ leaderboard, me });
  });

  return r;
}
