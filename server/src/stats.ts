import type { Db } from './db.js';
import { ballsForCycle, type ApiBall } from './balls.js';
import { computeScoreboard, formatOvers, type InningsCard } from './cricket/scoreboard.js';

const r2 = (x: number) => Math.round(x * 100) / 100;

export interface InningsFacts {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: InningsCard['extras'];
  topScorer: { name: string; runs: number; balls: number } | null;
  bestBowler: { name: string; wickets: number; runs: number; overs: string } | null;
  batters: Array<{ name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; status: string }>;
  bowlers: Array<{ name: string; overs: string; runs: number; wickets: number; economy: number; dotBalls: number }>;
  biggestOver: { over: number; runs: number; bowler: string } | null;
  fallOfWickets: Array<{ wicket: number; score: number; overs: string; batter: string; how: string }>;
}

export interface MatchFacts {
  match: { id: string; title: string; teams: [string, string]; oversPerInnings: number; status: string; result: string | null };
  current: null | {
    innings: number; battingTeam: string; score: string; runs: number; wickets: number; overs: string; runRate: number;
    target: number | null; runsNeeded: number | null; ballsLeft: number; requiredRunRate: number | null;
    atCrease: string[]; lastBall: { over: string; bowler: string; batter: string; runs: number; wicket: boolean } | null;
    partnership: { runs: number; balls: number };
  };
  innings: InningsFacts[];
}

/** Everything "Ask the match" and summaries may say, computed from stored balls. The AI sees only this. */
export function buildFacts(m: any, balls: ApiBall[]): MatchFacts {
  const sb = computeScoreboard(balls, m.overs);
  const teams: [string, string] = [m.team_a, m.team_b];
  const innings = sb.innings.map((c): InningsFacts => {
    const ib = balls.filter((b) => b.innings === c.innings);
    const perOver = new Map<number, { runs: number; bowler: string }>();
    for (const b of ib) {
      const o = perOver.get(b.over) ?? { runs: 0, bowler: b.bowler };
      o.runs += b.runs_bat + b.extras;
      perOver.set(b.over, o);
    }
    const biggest = [...perOver].sort((a, b) => b[1].runs - a[1].runs || a[0] - b[0])[0];
    const batters = c.batters.map((b) => ({
      name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes,
      strikeRate: b.balls ? r2((b.runs / b.balls) * 100) : 0,
      status: b.out ? `out (${b.howOut})` : 'not out',
    }));
    const bowlers = c.bowlers.map((w) => ({
      name: w.name, overs: w.overs, runs: w.runs, wickets: w.wickets, economy: w.legalBalls ? r2((w.runs / w.legalBalls) * 6) : 0,
      dotBalls: ib.filter((b) => b.bowler === w.name && b.is_legal && b.runs_bat + b.extras === 0).length,
    }));
    const top = [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const best = [...bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    return {
      innings: c.innings,
      battingTeam: c.battingTeam,
      bowlingTeam: teams.find((t) => t !== c.battingTeam) ?? '',
      runs: c.runs, wickets: c.wickets, overs: c.overs, runRate: c.runRate,
      fours: batters.reduce((s, b) => s + b.fours, 0),
      sixes: batters.reduce((s, b) => s + b.sixes, 0),
      extras: c.extras,
      topScorer: top ? { name: top.name, runs: top.runs, balls: top.balls } : null,
      bestBowler: best ? { name: best.name, wickets: best.wickets, runs: best.runs, overs: best.overs } : null,
      batters, bowlers,
      biggestOver: biggest ? { over: biggest[0], runs: biggest[1].runs, bowler: biggest[1].bowler } : null,
      fallOfWickets: ib.filter((b) => b.is_wicket).map((b) => ({
        wicket: b.total_wickets, score: b.total_runs, overs: formatOvers(b.legal_balls), batter: b.dismissed ?? '', how: b.wicket_kind ?? '',
      })),
    };
  });

  let current: MatchFacts['current'] = null;
  const last = balls.at(-1);
  if (last && sb.current) {
    const c = sb.current;
    const ib = balls.filter((b) => b.innings === c.innings);
    const lastWicketIdx = ib.map((b) => b.is_wicket).lastIndexOf(true);
    const since = ib.slice(lastWicketIdx + 1);
    const target = sb.target;
    const ballsLeft = m.overs * 6 - c.legalBalls;
    current = {
      innings: c.innings, battingTeam: c.battingTeam, score: `${c.runs}/${c.wickets}`, runs: c.runs, wickets: c.wickets,
      overs: c.overs, runRate: c.runRate, target,
      runsNeeded: target ? Math.max(0, target - c.runs) : null,
      ballsLeft, requiredRunRate: sb.requiredRunRate,
      atCrease: [last.batter, last.non_striker].filter((n) => n !== last.dismissed),
      lastBall: { over: `${last.over - 1}.${last.ball_in_over}`, bowler: last.bowler, batter: last.batter, runs: last.runs_bat + last.extras, wicket: last.is_wicket },
      partnership: { runs: since.reduce((s, b) => s + b.runs_bat + b.extras, 0), balls: since.filter((b) => b.is_legal).length },
    };
  }

  return {
    match: { id: m.id, title: m.title, teams, oversPerInnings: m.overs, status: m.status, result: m.result },
    current,
    innings,
  };
}

export async function loadFacts(db: Db, matchId: string): Promise<MatchFacts | null> {
  const { rows: [m] } = await db.query('SELECT * FROM matches WHERE id = $1', [matchId]);
  if (!m) return null;
  return buildFacts(m, await ballsForCycle(db, matchId, m.cycle));
}

/** "1 six", "2 sixes" */
export const n = (count: number, word: string, plural = `${word}s`) => `${count} ${count === 1 ? word : plural}`;
