import type { OpenOver, Prediction } from '../lib/api';
import { pickFor } from '../lib/usePredictions';
import { Button } from './ui';

/** After a visitor has played, shows what an account adds. Says plainly that practice points don't count. */
export function GuestInvite({ mine, open, onJoin }: { mine: Prediction[] | null; open: OpenOver | null | undefined; onJoin: () => void }) {
  if (!mine?.length) return null;
  const waiting = pickFor(mine, open);
  const scored = mine.filter((p) => p.points !== null);
  const points = scored.reduce((n, p) => n + p.points!, 0);
  return (
    <section aria-label="Join the leaderboard" className="flex items-center gap-3 rounded-2xl border border-amber-400/40 bg-pitch-800 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{scored.length && !points ? 'Ready for another go?' : scored.length ? `${points} practice point${points === 1 ? '' : 's'} from ${scored.length} over${scored.length === 1 ? '' : 's'}` : 'Make this pick count'}</p>
        <p className="text-sm text-slate-300">
          {waiting ? `Join before over ${waiting.over} starts and your ${waiting.bucket} pick counts on the leaderboard.` : 'Join free and your next picks count on the leaderboard.'}
        </p>
      </div>
      <Button className="shrink-0" onClick={onJoin}>Join free</Button>
    </section>
  );
}
