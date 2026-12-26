import { useEffect, useRef, useState } from 'react';
import type { Prediction } from '../lib/api';
import type { OverResult } from '../lib/useMatch';
import { pickFor } from '../lib/usePredictions';
import { cx } from './ui';

/** Tells the fan how their pick did, on any tab, when the over is scored. Sits above the FOUR/SIX banner. */
export function PointsMoment({ lastOver, mine }: { lastOver: OverResult | null; mine: Prediction[] | null }) {
  const [show, setShow] = useState<Prediction | null>(null);
  const told = useRef<number | null>(null);
  const pick = pickFor(mine, lastOver);

  useEffect(() => {
    if (!pick || pick.points === null || told.current === pick.id) return;
    told.current = pick.id;
    setShow(pick);
  }, [pick]);
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(null), 4000);
    return () => clearTimeout(t);
  }, [show]);

  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-52 z-30 flex justify-center px-4 sm:bottom-36">
      {show && (
        <p key={show.id} data-points={show.points} className={cx('animate-points flex items-baseline gap-3 rounded-xl px-5 py-2.5 shadow-lg shadow-black/40',
          show.points === 10 ? 'bg-amber-400 text-pitch-950' : show.points ? 'bg-emerald-300 text-pitch-950' : 'bg-pitch-600 text-slate-100')}>
          <span className="font-score text-3xl font-bold">{show.points === 10 ? 'Spot on!' : show.points ? 'So close!' : 'Not this time'}{show.points ? ` +${show.points}` : ''}</span>
          <span className="text-sm font-medium">You picked {show.bucket}</span>
        </p>
      )}
    </div>
  );
}
