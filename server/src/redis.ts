import type { Redis } from 'ioredis';
import type { MatchBus, MatchMessage } from './events.js';
import type { RateDecision, RateLimiter } from './ratelimit.js';
import type { Simulator } from './simulator.js';

const CHANNEL = 'kb:match:';

/**
 * G1: bridge the bus across instances. `pub` publishes; `sub` is a dedicated subscriber
 * connection (Redis requires one). Redis keeps order per publisher, and the hub dedupes by seq
 * anyway, so a reconnecting fan still gets every ball exactly once.
 */
export async function attachRedisBus(bus: MatchBus, pub: Redis, sub: Redis) {
  await sub.psubscribe(`${CHANNEL}*`);
  sub.on('pmessage', (_pattern: string, channel: string, data: string) => {
    try { bus.emit('fanout', channel.slice(CHANNEL.length), JSON.parse(data)); } catch (e) { console.error('[redis] bad message', e); }
  });
  bus.useTransport({
    publish: (matchId: string, msg: MatchMessage) => {
      pub.publish(CHANNEL + matchId, JSON.stringify(msg)).catch((e) => console.error('[redis] publish failed', e));
    },
  });
}

// Sliding window in a sorted set, atomically in Lua: same semantics as SlidingWindowLimiter, shared by all instances.
const LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1]); local win = tonumber(ARGV[2]); local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - win)
local n = redis.call('ZCARD', key)
if n >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + win - now}
end
redis.call('ZADD', key, now, ARGV[4])
redis.call('PEXPIRE', key, win)
return {1, limit - n - 1}`;

export class RedisLimiter implements RateLimiter {
  private n = 0;
  constructor(private redis: Redis, private limit: number, private windowMs: number, private prefix = 'kb:rl:', private now = Date.now) {}

  async hit(key: string): Promise<RateDecision> {
    const t = this.now();
    const [ok, x] = (await this.redis.eval(LIMIT_LUA, 1, this.prefix + key, t, this.windowMs, this.limit, `${t}-${process.pid}-${this.n++}`)) as [number, number];
    return ok ? { allowed: true, remaining: x, retryAfterMs: 0 } : { allowed: false, remaining: 0, retryAfterMs: Math.max(0, x) };
  }
}

const RENEW_LUA = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_LUA = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;

/**
 * Exactly one instance runs a match's simulator. The leader holds `kb:leader:<match>` (SET NX PX)
 * and renews it every `ttlMs/3`. If it dies, the key expires and another instance takes over,
 * rebuilding the engine from Postgres first. Even a brief overlap can't corrupt the feed:
 * seq is assigned under a row lock in the DB.
 */
export class LeaderElection {
  leader = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly key: string;

  constructor(private redis: Redis, private sim: Simulator, readonly instanceId: string, private ttlMs = 9000, private onChange?: (leader: boolean) => void) {
    this.key = `kb:leader:${sim.matchId}`;
  }

  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), Math.max(200, Math.floor(this.ttlMs / 3)));
    this.timer.unref?.();
  }

  async tick() {
    try {
      if (this.leader) {
        const ok = await this.redis.eval(RENEW_LUA, 1, this.key, this.instanceId, this.ttlMs);
        if (!ok) this.demote();
      } else if ((await this.redis.set(this.key, this.instanceId, 'PX', this.ttlMs, 'NX')) === 'OK') {
        await this.sim.init(); // state may be stale: rebuild from the DB before bowling
        this.leader = true;
        this.sim.start();
        console.log(`[leader] ${this.instanceId} now runs the ${this.sim.matchId} simulator`);
        this.onChange?.(true);
      }
    } catch (e) {
      console.error('[leader] tick failed', e);
      if (this.leader) this.demote(); // can't prove we still hold the lock
    }
  }

  private demote() {
    this.leader = false;
    this.sim.stop();
    console.log(`[leader] ${this.instanceId} lost leadership`);
    this.onChange?.(false);
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.leader) {
      this.sim.stop();
      this.leader = false;
      await this.redis.eval(RELEASE_LUA, 1, this.key, this.instanceId).catch(() => {});
    }
  }
}
