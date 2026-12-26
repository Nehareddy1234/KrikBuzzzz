import type { OpenOver, Prediction, User } from '../lib/api';
import { lockText } from '../lib/text';
import { pickFor } from '../lib/usePredictions';
import { Icon } from './Icon';

/** Invites fans on the Live tab to predict the next over. Hidden once they have picked. */
export function PredictPrompt({ user, mine, open, ballsToLock, onOpen }: {
  user: User | null; mine: Prediction[] | null; open: OpenOver | null | undefined; ballsToLock: number | null; onOpen: () => void;
}) {
  if (!open || (user && (!mine || pickFor(mine, open)))) return null;
  return (
    <button onClick={onOpen} className="flex w-full items-center gap-3 rounded-2xl border border-amber-400/40 bg-pitch-800 px-4 py-3 text-left transition hover:bg-pitch-700">
      <Icon name="predict" className="h-6 w-6 shrink-0 text-amber-300" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Over {open.over}: how many runs?</span>
        <span className="block text-sm text-slate-300 tabular-nums">{lockText(ballsToLock)}</span>
      </span>
      <span className="shrink-0 text-sm font-semibold text-amber-300">Predict</span>
    </button>
  );
}
