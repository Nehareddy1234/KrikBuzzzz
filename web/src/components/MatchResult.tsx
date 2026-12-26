import { useEffect, useState } from 'react';
import type { Scoreboard } from '@shared/scoreboard';
import type { Match, Prediction, User } from '../lib/api';
import { Crest } from './ScoreHeader';

function Countdown({ until }: { until: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const s = until === null ? null : Math.ceil((until - now) / 1000);
  return <p className="text-sm font-medium tabular-nums">{s === null ? 'The next match starts soon.' : s > 0 ? `Next match in ${s}s` : 'Next match starting…'}</p>;
}

/** The end of a match: who won, who starred, and how the fan's predictions did. */
export function MatchResult({ match, board, result, cycle, user, mine, nextAt }: {
  match: Match | null; board: Scoreboard; result: string; cycle: number; user: User | null; mine: Prediction[] | null; nextAt: number | null;
}) {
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
      <div className="px-4 py-2.5 text-center"><Countdown until={nextAt} /></div>
    </section>
  );
}
