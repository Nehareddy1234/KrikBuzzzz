import { useEffect, useState } from 'react';
import { api, type LeaderRow, type User } from '../lib/api';
import { Empty, Skeleton, cx } from '../components/ui';

const TOP = ['bg-amber-400 text-pitch-950', 'bg-slate-300 text-pitch-950', 'bg-[#c98a56] text-pitch-950'];

/** Last rank seen per fan and match, so moving up or down still shows after switching tabs. */
const seen = new Map<string, { rank: number; moved: number }>();

/** The fan's own place, which may be far below the rows shown. Re-read whenever the table changes. */
function MyRank({ matchId, user, rows }: { matchId: string; user: User; rows: LeaderRow[] | null }) {
  const [me, setMe] = useState<(LeaderRow & { moved: number }) | null>(null);
  useEffect(() => {
    let gone = false;
    api<{ me: LeaderRow | null }>(`/matches/${matchId}/leaderboard`).then(({ me: row }) => {
      if (gone) return;
      if (!row) { setMe(null); return; }
      const key = `${matchId}:${user.id}`;
      const before = seen.get(key);
      const now = !before ? { rank: row.rank, moved: 0 } : before.rank === row.rank ? before : { rank: row.rank, moved: before.rank - row.rank };
      seen.set(key, now);
      setMe({ ...row, moved: now.moved });
    }).catch(() => {}); // keep the last known place
    return () => { gone = true; };
  }, [matchId, user.id, rows]);

  if (!me) return null;
  return (
    <section aria-label="Your place" className="mb-4 flex items-center gap-4 rounded-2xl border border-amber-400/40 bg-pitch-800 px-4 py-3 tabular-nums">
      <p className="font-score text-4xl leading-none font-bold"><span className="sr-only">Rank </span><span aria-hidden className="text-2xl text-slate-400">#</span>{me.rank}</p>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Your place</p>
        <p className={cx('text-sm', me.moved > 0 ? 'text-emerald-300' : 'text-slate-300')}>
          {me.moved ? <><span aria-hidden>{me.moved > 0 ? '▲' : '▼'} </span>{me.moved > 0 ? 'Up' : 'Down'} {Math.abs(me.moved)} since the last change</> : me.scored ? `${me.exact} of ${me.scored} spot on` : 'First points land after the over'}
        </p>
      </div>
      <p className="text-right"><span className="block font-score text-3xl leading-none font-bold">{me.points}</span><span className="text-xs text-slate-400">points</span></p>
    </section>
  );
}

export function LeaderboardTab({ matchId, rows, user }: { matchId: string; rows: LeaderRow[] | null; user: User | null }) {
  if (rows === null)
    return <div className="space-y-2" aria-busy="true">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (!rows.length) return <Empty icon="board" title="No scores yet" hint="Predict an over to get on the board. Points land after each over." />;
  return (
    <>
    {user && <MyRank matchId={matchId} user={user} rows={rows} />}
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
    </>
  );
}
