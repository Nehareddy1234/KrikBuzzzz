import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, BUCKETS, type Bucket, type OpenOver, type Prediction, type User } from '../lib/api';
import type { OverResult } from '../lib/useMatch';
import { Button, Card, Empty, ErrorBox, Spinner, cx } from '../components/ui';

const LABEL: Record<Bucket, string> = { '0-5': '0–5 runs', '6-10': '6–10 runs', '11+': '11+ runs' };

export function PredictTab({ matchId, user, open, lastOver, onOpenChange, onSignIn }: {
  matchId: string; user: User | null; open: OpenOver | null | undefined; lastOver: OverResult | null;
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
        <Empty icon="🎯" title="Predict every over" hint="Guess how many runs the next over will go for. 10 points for the right range, 3 for the one next to it." />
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
          <Empty icon="⏸️" title="Predictions are closed" hint="The match is over. A new match starts in a few seconds." />
        ) : (
          <>
            <h2 className="text-base font-semibold">How many runs in innings {open.innings}, over {open.over}?</h2>
            <p className="mb-3 text-xs text-slate-400">Locks the moment the over's first ball is bowled.</p>
            <div role="group" aria-label="Runs range" className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => {
                const chosen = picked && picked.bucket === b;
                return (
                  <button
                    key={b}
                    aria-pressed={Boolean(chosen)}
                    disabled={Boolean(picked) || busy !== null}
                    onClick={() => submit(b)}
                    className={cx('rounded-xl border px-2 py-4 text-center transition',
                      chosen ? 'border-amber-400 bg-amber-400 text-pitch-950'
                        : 'border-white/10 bg-pitch-700 hover:border-amber-400/60 disabled:opacity-50')}
                  >
                    <span className="block text-lg font-bold">{b}</span>
                    <span className="text-xs opacity-80">{busy === b ? 'Saving…' : LABEL[b].replace(/^[^ ]+ /, '')}</span>
                  </button>
                );
              })}
            </div>
            {picked && <p className="mt-3 text-sm text-emerald-300" role="status">✓ Locked in: {picked.bucket}. Results after the over.</p>}
            {error && <div className="mt-3"><ErrorBox message={error} /></div>}
          </>
        )}
      </Card>

      <section aria-labelledby="my-preds">
        <h2 id="my-preds" className="mb-2 text-sm font-semibold text-slate-300">Your predictions</h2>
        {loadError ? <ErrorBox message={loadError} onRetry={load} /> : mine === null ? <Spinner /> : !mine.length ? (
          <p className="text-sm text-slate-400">None yet. Pick a range above.</p>
        ) : (
          <ul className="divide-y divide-white/5 rounded-2xl bg-pitch-800 text-sm">
            {mine.slice(0, 20).map((p) => (
              <li key={p.id} className="flex items-center justify-between px-4 py-2 tabular-nums">
                <span className="text-slate-300">Inn {p.innings} · Over {p.over}</span>
                <span>{p.bucket}</span>
                <span className={cx('w-16 text-right font-semibold', p.points ? 'text-emerald-300' : 'text-slate-500')}>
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
