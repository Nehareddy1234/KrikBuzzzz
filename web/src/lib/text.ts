import type { Scoreboard } from '@shared/scoreboard';
import type { Ball, Match } from './api';
import { initials } from './teams';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Need 16 from 8 balls", or null when no chase is on. */
export function chaseText(board: Scoreboard, overs: number): string | null {
  if (!board.target || !board.current) return null;
  return `Need ${Math.max(0, board.target - board.current.runs)} from ${count(overs * 6 - board.current.legalBalls, 'ball')}`;
}

/** "Chennai Chargers won by 9 wickets" becomes "CC won by 9 wkts", which fits the slim bar. */
export function shortResult(match: Match | null, result: string): string {
  let s = result;
  for (const t of match ? [match.teamA, match.teamB] : []) s = s.replace(t, initials(t));
  return s.replace(/\bwicket(s?)\b/, 'wkt$1');
}

/** A plain line straight from the ball's data, shown until the commentary arrives. */
export function quickLine(b: Ball): string {
  if (b.is_wicket) return b.wicket_kind === 'lbw' ? `OUT! ${b.dismissed} is out lbw.` : `OUT! ${b.dismissed} is ${b.wicket_kind ?? 'out'}.`;
  switch (b.extra_type) {
    case 'wide': return b.extras > 1 ? `Wide, ${count(b.extras, 'run')}.` : 'Wide.';
    case 'noball': return b.runs_bat ? `No-ball, and ${count(b.runs_bat, 'run')} off the bat.` : 'No-ball.';
    case 'bye': return `${count(b.extras, 'bye')}.`;
    case 'legbye': return `${count(b.extras, 'leg bye')}.`;
  }
  if (b.runs_bat === 4) return 'FOUR!';
  if (b.runs_bat === 6) return 'SIX!';
  return b.runs_bat ? `${count(b.runs_bat, 'run')}.` : 'Dot ball.';
}

export const isBig = (b: Ball) => b.is_wicket || b.runs_bat === 4 || b.runs_bat === 6;

/** When the open over closes for predictions. `null` means it opens a new innings. */
export const lockText = (ballsToLock: number | null) =>
  ballsToLock === null ? 'Locks at the first ball' : ballsToLock <= 0 ? 'Locks at the next ball' : `Locks after ${count(ballsToLock, 'more ball')}`;
