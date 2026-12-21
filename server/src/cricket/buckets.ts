/** Runs buckets fans predict for an over, in order. Adjacent = one step apart. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const POINTS_EXACT = 10;
export const POINTS_ADJACENT = 3;

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 for the right bucket, 3 for the bucket next to it, 0 otherwise. */
export function pointsFor(predicted: Bucket, actual: Bucket): number {
  const d = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return d === 0 ? POINTS_EXACT : d === 1 ? POINTS_ADJACENT : 0;
}
