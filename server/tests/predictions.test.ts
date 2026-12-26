import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDb, type Db } from '../src/db.js';
import { createApp } from '../src/app.js';
import { MatchBus } from '../src/events.js';
import { Simulator } from '../src/simulator.js';
import { PredictionService } from '../src/predictions.js';
import { BUCKETS, bucketFor, pointsFor } from '../src/cricket/buckets.js';

let db: Db;
let app: ReturnType<typeof createApp>;
let sim: Simulator;
let svc: PredictionService;
const bus = new MatchBus();
const published: any[] = [];
const tokens: string[] = [];

const until = async (pred: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 5)); }
};
const predict = (i: number, body: object) =>
  request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${tokens[i]}`).send(body);
/** Bowls until the given over has started (its first delivery exists). */
const bowlInto = async (innings: number, over: number) => {
  for (let i = 0; i < 500; i++) {
    const b = await sim.step();
    if (b && b.innings === innings && b.over === over) return b;
  }
  throw new Error('over never started');
};

beforeAll(async () => {
  db = await createDb({ memory: true });
  sim = new Simulator(db, bus, { matchId: 'demo', intervalMs: 1000, overs: 3, breakTicks: 0 });
  await sim.init();
  svc = new PredictionService(db, bus);
  bus.on('match', (_id, m) => published.push(m));
  app = createApp(db, new Map([['demo', sim]]), { predictions: svc });
  for (let i = 0; i < 5; i++) {
    const res = await request(app).post('/api/auth/signup').send({ email: `fan${i}@x.com`, password: 'password123', name: `Fan ${i}` });
    tokens.push(res.body.token);
  }
}, 30000);

afterAll(async () => { await db.close(); });

describe('bucket rules', () => {
  it('maps runs to buckets', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });
  it('scores 10 exact, 3 adjacent, 0 otherwise', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });
});

describe('predictions', () => {
  it('needs auth and a valid body', async () => {
    expect((await request(app).post('/api/matches/demo/predictions').send({ innings: 1, over: 1, bucket: '0-5' })).status).toBe(401);
    expect((await predict(0, { innings: 1, over: 1, bucket: '7-9' })).status).toBe(400);
    expect((await predict(0, { innings: 3, over: 1, bucket: '0-5' })).status).toBe(400);
    expect((await predict(0, { innings: 1, over: 4, bucket: '0-5' })).body.code).toBe('INVALID_OVER');
    expect((await request(app).post('/api/matches/nope/predictions').set('Authorization', `Bearer ${tokens[0]}`)
      .send({ innings: 1, over: 1, bucket: '0-5' })).status).toBe(404);
  });

  it('is open for the first over before any ball', async () => {
    const res = await request(app).get('/api/matches/demo/predictions/open');
    expect(res.body.open).toMatchObject({ innings: 1, over: 1 });
  });

  it('accepts one prediction per fan per over', async () => {
    // fans 0,1,2 cover all three buckets for over 1
    for (let i = 0; i < 3; i++) {
      const res = await predict(i, { innings: 1, over: 1, bucket: BUCKETS[i] });
      expect(res.status).toBe(201);
      expect(res.body.prediction).toMatchObject({ innings: 1, over: 1, bucket: BUCKETS[i], points: null });
    }
    const again = await predict(0, { innings: 1, over: 1, bucket: '11+' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_PREDICTED');
  });

  it('concurrent double-submits: exactly one wins', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => predict(3, { innings: 1, over: 2, bucket: '6-10' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
  });

  it('shows my prediction for the open over', async () => {
    const res = await request(app).get('/api/matches/demo/predictions/open').set('Authorization', `Bearer ${tokens[0]}`);
    expect(res.body.mine).toMatchObject({ innings: 1, over: 1, bucket: '0-5' });
  });

  it('locks an over as soon as its first delivery is bowled', async () => {
    await bowlInto(1, 1);
    const late = await predict(4, { innings: 1, over: 1, bucket: '0-5' });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('PREDICTION_LOCKED');
    expect((await request(app).get('/api/matches/demo/predictions/open')).body.open).toMatchObject({ innings: 1, over: 2 });
    expect(published.some((m) => m.type === 'prediction_open' && m.open?.over === 2)).toBe(true);
  });

  it('scores the over when it ends and publishes a live leaderboard', async () => {
    await bowlInto(1, 2); // over 1 is complete once over 2 starts
    await until(() => published.some((m) => m.type === 'over_scored' && m.over === 1 && m.innings === 1));
    const scored = published.find((m) => m.type === 'over_scored' && m.over === 1);
    const { rows } = await db.query(`SELECT COALESCE(SUM(runs_bat + extras),0)::int AS r FROM balls WHERE innings = 1 AND over = 1`);
    expect(scored.runs).toBe(rows[0].r);
    expect(scored.bucket).toBe(bucketFor(rows[0].r));
    expect(scored.scored).toBe(3);

    const expected = BUCKETS.map((b) => pointsFor(b, scored.bucket));
    const mine = await Promise.all([0, 1, 2].map((i) =>
      request(app).get('/api/matches/demo/predictions/me').set('Authorization', `Bearer ${tokens[i]}`)));
    mine.forEach((res, i) => expect(res.body.predictions[0].points).toBe(expected[i]));

    const lb = await request(app).get('/api/matches/demo/leaderboard').set('Authorization', `Bearer ${tokens[0]}`);
    expect(lb.status).toBe(200);
    const top = lb.body.leaderboard;
    expect(top[0].points).toBe(10);
    for (let i = 1; i < top.length; i++) expect(top[i].points).toBeLessThanOrEqual(top[i - 1].points);
    expect(lb.body.me.points).toBe(expected[0]);
    // Equal points share a rank
    const ranks = new Map<number, number>();
    for (const r of top) { if (ranks.has(r.points)) expect(r.rank).toBe(ranks.get(r.points)); ranks.set(r.points, r.rank); }
    expect(published.some((m) => m.type === 'leaderboard' && m.leaderboard.length >= 3)).toBe(true);
  });

  it('finds a fan\'s own place even when they are below the rows shown', async () => {
    const all = await svc.leaderboard('demo');
    const last = all.at(-1)!;
    const top = await svc.leaderboard('demo', { limit: 1 });
    expect(top).toHaveLength(1);
    expect(top[0].userId).not.toBe(last.userId);
    expect(await svc.standing('demo', last.userId)).toEqual(last);
    expect(await svc.standing('demo', 999_999)).toBeNull();
  });

  it('scoring is idempotent', async () => {
    const before = (await db.query('SELECT user_id, points FROM predictions ORDER BY id')).rows;
    const again = await svc.scoreOver('demo', 1, 1, 1);
    expect(again!.scored).toBe(0);
    expect((await db.query('SELECT user_id, points FROM predictions ORDER BY id')).rows).toEqual(before);
  });

  it('closes the rest of innings 1 at the innings break', async () => {
    for (let i = 0; i < 500 && !published.some((m) => m.type === 'innings_end'); i++) await sim.step();
    const open = (await request(app).get('/api/matches/demo/predictions/open')).body.open;
    expect(open).toMatchObject({ innings: 2, over: 1 });
    expect((await predict(4, { innings: 1, over: 3, bucket: '0-5' })).body.code).toBe('PREDICTION_LOCKED');
    expect((await predict(4, { innings: 2, over: 1, bucket: '0-5' })).status).toBe(201);
  });

  it('scorePending scores overs that finished while the server was down', async () => {
    await db.query(`UPDATE predictions SET points = NULL WHERE innings = 1 AND over = 1`);
    const fresh = new PredictionService(db, new MatchBus());
    await fresh.scorePending('demo');
    const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM predictions WHERE innings = 1 AND over = 1 AND points IS NULL`);
    expect(rows[0].n).toBe(0);
  });
});
