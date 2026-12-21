import type { Delivery } from './engine.js';

export type StoredBall = Delivery & { seq: number; commentary?: string | null };

export interface BatterLine { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean; howOut: string | null }
export interface BowlerLine { name: string; overs: string; legalBalls: number; runs: number; wickets: number }
export interface InningsCard {
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;           // e.g. "12.3"
  runRate: number;         // runs per 6 legal balls, 2 dp
  extras: { wide: number; noball: number; bye: number; legbye: number; total: number };
  batters: BatterLine[];
  bowlers: BowlerLine[];
  thisOver: string[];      // compact symbols for the current/last over
}
export interface Scoreboard {
  innings: InningsCard[];
  current: InningsCard | null;
  target: number | null;
  requiredRunRate: number | null;
  lastSeq: number;
}

export const formatOvers = (legal: number) => `${Math.floor(legal / 6)}.${legal % 6}`;
const rate = (runs: number, legal: number) => (legal ? Math.round((runs / legal) * 6 * 100) / 100 : 0);

export function ballSymbol(b: Delivery): string {
  if (b.is_wicket) return 'W';
  switch (b.extra_type) {
    case 'wide': return `${b.extras}wd`;
    case 'noball': return b.runs_bat ? `${b.runs_bat}nb` : 'nb';
    case 'bye': return `${b.extras}b`;
    case 'legbye': return `${b.extras}lb`;
    default: return String(b.runs_bat);
  }
}

/**
 * Derives the full scorecard purely from the ordered deliveries of one match cycle.
 * Only legal deliveries count toward overs; wides and no-balls are charged to the bowler.
 */
export function computeScoreboard(balls: StoredBall[], totalOvers = 20): Scoreboard {
  const cards: InningsCard[] = [];
  for (const inn of [1, 2] as const) {
    const ib = balls.filter((b) => b.innings === inn);
    if (!ib.length) continue;
    const batters = new Map<string, BatterLine>();
    const bowlers = new Map<string, BowlerLine>();
    const extras = { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 };
    const bat = (n: string) => batters.get(n) ?? batters.set(n, { name: n, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null }).get(n)!;
    const bowl = (n: string) => bowlers.get(n) ?? bowlers.set(n, { name: n, overs: '0.0', legalBalls: 0, runs: 0, wickets: 0 }).get(n)!;

    for (const b of ib) {
      const s = bat(b.batter);
      bat(b.non_striker);
      const w = bowl(b.bowler);
      s.runs += b.runs_bat;
      if (b.extra_type !== 'wide') s.balls += 1; // a no-ball counts as a ball faced
      if (b.runs_bat === 4) s.fours++;
      if (b.runs_bat === 6) s.sixes++;
      if (b.extra_type) { extras[b.extra_type] += b.extras; extras.total += b.extras; }
      // Byes and leg byes are not charged to the bowler.
      w.runs += b.runs_bat + (b.extra_type === 'wide' || b.extra_type === 'noball' ? b.extras : 0);
      if (b.is_legal) w.legalBalls++;
      if (b.is_wicket && b.dismissed) {
        const d = bat(b.dismissed);
        d.out = true;
        d.howOut = b.wicket_kind === 'run out' ? 'run out' : `${b.wicket_kind} b ${b.bowler}`;
        if (b.wicket_kind !== 'run out') w.wickets++;
      }
    }
    for (const w of bowlers.values()) w.overs = formatOvers(w.legalBalls);

    const last = ib[ib.length - 1];
    // "This over" = deliveries of the last over; once it completes, it stays shown until the next ball.
    const thisOver = ib.filter((b) => b.over === last.over).map(ballSymbol);
    cards.push({
      innings: inn,
      battingTeam: last.batting_team,
      runs: last.total_runs,
      wickets: last.total_wickets,
      legalBalls: last.legal_balls,
      overs: formatOvers(last.legal_balls),
      runRate: rate(last.total_runs, last.legal_balls),
      extras,
      batters: [...batters.values()],
      bowlers: [...bowlers.values()],
      thisOver,
    });
  }

  const current = cards[cards.length - 1] ?? null;
  const first = cards.find((c) => c.innings === 1);
  const target = cards.length === 2 && first ? first.runs + 1 : null;
  let requiredRunRate: number | null = null;
  if (target && current) {
    const left = totalOvers * 6 - current.legalBalls;
    requiredRunRate = left > 0 ? rate(Math.max(0, target - current.runs), left) : null;
  }
  return { innings: cards, current, target, requiredRunRate, lastSeq: balls.at(-1)?.seq ?? 0 };
}
