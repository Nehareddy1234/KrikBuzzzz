import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, BUCKETS, type Bucket, type OpenOver, type Prediction, type User } from '../lib/api';
import type { OverResult } from '../lib/useMatch';
import { Icon } from '../components/Icon';
import { Button, Card, Empty, ErrorBox, Spinner, cx } from '../components/ui';

const HINT: Record<Bucket, string> = { '0-5': 'Tight over', '6-10': 'Steady', '11+': 'Big hitting' };

export function PredictTab({ matchId, user, open, ballsToLock, lastOver, onOpenChange, onSignIn }: {
  matchId: string; user: User | null; open: OpenOver | null | undefined; ballsToLock: number | null; lastOver: OverResult | null;
  onOpenChange: (o: OpenOver | null) => void; onSignIn: () => void;
}) {
  const [mine, setMine] = useState<Prediction[] | null>(null);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setMine((await api<{ predictions: Prediction[] }>(`/matches/${matchId}/predictions/me`)).predictions);
      setLoadError(null);
    } catch (e) { setLoadError((e as Error).message); }
  }, [matchId, user]);

  // Reload when the open over moves on or an over is scored, so points appear.
  useEffect(() => { void load(); }, [load, open?.over, open?.innings, lastOver?.over]);

  if (!user)
    return (
      <Card className="text-center">
        <Empty icon="predict" title="Predict every over" hint="Guess how many runs the next over will go for. 10 points for the right range, 3 for the one next to it." />
        <Button onClick={onSignIn}>Sign in to play</Button>
      </Card>
    );

  const picked = open && mine?.find((p) => p.cycle === open.cycle && p.innings === open.innings && p.over === open.over);

  const submit = async (bucket: Bucket) => {
    if (!open) return;
    setBusy(bucket); setError(null);
    try {
      const r = await api<{ prediction: Prediction }>(`/matches/${matchId}/predictions`, { body: { innings: open.innings, over: open.over, bucket } });
      setMine((m) => [r.prediction, ...(m ?? [])]);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'PREDICTION_LOCKED') {
        setError(`Too late: innings ${open.innings} over ${open.over} has started. Try the next one.`);
        api<{ open: OpenOver | null }>(`/matches/${matchId}/predictions/open`).then((o) => onOpenChange(o.open)).catch(() => {});
      } else if (err.code === 'ALREADY_PREDICTED') {
        setError('You already predicted this over.');
        void load();
      } else setError(err.message);
    } finally { setBusy(null); }
  };

  const myLast = lastOver && mine?.find((p) => p.cycle === lastOver.cycle && p.innings === lastOver.innings && p.over === lastOver.over);

  const scored = mine?.filter((p) => p.points !== null) ?? [];
  const stats = [['Points', scored.reduce((n, p) => n + p.points!, 0)], ['Spot on', scored.filter((p) => p.points === 10).length], ['Overs played', scored.length]] as const;

  return (
    <div className="space-y-4">
      {lastOver && (
        <Card className="animate-fade-in">
          <p className="text-sm text-slate-300">
            Over {lastOver.over} (innings {lastOver.innings}) went for <b className="text-white">{lastOver.runs}</b> runs: <b className="text-amber-300">{lastOver.bucket}</b>.
          </p>
          {myLast && (
            <p className="mt-1 text-sm">
              You picked {myLast.bucket}:{' '}
              <b className={myLast.points ? 'text-emerald-300' : 'text-slate-400'}>{myLast.points === null ? 'scoring…' : `+${myLast.points} points`}</b>
            </p>
          )}
        </Card>
      )}

      <Card>
        {open === undefined ? <Spinner /> : open === null ? (
          <Empty icon="clock" title="Predictions are closed" hint="The match is over. A new match starts in a few seconds." />
        ) : (
          <>
            <h2 className="font-score text-2xl font-bold">How many runs in over {open.over}?</h2>
            <p className="mt-0.5 mb-4 flex items-center gap-1.5 text-sm text-slate-300">
              <Icon name="clock" className="h-4 w-4 text-amber-300" />
              {ballsToLock === null ? `Innings ${open.innings}. Locks at the first ball of the over.` : ballsToLock <= 0 ? 'Locks at the next ball' : `Locks after ${ballsToLock} more ball${ballsToLock > 1 ? 's' : ''}`}
            </p>
            <div role="group" aria-label="Runs range" className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => {
                const chosen = picked && picked.bucket === b;
                return (
                  <button
                    key={b}
                    aria-pressed={Boolean(chosen)}
                    disabled={Boolean(picked) || busy !== null}
                    onClick={() => submit(b)}
                    className={cx('rounded-xl border-2 px-2 py-5 text-center transition',
                      chosen ? 'border-amber-400 bg-amber-400 text-pitch-950'
                        : 'border-transparent bg-pitch-700 hover:border-amber-400/60 disabled:opacity-50')}
                  >
                    <span className="block font-score text-3xl leading-none font-bold">{b}</span>
                    <span className="mt-1.5 block text-xs">{busy === b ? 'Saving…' : HINT[b]}</span>
                  </button>
                );
              })}
            </div>
            {picked && <p className="mt-3 flex items-center gap-1.5 text-sm text-emerald-300" role="status"><Icon name="check" className="h-4 w-4" />You picked {picked.bucket}. Points come after the over.</p>}
            {error && <div className="mt-3"><ErrorBox message={error} /></div>}
          </>
        )}
      </Card>

      {scored.length > 0 && (
        <dl className="grid grid-cols-3 rounded-2xl bg-pitch-800 py-3 text-center">
          {stats.map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse"><dt className="text-xs text-slate-400">{label}</dt><dd className="font-score text-3xl leading-tight font-bold tabular-nums">{value}</dd></div>
          ))}
        </dl>
      )}

      <section aria-labelledby="my-preds">
        <h2 id="my-preds" className="mb-2 text-sm font-semibold text-slate-300">Your predictions</h2>
        {loadError ? <ErrorBox message={loadError} onRetry={load} /> : mine === null ? <Spinner /> : !mine.length ? (
          <p className="text-sm text-slate-400">None yet. Pick a range above.</p>
        ) : (
          <ul className="divide-y divide-white/5 rounded-2xl bg-pitch-800 text-sm">
            {mine.slice(0, 20).map((p) => (
              <li key={p.id} className="flex items-center justify-between px-4 py-3 tabular-nums">
                <span className="text-slate-300">Innings {p.innings}, over {p.over}</span>
                <span>{p.bucket}</span>
                <span className={cx('w-16 text-right font-semibold', p.points ? 'text-emerald-300' : 'text-slate-400')}>
                  {p.points === null ? 'pending' : `+${p.points}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
