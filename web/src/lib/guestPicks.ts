import { bucketFor, pointsFor } from '@shared/buckets';
import type { Ball, Bucket, Prediction } from './api';
import type { OverResult } from './useMatch';

/**
 * Practice predictions for visitors who haven't signed in. They live only in this browser and are scored with
 * the server's own rule, but never sent as points: a browser can't be trusted with a score.
 */
const key = (matchId: string) => `krikbuzz.guest.${matchId}`;

export function loadGuest(matchId: string): Prediction[] {
  try { const rows = JSON.parse(localStorage.getItem(key(matchId)) ?? '[]'); return Array.isArray(rows) ? rows : []; } catch { return []; }
}
export function saveGuest(matchId: string, rows: Prediction[]) {
  try {
    if (rows.length) localStorage.setItem(key(matchId), JSON.stringify(rows.slice(0, 20)));
    else localStorage.removeItem(key(matchId));
  } catch { /* storage full or disabled: picks last until the page closes */ }
}

/** Fills in points for finished overs, and drops picks that can no longer be scored. Returns the same array if nothing changed. */
export function scoreGuest(rows: Prediction[], lastOver: OverResult | null, balls: Ball[], cycle: number): Prediction[] {
  let changed = false;
  const out = rows.flatMap((p) => {
    if (p.points !== null) return [p];
    let runs: number | null = null;
    if (lastOver && lastOver.cycle === p.cycle && lastOver.innings === p.innings && lastOver.over === p.over) runs = lastOver.runs;
    else {
      // The result was missed (page closed, connection lost): once play has moved past the over, add up its balls.
      const last = balls.at(-1);
      const past = cycle > p.cycle || (last && last.cycle === p.cycle && (last.innings > p.innings || (last.innings === p.innings && last.over > p.over)));
      if (!past) return [p];
      const over = balls.filter((b) => b.cycle === p.cycle && b.innings === p.innings && b.over === p.over);
      if (over.length) runs = over.reduce((n, b) => n + b.runs_bat + b.extras, 0);
    }
    changed = true;
    return runs === null ? [] : [{ ...p, points: pointsFor(p.bucket as Bucket, bucketFor(runs)) }];
  });
  return changed ? out : rows;
}
