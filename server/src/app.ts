import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { config } from './config.js';
import type { Db } from './db.js';
import { authRouter } from './auth.js';
import { matchesRouter } from './routes/matches.js';
import type { Simulator } from './simulator.js';
import type { Hub } from './hub.js';
import { predictionsRouter, type PredictionService } from './predictions.js';
import { chatRouter } from './chat.js';
import { askRouter, type AskService } from './ask.js';
import { summaryRouter } from './summary.js';
import type { MatchBus } from './events.js';
import type { Moderator } from './moderation.js';
import type { RateLimiter } from './ratelimit.js';

export interface AppDeps {
  hub?: Hub;
  predictions?: PredictionService;
  chat?: { bus: MatchBus; moderator: Moderator; limiter: RateLimiter };
  ask?: { service: AskService; limiter: RateLimiter };
  commentary?: () => object;
  instance?: () => { id: string; redis: boolean; simulatorLeader: boolean };
}

export function createApp(db: Db, sims: Map<string, Simulator>, { hub, predictions, chat, ask, commentary, instance }: AppDeps = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Behind Render/a load balancer: use X-Forwarded-For so per-IP rate limits see real clients.
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/stats', (_req, res) => res.json({ instance: instance?.() ?? null, ws: hub?.stats() ?? null, commentary: commentary?.() ?? null, uptimeSec: Math.round(process.uptime()) }));
  app.use('/api/auth', authRouter(db));
  app.use('/api/matches', matchesRouter(db, sims));
  if (predictions) app.use('/api/matches', predictionsRouter(predictions));
  if (chat) app.use('/api/matches', chatRouter(db, chat.bus, chat.moderator, chat.limiter));
  if (ask) app.use('/api/matches', askRouter(ask.service, ask.limiter));
  app.use('/api/matches', summaryRouter(db));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // Serve the built web app (one deploy for API + UI). The UI uses hash routes, so / is enough.
  if (existsSync(config.webDist)) app.use(express.static(config.webDist, {
    // Build files have a hash in their name and voice clips a version in their path, so they never change. Everything else, the page above all,
    // is re-checked each time: a stale page would ask for files the last deploy removed.
    setHeaders: (res, path) => res.setHeader('Cache-Control',
      /[\\/](assets|voice)[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  }));
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
