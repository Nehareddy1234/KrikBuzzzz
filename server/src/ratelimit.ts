export interface RateDecision { allowed: boolean; remaining: number; retryAfterMs: number }

export interface RateLimiter { hit(key: string): Promise<RateDecision> }

/**
 * Sliding-window log: at most `limit` hits in any `windowMs` span (not fixed buckets, so a fan
 * can't send 5 at 9.9 s and 5 more at 10.1 s). In memory, per instance; a Redis ZSET version
 * implements the same interface for multi-instance (G1).
 */
export class SlidingWindowLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  private sweeper: NodeJS.Timeout;

  constructor(private limit: number, private windowMs: number, private now: () => number = Date.now) {
    this.sweeper = setInterval(() => this.sweep(), Math.max(windowMs, 1000));
    this.sweeper.unref();
  }

  async hit(key: string): Promise<RateDecision> {
    const t = this.now();
    const log = (this.hits.get(key) ?? []).filter((x) => x > t - this.windowMs);
    if (log.length >= this.limit) {
      this.hits.set(key, log);
      return { allowed: false, remaining: 0, retryAfterMs: log[0] + this.windowMs - t };
    }
    log.push(t);
    this.hits.set(key, log);
    return { allowed: true, remaining: this.limit - log.length, retryAfterMs: 0 };
  }

  private sweep() {
    const cutoff = this.now() - this.windowMs;
    for (const [k, log] of this.hits) if (!log.length || log[log.length - 1] <= cutoff) this.hits.delete(k);
  }

  close() { clearInterval(this.sweeper); }
}
