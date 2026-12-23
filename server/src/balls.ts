import type { Queryable } from './db.js';
import type { StoredBall } from './cricket/scoreboard.js';

export type ApiBall = StoredBall & { type: 'ball'; matchId: string; cycle: number; createdAt: string };

const BALL_COLS = `match_id, seq, cycle, innings, batting_team, over, ball_in_over, batter, non_striker, bowler,
  runs_bat, extras, extra_type, is_legal, is_wicket, wicket_kind, dismissed,
  total_runs, total_wickets, legal_balls, commentary, created_at`;

export function rowToBall(r: any): ApiBall {
  return {
    type: 'ball',
    matchId: r.match_id,
    seq: r.seq,
    cycle: r.cycle,
    innings: r.innings,
    batting_team: r.batting_team,
    over: r.over,
    ball_in_over: r.ball_in_over,
    batter: r.batter,
    non_striker: r.non_striker,
    bowler: r.bowler,
    runs_bat: r.runs_bat,
    extras: r.extras,
    extra_type: r.extra_type,
    is_legal: r.is_legal,
    is_wicket: r.is_wicket,
    wicket_kind: r.wicket_kind,
    dismissed: r.dismissed,
    total_runs: r.total_runs,
    total_wickets: r.total_wickets,
    legal_balls: r.legal_balls,
    commentary: r.commentary,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

/** Every ball after `since`, in seq order. This is the replay primitive for reconnecting clients. */
export async function ballsSince(q: Queryable, matchId: string, since: number, limit = 5000) {
  const { rows } = await q.query(
    `SELECT ${BALL_COLS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`,
    [matchId, since, limit],
  );
  return rows.map(rowToBall);
}

/**
 * The `since` that yields the latest loop from its first ball. The match loops forever, so "from the
 * beginning" (no `since`, or 0) means this, not all history. Between loops it is the one just finished.
 */
export async function loopStart(q: Queryable, matchId: string): Promise<number> {
  const { rows } = await q.query(
    `SELECT COALESCE(MIN(seq) - 1, 0) AS s FROM balls
     WHERE match_id = $1 AND cycle = (SELECT cycle FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1)`,
    [matchId]);
  return Number(rows[0].s);
}

export async function ballsForCycle(q: Queryable, matchId: string, cycle: number) {
  const { rows } = await q.query(
    `SELECT ${BALL_COLS} FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq`,
    [matchId, cycle],
  );
  return rows.map(rowToBall);
}
