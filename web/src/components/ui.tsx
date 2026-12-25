import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Ball } from '../lib/api';
import { Icon, type IconName } from './Icon';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export function Button({ variant = 'primary', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'subtle' }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-2 min-h-11 rounded-xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-amber-400 text-pitch-950 hover:bg-amber-300',
        variant === 'ghost' && 'text-slate-300 hover:bg-pitch-700 hover:text-white',
        variant === 'subtle' && 'bg-pitch-700 text-slate-100 hover:bg-pitch-600',
        className,
      )}
    />
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-2xl bg-pitch-800 p-4', className)}>{children}</section>;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-slate-400">
      <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-amber-400" />
      {label}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cx('block animate-pulse rounded-md bg-pitch-700', className)} />;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
      <span>{message}</span>
      {onRetry && <Button variant="subtle" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function Empty({ title, hint, icon = 'ball' }: { title: string; hint?: string; icon?: IconName }) {
  return (
    <div className="flex flex-col items-center gap-1 py-10 text-center">
      <Icon name={icon} className="mb-1 h-9 w-9 text-amber-300" />
      <p className="font-semibold text-slate-200">{title}</p>
      {hint && <p className="max-w-xs text-sm text-slate-400">{hint}</p>}
    </div>
  );
}

/** A compact symbol for one delivery: 4, 6, W, 1wd... */
export function ballLabel(b: Ball): string {
  if (b.is_wicket) return 'W';
  switch (b.extra_type) {
    case 'wide': return `${b.extras > 1 ? b.extras : ''}wd`;
    case 'noball': return b.runs_bat ? `${b.runs_bat}nb` : 'nb';
    case 'bye': return `${b.extras}b`;
    case 'legbye': return `${b.extras}lb`;
    default: return String(b.runs_bat);
  }
}

export function ballDescription(b: Ball): string {
  if (b.is_wicket) return `wicket, ${b.dismissed} ${b.wicket_kind}`;
  if (b.extra_type) return `${b.extras} ${b.extra_type}${b.runs_bat ? ` plus ${b.runs_bat} runs` : ''}`;
  return b.runs_bat === 0 ? 'dot ball' : `${b.runs_bat} run${b.runs_bat > 1 ? 's' : ''}`;
}

export function BallChip({ ball, size = 'md' }: { ball: Ball; size?: 'sm' | 'md' }) {
  const l = ballLabel(ball);
  const tone = ball.is_wicket ? 'bg-red-600 text-white'
    : ball.runs_bat === 6 ? 'bg-amber-400 text-pitch-950'
    : ball.runs_bat === 4 ? 'bg-emerald-300 text-pitch-950'
    : ball.extra_type ? 'text-slate-200 ring-1 ring-inset ring-slate-400'
    : ball.runs_bat === 0 ? 'bg-pitch-700 text-slate-300' : 'bg-pitch-600 text-slate-100';
  return (
    <span
      title={ballDescription(ball)}
      aria-label={ballDescription(ball)}
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-bold tabular-nums',
        size === 'md' ? 'h-9 min-w-9 px-1.5 text-sm' : 'h-6 min-w-6 px-1 text-[10px]', tone)}
    >
      {l}
    </span>
  );
}
