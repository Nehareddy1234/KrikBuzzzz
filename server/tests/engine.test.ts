import { describe, it, expect } from 'vitest';
import { MatchEngine, type Delivery } from '../src/cricket/engine.js';
import { computeScoreboard, formatOvers } from '../src/cricket/scoreboard.js';
import { DEMO_TEAMS } from '../src/cricket/teams.js';

/** Deterministic PRNG so tests are reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playMatch(seed: number, overs = 20) {
  const e = new MatchEngine(DEMO_TEAMS, overs);
  const rng = mulberry32(seed);
  const balls: (Delivery & { seq: number })[] = [];
  while (!e.done) {
    const d = e.next(rng);
    balls.push({ ...d, seq: balls.length + 1 });
    e.apply(d);
  }
  return { e, balls };
}

describe('MatchEngine', () => {
  it('plays complete matches with valid invariants', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { e, balls } = playMatch(seed);
      expect(e.result).toBeTruthy();
      for (const inn of [1, 2]) {
        const ib = balls.filter((b) => b.innings === inn);
        const last = ib.at(-1)!;
        expect(last.legal_balls).toBeLessThanOrEqual(120);
        expect(last.total_wickets).toBeLessThanOrEqual(10);
        // totals are a running sum of the deliveries
        expect(last.total_runs).toBe(ib.reduce((s, b) => s + b.runs_bat + b.extras, 0));
        expect(last.legal_balls).toBe(ib.filter((b) => b.is_legal).length);
        // never more than 6 legal balls in an over, and overs are contiguous
        const perOver = new Map<number, number>();
        for (const b of ib) if (b.is_legal) perOver.set(b.over, (perOver.get(b.over) ?? 0) + 1);
        for (const n of perOver.values()) expect(n).toBeLessThanOrEqual(6);
        // a bowler never bowls consecutive overs
        const bowlerByOver = new Map(ib.map((b) => [b.over, b.bowler]));
        for (const [o, bw] of bowlerByOver) if (bowlerByOver.has(o + 1)) expect(bowlerByOver.get(o + 1)).not.toBe(bw);
      }
    }
  });

  it('wides and no-balls do not advance the over', () => {
    const e = new MatchEngine(DEMO_TEAMS, 20);
    const wideRng = () => 0.95; // lands in the "wide" bucket of the outcome table
    const d = e.next(wideRng);
    expect(d.extra_type).toBe('wide');
    expect(d.is_legal).toBe(false);
    expect(d.legal_balls).toBe(0);
    expect(d.ball_in_over).toBe(0);
    e.apply(d);
    expect(e.currentOver).toBe(1);
  });

  it('second innings ends as soon as the target is reached', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { e, balls } = playMatch(seed);
      const first = balls.filter((b) => b.innings === 1).at(-1)!;
      const second = balls.filter((b) => b.innings === 2);
      const beforeLast = second.at(-2);
      if (e.result!.startsWith(DEMO_TEAMS[1].name)) expect(beforeLast!.total_runs).toBeLessThanOrEqual(first.total_runs);
    }
  });

  it('state can be rebuilt by replaying stored deliveries', () => {
    // Live engine plays 150 deliveries; a fresh engine replays the same stored deliveries.
    const live = new MatchEngine(DEMO_TEAMS, 20);
    const rng = mulberry32(7);
    const stored: Delivery[] = [];
    for (let i = 0; i < 150 && !live.done; i++) { const d = live.next(rng); stored.push(d); live.apply(d); }
    const replayed = new MatchEngine(DEMO_TEAMS, 20);
    stored.forEach((d) => replayed.apply(d));
    const snap = (e: MatchEngine) => ({ i: e.innings, r: e.runs, w: e.wickets, l: e.legalBalls, s: e.striker, n: e.nonStriker, t: e.target });
    expect(snap(replayed)).toEqual(snap(live));
    expect(replayed.next(mulberry32(1))).toEqual(live.next(mulberry32(1)));
  });
});

describe('computeScoreboard', () => {
  const base = { innings: 1 as const, batting_team: 'A', batter: 'x', non_striker: 'y', bowler: 'z', extras: 0,
    extra_type: null, is_legal: true, is_wicket: false, wicket_kind: null, dismissed: null };

  it('counts only legal balls toward overs and computes run rate', () => {
    const balls = [
      { ...base, seq: 1, over: 1, ball_in_over: 1, runs_bat: 4, total_runs: 4, total_wickets: 0, legal_balls: 1 },
      { ...base, seq: 2, over: 1, ball_in_over: 1, runs_bat: 0, extras: 1, extra_type: 'wide' as const, is_legal: false, total_runs: 5, total_wickets: 0, legal_balls: 1 },
      { ...base, seq: 3, over: 1, ball_in_over: 2, runs_bat: 0, is_wicket: true, wicket_kind: 'bowled', dismissed: 'x', total_runs: 5, total_wickets: 1, legal_balls: 2 },
    ];
    const sb = computeScoreboard(balls);
    const c = sb.current!;
    expect(c.runs).toBe(5);
    expect(c.wickets).toBe(1);
    expect(c.overs).toBe('0.2');
    expect(c.runRate).toBe(15);
    expect(c.extras.wide).toBe(1);
    expect(c.bowlers[0]).toMatchObject({ name: 'z', runs: 5, wickets: 1, overs: '0.2' });
    expect(c.batters.find((b) => b.name === 'x')).toMatchObject({ runs: 4, balls: 2, fours: 1, out: true });
    expect(c.thisOver).toEqual(['4', '1wd', 'W']);
    expect(sb.lastSeq).toBe(3);
  });

  it('matches engine totals over a full simulated match', () => {
    const { balls } = playMatch(3);
    const sb = computeScoreboard(balls);
    for (const card of sb.innings) {
      const ib = balls.filter((b) => b.innings === card.innings);
      expect(card.runs).toBe(ib.at(-1)!.total_runs);
      expect(card.overs).toBe(formatOvers(ib.filter((b) => b.is_legal).length));
      const batRuns = card.batters.reduce((s, b) => s + b.runs, 0);
      expect(batRuns + card.extras.total).toBe(card.runs);
    }
    expect(sb.target).toBe(sb.innings[0].runs + 1);
  });

  it('formats overs', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(17)).toBe('2.5');
  });
});
