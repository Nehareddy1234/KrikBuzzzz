import { useEffect, useMemo } from 'react';
import { computeScoreboard } from '@shared/scoreboard';
import type { Ball, Match, Prediction, Summary, User } from '../lib/api';
import { Crest } from './ScoreHeader';

const SHOW_MS = 15_000;

/** The end of a match: who won, who starred, and how the fan's predictions did. The next match plays on underneath. */
export function MatchResult({ match, ended, summaries, user, mine, onClose }: {
  match: Match | null; ended: { cycle: number; balls: Ball[]; result: string }; summaries: Summary[]; user: User | null; mine: Prediction[] | null; onClose: () => void;
}) {
  const { cycle, balls, result } = ended;
  const board = useMemo(() => computeScoreboard(balls, match?.overs ?? 20), [balls, match?.overs]);
  const summary = summaries.find((s) => s.cycle === cycle && s.innings === 2);
  useEffect(() => {
    const t = setTimeout(onClose, SHOW_MS);
    return () => clearTimeout(t);
  }, [cycle, onClose]);
  const winner = match && [match.teamA, match.teamB].find((t) => result.startsWith(t));
  const bat = board.innings.flatMap((i) => i.batters).sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = board.innings.flatMap((i) => i.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const scored = (mine ?? []).filter((p) => p.cycle === cycle && p.points !== null);
  const points = scored.reduce((n, p) => n + p.points!, 0);
  const facts = [
    bat && { label: 'Top scorer', name: bat.name, value: `${bat.runs} (${bat.balls})` },
    bowl && { label: 'Best bowling', name: bowl.name, value: `${bowl.wickets}/${bowl.runs}` },
    user && mine && { label: 'Your predictions', name: scored.length ? `${scored.length} over${scored.length > 1 ? 's' : ''} played` : 'None this match', value: `${points} pts` },
  ].filter((f) => !!f);
  return (
    <section aria-label="Match result" className="animate-fade-in mb-4 overflow-hidden rounded-2xl bg-amber-400 text-pitch-950">
      <div className="flex items-center gap-3 p-4">
        {winner && <Crest match={match} team={winner} />}
        <h2 className="min-w-0 flex-1 font-score text-2xl leading-tight font-bold sm:text-3xl">{result}</h2>
      </div>
      <dl className="divide-y divide-white/10 bg-pitch-800 px-4 text-slate-100">
        {facts.map((f) => (
          <div key={f.label} className="flex items-center justify-between gap-3 py-2.5">
            <dt className="min-w-0"><span className="block text-xs text-slate-400">{f.label}</span><span className="block truncate font-medium">{f.name}</span></dt>
            <dd className="shrink-0 font-score text-2xl font-bold tabular-nums">{f.value}</dd>
          </div>
        ))}
      </dl>
      {summary && <p className="border-t border-white/10 bg-pitch-800 px-4 py-3 text-sm text-slate-200">{summary.summary}</p>}
      <div className="flex items-center justify-between gap-3 py-1 pr-1 pl-4 text-sm font-medium">
        <span>The next match has started.</span>
        <button onClick={onClose} className="min-h-11 rounded-xl px-4 font-semibold hover:bg-pitch-950/10">Close</button>
      </div>
    </section>
  );
}
