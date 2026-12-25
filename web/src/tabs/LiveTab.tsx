import { useMemo, useState } from 'react';
import type { Ball, Summary } from '../lib/api';
import { BallChip, Empty, Skeleton, cx } from '../components/ui';

const PAGE = 60;
const FILTERS = [
  { id: 'all', label: 'All balls', match: () => true },
  { id: 'wickets', label: 'Wickets', match: (b: Ball) => b.is_wicket },
  { id: 'boundaries', label: 'Fours and sixes', match: (b: Ball) => b.runs_bat === 4 || b.runs_bat === 6 },
] as const;

/** Many lines open with "bowler to batter,", which the row already shows above them. */
function trimmed(b: Ball): string {
  const lead = `${b.bowler} to ${b.batter}, `;
  const text = b.commentary!.startsWith(lead) ? b.commentary!.slice(lead.length) : b.commentary!;
  return text[0].toUpperCase() + text.slice(1);
}

const overKey = (b: Ball) => `${b.innings}.${b.over}`;

export function LiveTab({ balls, summaries, cycle, loading }: { balls: Ball[]; summaries: Summary[]; cycle: number; loading: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const sums = summaries.filter((s) => s.cycle === cycle);
  const matching = useMemo(() => balls.filter(FILTERS.find((f) => f.id === filter)!.match).reverse(), [balls, filter]);

  // Runs and wickets per over come from every ball, whatever the filter shows.
  const totals = useMemo(() => {
    const m = new Map<string, { runs: number; wickets: number; last: Ball }>();
    for (const b of balls) {
      const o = m.get(overKey(b)) ?? { runs: 0, wickets: 0, last: b };
      m.set(overKey(b), { runs: o.runs + b.runs_bat + b.extras, wickets: o.wickets + (b.is_wicket ? 1 : 0), last: b });
    }
    return m;
  }, [balls]);

  const overs = useMemo(() => {
    const out: Array<{ key: string; balls: Ball[] }> = [];
    for (const b of matching.slice(0, shown)) {
      const g = out.at(-1);
      if (g?.key === overKey(b)) g.balls.push(b); else out.push({ key: overKey(b), balls: [b] });
    }
    return out;
  }, [matching, shown]);

  if (loading && !balls.length) {
    return (
      <ul className="space-y-3" aria-busy="true" aria-label="Loading balls">
        {Array.from({ length: 5 }, (_, i) => <li key={i} className="flex gap-3"><Skeleton className="h-9 w-9 rounded-full" /><Skeleton className="h-9 flex-1" /></li>)}
      </ul>
    );
  }
  if (!balls.length) return <Empty title="No balls yet" hint="The next match is about to start. Balls appear here the moment they're bowled." />;

  return (
    <div className="space-y-4">
      {sums.map((s) => (
        <section key={`${s.cycle}-${s.innings}`} className="rounded-2xl bg-slate-100 p-4 text-pitch-950">
          <h2 className="font-score text-xl font-bold">Innings {s.innings} in short</h2>
          <p className="mt-1 text-sm">{s.summary}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
            {s.highlights.map((h) => <li key={h}>{h}</li>)}
          </ul>
        </section>
      ))}

      <h2 className="sr-only">Ball by ball</h2>
      <div role="group" aria-label="Filter balls" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f.id} aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setShown(PAGE); }}
            className={cx('shrink-0 rounded-full px-3.5 py-2 text-sm font-medium transition', filter === f.id ? 'bg-slate-100 text-pitch-950' : 'bg-pitch-800 text-slate-300 hover:bg-pitch-700')}>
            {f.label}
          </button>
        ))}
      </div>

      {!matching.length && <Empty title={filter === 'wickets' ? 'No wickets yet' : 'No boundaries yet'} hint="They'll show up here as they happen." />}

      {overs.map((o) => {
        const t = totals.get(o.key)!;
        return (
          <section key={o.key} aria-label={`Innings ${t.last.innings}, over ${t.last.over}`} className="overflow-hidden rounded-2xl bg-pitch-900">
            <h3 className="flex items-baseline justify-between gap-3 bg-pitch-800 px-4 py-2 text-sm">
              <span className="font-semibold">Over {t.last.over} <span className="ml-1 font-normal text-slate-400 tabular-nums">{t.runs} runs{t.wickets ? `, ${t.wickets} wkt` : ''}</span></span>
              <span className="truncate text-slate-300 tabular-nums">{t.last.batting_team} {t.last.total_runs}/{t.last.total_wickets}</span>
            </h3>
            <ol aria-label="Newest ball first">
              {o.balls.map((b) => {
                const big = b.is_wicket || b.runs_bat === 4 || b.runs_bat === 6;
                return (
                  <li key={b.seq} className={cx('flex gap-3 border-t border-white/5 px-4 py-3 first:border-0', b.seq === balls.at(-1)!.seq && 'animate-fade-in', b.is_wicket && 'bg-red-600/15')}>
                    <span className="w-7 shrink-0 pt-1.5 text-xs text-slate-400 tabular-nums">{b.over - 1}.{b.ball_in_over}</span>
                    <BallChip ball={b} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-slate-400">{b.bowler} to {b.batter}</p>
                      {b.commentary
                        ? <p className={cx('text-[15px] leading-snug', big && 'font-semibold')}>{trimmed(b)}</p>
                        : <p><span className="sr-only">Commentary loading</span><Skeleton className="mt-1.5 h-3.5 w-3/4" /></p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      {matching.length > shown && (
        <button className="w-full rounded-xl bg-pitch-800 py-3 text-sm font-medium hover:bg-pitch-700" onClick={() => setShown((n) => n + PAGE)}>
          Show older balls
        </button>
      )}
    </div>
  );
}
