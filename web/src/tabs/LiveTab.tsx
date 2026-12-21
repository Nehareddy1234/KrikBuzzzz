import { useMemo, useState } from 'react';
import type { Ball, Summary } from '../lib/api';
import { BallChip, Card, Empty, Skeleton, cx } from '../components/ui';

const PAGE = 60;

export function LiveTab({ balls, summaries, cycle, loading }: { balls: Ball[]; summaries: Summary[]; cycle: number; loading: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const feed = useMemo(() => balls.slice().reverse().slice(0, shown), [balls, shown]);
  const sums = summaries.filter((s) => s.cycle === cycle);

  if (loading && !balls.length) {
    return (
      <ul className="space-y-3" aria-busy="true" aria-label="Loading balls">
        {Array.from({ length: 5 }, (_, i) => <li key={i} className="flex gap-3"><Skeleton className="h-8 w-8 rounded-full" /><Skeleton className="h-8 flex-1" /></li>)}
      </ul>
    );
  }
  if (!balls.length) return <Empty title="No balls yet" hint="The next match is about to start. Balls appear here the moment they're bowled." />;

  return (
    <div className="space-y-3">
      {sums.map((s) => (
        <Card key={`${s.cycle}-${s.innings}`} className="border-amber-400/20 bg-amber-400/5">
          <h3 className="mb-1 text-sm font-semibold text-amber-300">Innings {s.innings} summary</h3>
          <p className="text-sm text-slate-200">{s.summary}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-slate-300">
            {s.highlights.map((h) => <li key={h}>{h}</li>)}
          </ul>
        </Card>
      ))}

      <h2 className="sr-only">Ball by ball</h2>
      <ol className="divide-y divide-white/5" aria-label="Ball by ball, newest first">
        {feed.map((b, i) => {
          const overEnd = b.is_legal && b.ball_in_over === 6;
          return (
            <li key={b.seq} className={cx('flex gap-3 py-3', i === 0 && 'animate-fade-in')}>
              <div className="flex w-12 shrink-0 flex-col items-center gap-1">
                <BallChip ball={b} />
                <span className="text-[11px] tabular-nums text-slate-500">{b.over - 1}.{b.ball_in_over}</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-slate-400">{b.bowler} to {b.batter}</p>
                {b.commentary
                  ? <p className="text-sm text-slate-100">{b.commentary}</p>
                  : <p className="text-sm italic text-slate-500"><span className="sr-only">Commentary loading</span><Skeleton className="mt-1 h-4 w-3/4" /></p>}
                {overEnd && <p className="mt-1 text-xs font-medium text-amber-300/80">End of over {b.over}: {b.batting_team} {b.total_runs}/{b.total_wickets}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {balls.length > shown && (
        <button className="w-full rounded-xl py-2 text-sm text-slate-300 hover:bg-pitch-700" onClick={() => setShown((n) => n + PAGE)}>
          Show older balls
        </button>
      )}
    </div>
  );
}
