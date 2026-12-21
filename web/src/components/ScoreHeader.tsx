import type { Scoreboard } from '@shared/scoreboard';
import type { Ball, Match } from '../lib/api';
import { BallChip, Skeleton } from './ui';

export function ScoreHeader({ match, board, balls, result }: { match: Match | null; board: Scoreboard; balls: Ball[]; result: string | null }) {
  const cur = board.current;
  const last = balls.at(-1);
  const first = board.innings.find((i) => i.innings === 1);

  if (!cur || !last) {
    return (
      <div className="space-y-3" aria-busy="true">
        <p className="text-sm text-slate-400">{match ? match.title : <Skeleton className="h-4 w-48" />}</p>
        <Skeleton className="h-10 w-40" />
        <p className="text-sm text-slate-400">Waiting for the first ball…</p>
      </div>
    );
  }

  const atCrease = [last.batter, last.non_striker].filter((n) => n !== last.dismissed);
  const batters = cur.batters.filter((b) => atCrease.includes(b.name));
  const bowler = cur.bowlers.find((b) => b.name === last.bowler);
  const thisOver = balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const ballsLeft = (match?.overs ?? 20) * 6 - cur.legalBalls;
  const need = board.target ? Math.max(0, board.target - cur.runs) : null;
  const spoken = `${cur.battingTeam} ${cur.runs} for ${cur.wickets} after ${cur.overs} overs` +
    (need !== null ? `, need ${need} from ${ballsLeft} balls` : '') + (result ? `. ${result}` : '');

  return (
    <div className="space-y-3">
      {/* Screen readers hear score changes without the visual detail. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">{spoken}</p>

      <div className="flex items-end justify-between gap-3" aria-hidden>
        <div className="min-w-0">
          <p className="truncate text-xs font-medium uppercase tracking-wider text-slate-400">
            {cur.battingTeam} · Innings {cur.innings}
          </p>
          <p className="flex items-baseline gap-2">
            <span key={cur.runs + '/' + cur.wickets} className="animate-pop text-4xl font-extrabold tabular-nums">{cur.runs}/{cur.wickets}</span>
            <span className="text-base text-slate-400 tabular-nums">({cur.overs} ov)</span>
          </p>
        </div>
        <dl className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-0.5 text-right text-xs tabular-nums">
          <dt className="text-slate-400">CRR</dt><dd className="font-semibold">{cur.runRate.toFixed(2)}</dd>
          {board.target !== null && <><dt className="text-slate-400">Target</dt><dd className="font-semibold">{board.target}</dd></>}
          {board.requiredRunRate !== null && <><dt className="text-slate-400">RRR</dt><dd className="font-semibold">{board.requiredRunRate.toFixed(2)}</dd></>}
        </dl>
      </div>

      {result ? (
        <p className="rounded-lg bg-emerald-500/15 px-3 py-2 text-sm font-semibold text-emerald-300">🏆 {result}</p>
      ) : need !== null ? (
        <p className="text-sm text-amber-200">{cur.battingTeam} need <b>{need}</b> from <b>{ballsLeft}</b> balls</p>
      ) : null}
      {cur.innings === 2 && first && <p className="text-xs text-slate-400">{first.battingTeam} {first.runs}/{first.wickets} ({first.overs})</p>}

      <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <ul className="space-y-0.5" aria-label="Batters at the crease">
          {batters.map((b) => (
            <li key={b.name} className="flex justify-between gap-2 tabular-nums">
              <span className="truncate">{b.name}{b.name === last.batter && !last.is_wicket ? ' *' : ''}</span>
              <span className="text-slate-300">{b.runs} <span className="text-slate-500">({b.balls})</span></span>
            </li>
          ))}
        </ul>
        {bowler && (
          <p className="flex justify-between gap-2 tabular-nums sm:flex-col sm:items-end">
            <span className="truncate text-slate-300">🎯 {bowler.name}</span>
            <span className="text-slate-400">{bowler.wickets}-{bowler.runs} ({bowler.overs})</span>
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1" aria-label={`Over ${last.over}`}>
        <span className="shrink-0 text-xs text-slate-500">Over {last.over}</span>
        {thisOver.map((b) => <span key={b.seq} className="animate-pop"><BallChip ball={b} /></span>)}
      </div>
    </div>
  );
}
