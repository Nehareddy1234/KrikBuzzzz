import { useEffect, useRef, useState } from 'react';
import type { Ball } from '../lib/api';
import { cx } from './ui';

/** A short celebration: a banner for a four, plus a cannon shot for a six or a sad face for a wicket. Only for balls that arrive live, never for replayed ones. */
export function Moment({ ball, live }: { ball: Ball | undefined; live: boolean }) {
  const [show, setShow] = useState<Ball | null>(null);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    if (!live) { seen.current = null; return; }
    if (!ball) return; // between matches: seq carries on, so the first ball still counts as next
    const isNext = seen.current !== null && ball.seq === seen.current + 1;
    seen.current = ball.seq;
    if (isNext && (ball.is_wicket || ball.runs_bat === 4 || ball.runs_bat === 6)) setShow(ball);
  }, [ball, live]);

  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(null), 2800);
    return () => clearTimeout(t);
  }, [show]);

  if (!show) return null;
  const kind = show.is_wicket ? 'wicket' : show.runs_bat === 6 ? 'six' : 'four';
  return (
    // Decorative: the live score announcement already tells screen readers.
    <div aria-hidden key={show.seq} data-moment={kind} className="pointer-events-none fixed inset-0 z-30 flex items-end justify-center gap-3 overflow-hidden px-4 pb-24 sm:pb-8">
      {kind === 'six' && <Cannon />}
      {kind === 'wicket' && <span className="animate-sad text-7xl leading-none">😢</span>}
      <div className={cx('animate-moment flex items-baseline gap-3 rounded-xl px-5 py-2.5 shadow-lg shadow-black/40',
        kind === 'wicket' ? 'bg-red-600 text-white' : kind === 'six' ? 'bg-amber-400 text-pitch-950' : 'bg-emerald-300 text-pitch-950')}>
        <span className="font-score text-3xl font-bold uppercase">{kind}</span>
        <span className="text-sm font-medium">{kind === 'wicket' ? show.dismissed : show.batter}</span>
      </div>
    </div>
  );
}

/** Fires a cricket ball up and across the screen. With reduced motion only the still cannon shows. */
function Cannon() {
  return (
    <div className="animate-moment relative h-24 w-28 shrink-0">
      <span className="absolute top-1 left-[5.4rem]">
        {[0, 1, 2].map((n) => <span key={n} className="cannon-smoke" style={{ animationDelay: `${0.35 + n * 0.07}s`, left: n * 9 - 12, top: n * -8 }} />)}
        <span className="cannon-flash" />
        <span className="cannon-x"><span className="cannon-y"><span className="cannon-ball" /></span></span>
      </span>
      <svg viewBox="0 0 112 96" className="cannon-recoil absolute inset-0">
        <g transform="rotate(-38 46 60)">
          <path d="M24 46h70v-4h8v36h-8v-4H24a14 14 0 0 1 0-28z" fill="#c9d0c0" />
          <path d="M42 46v28M72 46v28" stroke="#879d8f" strokeWidth="5" />
          <circle cx="8" cy="60" r="5" fill="#c9d0c0" />
        </g>
        <circle cx="46" cy="72" r="20" fill="#7a4f28" stroke="#d9a35c" strokeWidth="5" />
        <path d="M46 54v36M28 72h36M33.500 59.500l25 25M58.500 59.500l-25 25" stroke="#d9a35c" strokeWidth="3" />
        <circle cx="46" cy="72" r="5" fill="#d9a35c" />
      </svg>
    </div>
  );
}
