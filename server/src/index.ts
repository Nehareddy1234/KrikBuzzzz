import { createServer } from 'node:http';
import { config } from './config.js';
import { createDb } from './db.js';
import { seedAdmin } from './auth.js';
import { MatchBus } from './events.js';
import { Simulator } from './simulator.js';
import { createApp } from './app.js';
import { Hub } from './hub.js';
import { PredictionService } from './predictions.js';
import { OpenAiCompatibleLlm } from './llm.js';
import { LayeredModerator } from './moderation.js';
import { SlidingWindowLimiter } from './ratelimit.js';
import { CommentaryWorker } from './commentary.js';
import { AskService } from './ask.js';
import { InningsSummaryService } from './summary.js';

const db = await createDb();
await seedAdmin(db);
const bus = new MatchBus();

const demo = new Simulator(db, bus, { matchId: 'demo', intervalMs: config.ballIntervalMs, overs: config.matchOvers });
await demo.init();

const llm = new OpenAiCompatibleLlm();
const hub = new Hub(db, bus);
const predictions = new PredictionService(db, bus);
new CommentaryWorker(db, bus, llm);
new InningsSummaryService(db, bus, llm);
await predictions.scorePending('demo');
const server = createServer(createApp(db, new Map([['demo', demo]]), {
  hub,
  predictions,
  chat: { bus, moderator: new LayeredModerator(llm), limiter: new SlidingWindowLimiter(config.chat.rateLimit, config.chat.rateWindowMs) },
  ask: { service: new AskService(db, llm), limiter: new SlidingWindowLimiter(10, 60_000) },
}));
hub.attach(server);

if (process.env.LOG_BALLS === 'true')
  bus.on('match', (id, msg) => {
    if (msg.type === 'ball') console.log(`[${id}] #${msg.seq} ${msg.over}.${msg.ball_in_over} ${msg.bowler} to ${msg.batter}: ${msg.runs_bat}${msg.extra_type ? ' ' + msg.extra_type : ''}${msg.is_wicket ? ' WICKET' : ''} -> ${msg.total_runs}/${msg.total_wickets}`);
    else console.log(`[${id}] ${msg.type}`);
  });

server.listen(config.port, () => {
  console.log(`Krikbuzz API on :${config.port} (db: ${db.kind}, llm: ${llm.enabled ? config.llm.model : 'off'}), WebSocket at /ws`);
  if (config.simulatorEnabled) demo.start();
});

const shutdown = async () => { demo.stop(); hub.close(); server.close(); await db.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
