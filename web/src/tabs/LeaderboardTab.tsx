import type { LeaderRow, User } from '../lib/api';
import { Empty, Skeleton, cx } from '../components/ui';

const TOP = ['bg-amber-400 text-pitch-950', 'bg-slate-300 text-pitch-950', 'bg-[#c98a56] text-pitch-950'];

export function LeaderboardTab({ rows, user }: { rows: LeaderRow[] | null; user: User | null }) {
  if (rows === null)
    return <div className="space-y-2" aria-busy="true">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (!rows.length) return <Empty icon="board" title="No scores yet" hint="Predict an over to get on the board. Points land after each over." />;
  return (
    <table className="w-full overflow-hidden rounded-2xl bg-pitch-800 text-sm tabular-nums">
      <caption className="pb-2 text-left text-sm text-slate-300">Updates after every over. 10 points for the right range, 3 for the one next to it.</caption>
      <thead className="text-xs text-slate-400">
        <tr><th scope="col" className="px-4 py-2 text-left font-medium">#</th><th scope="col" className="text-left font-medium">Fan</th><th scope="col" className="px-2 text-right font-medium">Spot on</th><th scope="col" className="px-4 text-right font-medium">Points</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const me = user?.id === r.userId;
          return (
            <tr key={r.userId} className={cx('border-t border-white/5', me && 'bg-amber-400/10')} aria-current={me ? 'true' : undefined}>
              <td className="px-4 py-2.5"><span className={cx('grid h-7 w-7 place-items-center rounded-full font-semibold', TOP[r.rank - 1])}>{r.rank}</span></td>
              <th scope="row" className="max-w-40 truncate text-left font-medium">{r.name}{me && <span className="ml-1 text-xs text-amber-300">(you)</span>}</th>
              <td className="px-2 text-right text-slate-400">{r.exact}</td>
              <td className="px-4 text-right font-score text-xl font-bold">{r.points}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
