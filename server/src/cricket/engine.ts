/**
 * Pure cricket state machine. No I/O: `next()` proposes a delivery, `apply()` advances state.
 * Because state is a fold over deliveries, it can be rebuilt from stored balls after a restart.
 */

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;

export interface Team { name: string; players: string[] } // 11 players, batting order; last 5 bowl

export interface Delivery {
  innings: 1 | 2;
  batting_team: string;
  over: number;          // 1-based
  ball_in_over: number;  // legal balls in this over after this delivery
  batter: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extras: number;
  extra_type: ExtraType;
  is_legal: boolean;
  is_wicket: boolean;
  wicket_kind: string | null;
  dismissed: string | null;
  total_runs: number;
  total_wickets: number;
  legal_balls: number;
}

export interface ApplyResult { overCompleted: boolean; inningsEnded: boolean; matchEnded: boolean }

export type Rng = () => number;

// Rough T20 distribution for one delivery (weights, not required to sum to 1).
const OUTCOMES: Array<[number, Partial<Delivery> & { kind: string }]> = [
  [33, { kind: 'dot' }],
  [34, { kind: 'runs', runs_bat: 1 }],
  [9, { kind: 'runs', runs_bat: 2 }],
  [1, { kind: 'runs', runs_bat: 3 }],
  [11, { kind: 'runs', runs_bat: 4 }],
  [4.5, { kind: 'runs', runs_bat: 6 }],
  [4.5, { kind: 'wicket' }],
  [3, { kind: 'wide' }],
  [1.5, { kind: 'noball' }],
  [1, { kind: 'bye' }],
  [1, { kind: 'legbye' }],
];
const WICKET_KINDS = ['caught', 'caught', 'bowled', 'lbw', 'run out', 'stumped'];

function pick<T>(rng: Rng, items: Array<[number, T]>): T {
  const total = items.reduce((s, [w]) => s + w, 0);
  let r = rng() * total;
  for (const [w, v] of items) if ((r -= w) < 0) return v;
  return items[items.length - 1][1];
}

export class MatchEngine {
  innings: 1 | 2 = 1;
  runs = 0;
  wickets = 0;
  legalBalls = 0;
  striker: string;
  nonStriker: string;
  nextBatterIdx = 2;
  target: number | null = null;
  firstInningsRuns = 0;
  done = false;
  result: string | null = null;

  constructor(readonly teams: [Team, Team], readonly overs = 20) {
    this.striker = teams[0].players[0];
    this.nonStriker = teams[0].players[1];
  }

  get batting() { return this.teams[this.innings - 1]; }
  get fielding() { return this.teams[2 - this.innings]; }
  get currentOver() { return Math.floor(this.legalBalls / 6) + 1; }

  /** Bowler is a function of the over number, so no bowler bowls consecutive overs. */
  bowlerFor(over: number) {
    const bowlers = this.fielding.players.slice(6);
    return bowlers[(over - 1) % bowlers.length];
  }

  next(rng: Rng = Math.random): Delivery {
    if (this.done) throw new Error('Match is over');
    const o = pick(rng, OUTCOMES);
    let runs_bat = o.runs_bat ?? 0;
    let extras = 0;
    let extra_type: ExtraType = null;
    let is_wicket = false;
    let wicket_kind: string | null = null;
    switch (o.kind) {
      case 'wide': extra_type = 'wide'; extras = 1; break;
      case 'noball': extra_type = 'noball'; extras = 1; runs_bat = pick(rng, [[50, 0], [30, 1], [10, 4], [10, 6]]); break;
      case 'bye': extra_type = 'bye'; extras = pick(rng, [[70, 1], [20, 2], [10, 4]]); break;
      case 'legbye': extra_type = 'legbye'; extras = pick(rng, [[80, 1], [20, 4]]); break;
      case 'wicket': is_wicket = true; wicket_kind = WICKET_KINDS[Math.floor(rng() * WICKET_KINDS.length)]; break;
    }
    const is_legal = extra_type !== 'wide' && extra_type !== 'noball';
    const legal_balls = this.legalBalls + (is_legal ? 1 : 0);
    const inOverBefore = this.legalBalls % 6;
    return {
      innings: this.innings,
      batting_team: this.batting.name,
      over: this.currentOver,
      ball_in_over: inOverBefore + (is_legal ? 1 : 0),
      batter: this.striker,
      non_striker: this.nonStriker,
      bowler: this.bowlerFor(this.currentOver),
      runs_bat,
      extras,
      extra_type,
      is_legal,
      is_wicket,
      wicket_kind,
      dismissed: is_wicket ? this.striker : null,
      total_runs: this.runs + runs_bat + extras,
      total_wickets: this.wickets + (is_wicket ? 1 : 0),
      legal_balls,
    };
  }

  apply(d: Delivery): ApplyResult {
    if (d.innings !== this.innings) throw new Error(`Delivery for innings ${d.innings} but engine is in ${this.innings}`);
    this.runs = d.total_runs;
    this.wickets = d.total_wickets;
    this.legalBalls = d.legal_balls;

    // Batters cross on odd runs actually run (bat runs, or byes/leg byes).
    const ran = d.extra_type === 'bye' || d.extra_type === 'legbye' ? d.extras : d.runs_bat;
    if (ran % 2 === 1) this.swap();

    if (d.is_wicket && d.dismissed) {
      const incoming = this.batting.players[this.nextBatterIdx++] ?? null;
      if (incoming) {
        if (this.striker === d.dismissed) this.striker = incoming;
        else this.nonStriker = incoming;
      }
    }

    const overCompleted = d.is_legal && d.ball_in_over === 6;
    if (overCompleted) this.swap();

    const chased = this.innings === 2 && this.target !== null && this.runs >= this.target;
    const inningsEnded = this.wickets >= 10 || this.legalBalls >= this.overs * 6 || chased;
    let matchEnded = false;

    if (inningsEnded && this.innings === 1) {
      this.firstInningsRuns = this.runs;
      this.target = this.runs + 1;
      this.innings = 2;
      this.runs = this.wickets = this.legalBalls = 0;
      this.striker = this.batting.players[0];
      this.nonStriker = this.batting.players[1];
      this.nextBatterIdx = 2;
    } else if (inningsEnded) {
      matchEnded = true;
      this.done = true;
      const [a, b] = this.teams;
      if (this.runs >= this.target!) this.result = `${b.name} won by ${10 - this.wickets} wickets`;
      else if (this.runs === this.target! - 1) this.result = 'Match tied';
      else this.result = `${a.name} won by ${this.target! - 1 - this.runs} runs`;
    }
    return { overCompleted, inningsEnded, matchEnded };
  }

  private swap() { [this.striker, this.nonStriker] = [this.nonStriker, this.striker]; }
}
