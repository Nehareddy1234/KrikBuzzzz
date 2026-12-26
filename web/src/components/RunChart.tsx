import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Ball, Match } from '../lib/api';
import { chartColor } from '../lib/teams';

const W = 340, H = 180, L = 26, R = 40, T = 10, B = 20;

/** Runs by over, one line per team ("worm"). Dots mark wickets. */
export function RunChart({ match, balls }: { match: Match | null; balls: Ball[] }) {
  const [at, setAt] = useState<number | null>(null); // legal balls bowled at the crosshair
  const overs = match?.overs ?? 20;
  const total = overs * 6;
  const series = useMemo(() => [1, 2].flatMap((n) => {
    const inn = balls.filter((b) => b.innings === n);
    return inn.length ? [{ team: inn[0].batting_team, balls: inn, last: inn.at(-1)! }] : [];
  }), [balls]);
  if (!series.length) return null;

  const step = [5, 10, 20, 25, 50, 100].find((s) => Math.max(...series.map((s2) => s2.last.total_runs)) / s <= 4) ?? 100;
  const max = Math.max(step, Math.ceil(Math.max(...series.map((s) => s.last.total_runs)) / step) * step);
  const x = (ball: number) => L + (ball / total) * (W - L - R);
  const y = (runs: number) => H - B - (runs / max) * (H - T - B);
  const scoreAt = (s: (typeof series)[number], ball: number) => (ball > s.last.legal_balls ? null : s.balls.filter((b) => b.legal_balls <= ball).at(-1) ?? null);
  const overTicks = [0, 1, 2, 3, 4, 5].map((i) => Math.round((overs / 5) * i)).filter((v, i, a) => a.indexOf(v) === i);

  // End labels: keep them a line apart when the scores are close.
  const ends = series.map((s) => ({ s, ly: y(s.last.total_runs) })).sort((a, b) => a.ly - b.ly);
  if (ends.length === 2 && x(ends[0].s.last.legal_balls) - x(ends[1].s.last.legal_balls) < 40 && x(ends[1].s.last.legal_balls) - x(ends[0].s.last.legal_balls) < 40 && ends[1].ly - ends[0].ly < 14) {
    const mid = (ends[0].ly + ends[1].ly) / 2;
    ends[0].ly = mid - 7; ends[1].ly = mid + 7;
  }

  const furthest = Math.max(...series.map((s) => s.last.legal_balls));
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setAt(Math.min(furthest, Math.max(0, Math.round(((px - L) / (W - L - R)) * total))));
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    setAt((a) => Math.min(furthest, Math.max(0, (a ?? furthest) + d)));
  };
  const over = (n: number) => `${Math.floor(n / 6)}.${n % 6}`;
  const bowled = Math.max(...series.map((s) => s.last.over));

  return (
    <figure className="p-4">
      <figcaption className="mb-2">
        <span className="block text-sm font-semibold">Runs by over</span>
        {/* The legend doubles as the readout, so nothing covers the lines. */}
        <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300 tabular-nums" aria-live="off">
          {series.map((s) => {
            const b = at === null ? s.last : scoreAt(s, at);
            return (
              <span key={s.team} className="flex items-center gap-1.5">
                <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: chartColor(match, s.team) }} />
                {s.team} <b className="text-slate-100">{b ? `${b.total_runs}/${b.total_wickets}` : at === 0 ? '0/0' : '–'}</b>
              </span>
            );
          })}
          <span className="text-slate-400">{at === null ? 'Dots mark wickets' : `after ${over(at)} overs`}</span>
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-pan-y select-none" role="img" tabIndex={0}
        aria-label={`Runs by over. ${series.map((s) => `${s.team} ${s.last.total_runs} for ${s.last.total_wickets} after ${over(s.last.legal_balls)} overs`).join('. ')}. The table below has every over.`}
        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setAt(null)} onKeyDown={onKey} onBlur={() => setAt(null)}>
        {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-pitch-700" />
            <text x={L - 6} y={y(v) + 3.5} textAnchor="end" className="fill-slate-400 text-[10px]">{v}</text>
          </g>
        ))}
        {overTicks.map((o) => <text key={o} x={x(o * 6)} y={H - 5} textAnchor="middle" className="fill-slate-400 text-[10px]">{o}</text>)}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="stroke-slate-400" />}
        {series.map((s) => (
          <g key={s.team}>
            <polyline fill="none" stroke={chartColor(match, s.team)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
              points={[`${x(0)},${y(0)}`, ...s.balls.map((b) => `${x(b.legal_balls)},${y(b.total_runs)}`)].join(' ')} />
            {s.balls.filter((b) => b.is_wicket).map((b) => (
              <circle key={b.seq} cx={x(b.legal_balls)} cy={y(b.total_runs)} r={4} fill={chartColor(match, s.team)} strokeWidth={2} className="stroke-pitch-800" />
            ))}
          </g>
        ))}
        {ends.map(({ s, ly }) => <text key={s.team} x={x(s.last.legal_balls) + 8} y={ly + 4} className="fill-slate-100 text-xs font-semibold">{s.last.total_runs}</text>)}
      </svg>
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer py-1 text-slate-300">Show as a table</summary>
        <table className="mt-1 w-full tabular-nums">
          <caption className="sr-only">Score at the end of each over</caption>
          <thead className="text-slate-400"><tr><th scope="col" className="py-1 text-left font-medium">Over</th>{series.map((s) => <th key={s.team} scope="col" className="text-right font-medium">{s.team}</th>)}</tr></thead>
          <tbody>
            {Array.from({ length: bowled }, (_, i) => i + 1).map((o) => (
              <tr key={o} className="border-t border-white/5">
                <th scope="row" className="py-1 text-left font-normal">{o}</th>
                {series.map((s) => { const b = s.balls.filter((v) => v.over === o).at(-1); return <td key={s.team} className="text-right">{b ? `${b.total_runs}/${b.total_wickets}` : '–'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
