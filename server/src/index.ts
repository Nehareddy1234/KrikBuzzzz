import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { Redis } from 'ioredis';
import { config } from './config.js';
import { createDb } from './db.js';
import { seedAdmin, seedDemoFans } from './auth.js';
import { MatchBus } from './events.js';
import { Simulator } from './simulator.js';
import { createApp } from './app.js';
import { Hub } from './hub.js';
import { PredictionService } from './predictions.js';
import { createLlms } from './llm.js';
import { LayeredModerator } from './moderation.js';
import { SlidingWindowLimiter, type RateLimiter } from './ratelimit.js';
import { CommentaryWorker } from './commentary.js';
import { AskService } from './ask.js';
import { InningsSummaryService } from './summary.js';
import { LeaderElection, RedisLimiter, attachRedisBus } from './redis.js';

const instanceId = process.env.INSTANCE_ID || `${hostname()}-${process.pid}`;
const db = await createDb();
await seedAdmin(db);
await seedDemoFans(db);
const bus = new MatchBus();

const demo = new Simulator(db, bus, { matchId: 'demo', intervalMs: config.ballIntervalMs, overs: config.matchOvers });
await demo.init();

// G1: with REDIS_URL, fan-out, rate limits and simulator leadership are shared across instances.
let election: LeaderElection | null = null;
let chatLimiter: RateLimiter = new SlidingWindowLimiter(config.chat.rateLimit, config.chat.rateWindowMs);
let askLimiter: RateLimiter = new SlidingWindowLimiter(10, 60_000);
const redisConns: Redis[] = [];
if (config.redisUrl) {
  const cmd = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
  const sub = new Redis(config.redisUrl);
  redisConns.push(cmd, sub);
  await attachRedisBus(bus, cmd, sub);
  chatLimiter = new RedisLimiter(cmd, config.chat.rateLimit, config.chat.rateWindowMs, 'kb:rl:chat:');
  askLimiter = new RedisLimiter(cmd, 10, 60_000, 'kb:rl:ask:');
  election = new LeaderElection(cmd, demo, instanceId);
}

const { commentary: commentaryLlm, interactive: llm } = createLlms();
const hub = new Hub(db, bus);
const predictions = new PredictionService(db, bus);
// Don't spend AI quota on an empty room. With Redis, fans may be on another instance, so assume someone is.
const hasAudience = () => Boolean(config.redisUrl) || hub.stats().clients > 0;
const commentary = new CommentaryWorker(db, bus, commentaryLlm, {
  minGapMs: 60_000 / config.llm.commentaryRpm,
  hasAudience,
});
// Summaries share commentary's quota, so the never-ending demo can't use up Ask's.
new InningsSummaryService(db, bus, commentaryLlm, hasAudience);
await predictions.scorePending('demo');
const server = createServer(createApp(db, new Map([['demo', demo]]), {
  hub,
  predictions,
  chat: { bus, moderator: new LayeredModerator(llm), limiter: chatLimiter },
  ask: { service: new AskService(db, llm), limiter: askLimiter },
  commentary: () => commentary.stats,
  instance: () => ({ id: instanceId, redis: Boolean(config.redisUrl), simulatorLeader: election ? election.leader : demo.running }),
}));
hub.attach(server);

if (process.env.LOG_BALLS === 'true')
  bus.on('match', (id, msg) => {
    if (msg.type === 'ball') console.log(`[${id}] #${msg.seq} ${msg.over}.${msg.ball_in_over} ${msg.bowler} to ${msg.batter}: ${msg.runs_bat}${msg.extra_type ? ' ' + msg.extra_type : ''}${msg.is_wicket ? ' WICKET' : ''} -> ${msg.total_runs}/${msg.total_wickets}`);
    else console.log(`[${id}] ${msg.type}`);
  });

server.listen(config.port, () => {
  console.log(`Krikbuzz API on :${config.port} as ${instanceId} (db: ${db.kind}, redis: ${config.redisUrl ? 'on' : 'off'}, llm: ${llm.enabled ? config.llm.askModel || config.llm.model : 'off'}, commentary: ${commentaryLlm.enabled ? (config.llm.second.apiKey ? config.llm.second.model : config.llm.model) : 'off'}), WebSocket at /ws`);
  if (!config.simulatorEnabled) return;
  if (election) election.start(); else demo.start();
});

const shutdown = async () => {
  await election?.stop(); // hand leadership over immediately instead of waiting for the lock to expire
  demo.stop(); hub.close(); server.close();
  await Promise.all(redisConns.map((r) => r.quit().catch(() => {})));
  await db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
