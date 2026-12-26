import type { ReactNode } from 'react';
import type { InningsCard, Scoreboard } from '@shared/scoreboard';
import type { Ball, Match } from '../lib/api';
import { initials, teamColor } from '../lib/teams';
import { chaseText, shortResult } from '../lib/text';
import { BallChip, Skeleton, cx } from './ui';

export function Crest({ match, team, small }: { match: Match | null; team: string; small?: boolean }) {
  return (
    <span aria-hidden style={{ background: teamColor(match, team) }}
      className={cx('grid shrink-0 place-items-center rounded-lg font-score font-bold text-pitch-950', small ? 'h-8 w-8 text-sm' : 'h-10 w-10 text-lg')}>
      {initials(team)}
    </span>
  );
}

/** Everything the score displays need, worked out once. */
export function scoreView(match: Match | null, board: Scoreboard, balls: Ball[], result: string | null) {
  const cur = board.current;
  const last = balls.at(-1);
  if (!cur || !last) return null;
  const overs = match?.overs ?? 20;
  const need = board.target ? Math.max(0, board.target - cur.runs) : null;
  const chase = chaseText(board, overs);
  const spoken = `${cur.battingTeam} ${cur.runs} for ${cur.wickets} after ${cur.overs} overs` +
    (chase ? `, ${chase.toLowerCase()}` : '') + (result ? `. ${result}` : '');
  return { cur, last, overs, need, chase, spoken };
}

/** Slim bar that stays on screen, so the score is always visible without covering the page. */
export function ScoreBar({ match, board, balls, result, status }: { match: Match | null; board: Scoreboard; balls: Ball[]; result: string | null; status: ReactNode }) {
  const v = scoreView(match, board, balls, result);
  return (
    <div className="flex h-14 items-center gap-3 px-4">
      {v ? (
        <>
          <Crest small match={match} team={v.cur.battingTeam} />
          <p aria-hidden className="flex items-baseline gap-1.5 font-score tabular-nums">
            <span className="text-2xl font-bold">{v.cur.runs}/{v.cur.wickets}</span>
            <span className="text-base text-slate-400">{v.cur.overs}</span>
          </p>
          <p aria-hidden className="min-w-0 flex-1 truncate text-right text-xs text-amber-200">{(result && shortResult(match, result)) ?? v.chase ?? `Run rate ${v.cur.runRate.toFixed(2)}`}</p>
        </>
      ) : <span className="flex-1"><Skeleton className="h-6 w-28" /></span>}
      {status}
    </div>
  );
}

function TeamRow({ match, team, inn, batting }: { match: Match | null; team: string; inn?: InningsCard; batting: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <Crest match={match} team={team} />
      <span className={cx('min-w-0 flex-1 leading-tight', batting ? 'font-semibold' : 'text-slate-300')}>{team}</span>
      {inn ? (
        <span className="flex items-baseline gap-2 font-score tabular-nums">
          {batting
            ? <span key={`${inn.runs}/${inn.wickets}`} className="animate-pop text-5xl leading-none font-bold">{inn.runs}/{inn.wickets}</span>
            : <span className="text-2xl font-semibold text-slate-300">{inn.runs}/{inn.wickets}</span>}
          <span className="w-10 text-right text-lg text-slate-400">{inn.overs}</span>
        </span>
      ) : <span className="text-sm text-slate-400">Yet to bat</span>}
    </div>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div><dt className="text-xs text-slate-400">{label}</dt><dd className="font-score text-xl font-semibold tabular-nums">{value}</dd></div>
);

export function ScoreHeader({ match, board, balls, result, hideResult }: { match: Match | null; board: Scoreboard; balls: Ball[]; result: string | null; hideResult?: boolean }) {
  const v = scoreView(match, board, balls, result);
  if (!v) {
    return (
      <div className="space-y-3 p-4" aria-busy="true">
        <Skeleton className="h-10" /><Skeleton className="h-10" />
        <p className="text-sm text-slate-300">Waiting for the first ball…</p>
      </div>
    );
  }
  const { cur, last } = v;
  const teams = match ? [match.teamA, match.teamB] : [cur.battingTeam];
  const atCrease = [last.batter, last.non_striker].filter((n) => n !== last.dismissed);
  const batters = cur.batters.filter((b) => atCrease.includes(b.name));
  const bowler = cur.bowlers.find((b) => b.name === last.bowler);
  const thisOver = balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const overRuns = thisOver.reduce((s, b) => s + b.runs_bat + b.extras, 0);

  return (
    <div>
      {/* Visual only: MatchPage announces the score to screen readers in one sentence. */}
      <div aria-hidden className="outfield space-y-3 p-4">
        {teams.map((t) => <TeamRow key={t} match={match} team={t} batting={t === cur.battingTeam} inn={board.innings.find((i) => i.battingTeam === t)} />)}
        {result ? !hideResult && <p className="rounded-lg bg-amber-400 px-3 py-2 text-center font-semibold text-pitch-950">{result}</p>
          : v.need !== null && board.target && (
            <div>
              <p className="mb-1.5 font-semibold text-amber-200">{v.chase}</p>
              <span className="block h-1.5 overflow-hidden rounded-full bg-pitch-950/60">
                <span className="block h-full rounded-full transition-[width] duration-500"
                  style={{ width: `${Math.min(100, (cur.runs / board.target) * 100)}%`, background: teamColor(match, cur.battingTeam) }} />
              </span>
            </div>
          )}
        <dl className="flex gap-6">
          <Stat label="Run rate" value={cur.runRate.toFixed(2)} />
          {board.target !== null && <Stat label="Target" value={String(board.target)} />}
          {!result && board.requiredRunRate !== null && <Stat label="Required" value={board.requiredRunRate.toFixed(2)} />}
        </dl>
      </div>

      <div className="space-y-3 p-4 text-sm">
        <ul aria-label="Batters at the crease" className="space-y-1.5">
          {batters.map((b) => (
            <li key={b.name} className="flex justify-between gap-2 tabular-nums">
              <span className="truncate">{b.name}{b.name === last.batter && !last.is_wicket && <span className="text-amber-300" title="Faced the last ball"> *</span>}</span>
              <span><b>{b.runs}</b> <span className="text-slate-400">({b.balls})</span></span>
            </li>
          ))}
        </ul>
        {bowler && (
          <p className="flex justify-between gap-2 border-t border-white/10 pt-2.5 tabular-nums">
            <span className="truncate text-slate-300"><span className="sr-only">Bowling: </span>{bowler.name}</span>
            <span><b>{bowler.wickets}/{bowler.runs}</b> <span className="text-slate-400">({bowler.overs})</span></span>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3" role="group" aria-label={`Over ${last.over}, ${overRuns} runs`}>
          <span className="mr-1 shrink-0 text-xs text-slate-400">Over {last.over}</span>
          {thisOver.map((b) => <span key={b.seq} className="animate-pop"><BallChip ball={b} /></span>)}
          <span aria-hidden className="ml-auto shrink-0 pl-2 text-xs text-slate-300 tabular-nums">{overRuns} runs</span>
        </div>
      </div>
    </div>
  );
}
