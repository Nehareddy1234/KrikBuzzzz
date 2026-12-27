import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createDb, type Db } from '../src/db.js';
import { createApp } from '../src/app.js';
import { DEMO_FANS, DEMO_PASSWORD, seedAdmin, seedDemoFans } from '../src/auth.js';
import { MatchBus } from '../src/events.js';
import { Simulator } from '../src/simulator.js';
import { config } from '../src/config.js';

let db: Db;
let app: ReturnType<typeof createApp>;
let sim: Simulator;
const bus = new MatchBus();
const published: any[] = [];
let fanToken = '';
let adminToken = '';

beforeAll(async () => {
  db = await createDb({ memory: true });
  await seedAdmin(db);
  sim = new Simulator(db, bus, { matchId: 'demo', intervalMs: 1000, overs: 2, breakTicks: 0 });
  await sim.init();
  bus.on('match', (_id, m) => published.push(m));
  app = createApp(db, new Map([['demo', sim]]));
}, 30000);

afterAll(async () => { sim.stop(); await db.close(); });

describe('health', () => {
  it('GET /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('auth', () => {
  it('signs up a fan and returns token + user', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email: 'Fan@Example.com', password: 'password123', name: 'Fan' });
    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ email: 'fan@example.com', name: 'Fan', role: 'fan' });
    expect(res.body.user.password_hash).toBeUndefined();
    fanToken = res.body.token;
  });

  it('ignores a role in the signup body', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email: 'sneaky@example.com', password: 'password123', name: 'S', role: 'admin' });
    expect(res.body.user.role).toBe('fan');
  });

  it('rejects duplicate email and bad input', async () => {
    expect((await request(app).post('/api/auth/signup').send({ email: 'fan@example.com', password: 'password123', name: 'X' })).status).toBe(409);
    expect((await request(app).post('/api/auth/signup').send({ email: 'nope', password: 'x', name: '' })).status).toBe(400);
  });

  it('logs in with correct credentials only', async () => {
    const ok = await request(app).post('/api/auth/login').send({ email: 'fan@example.com', password: 'password123' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toEqual(expect.any(String));
    expect(ok.body.user.role).toBe('fan');
    const bad = await request(app).post('/api/auth/login').send({ email: 'fan@example.com', password: 'wrong-password' });
    expect(bad.status).toBe(401);

    const admin = await request(app).post('/api/auth/login').send({ email: config.adminEmail, password: config.adminPassword });
    expect(admin.body.user.role).toBe('admin');
    adminToken = admin.body.token;
  });

  it('GET /api/auth/me needs a valid bearer token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${fanToken}`);
    expect(me.body.user.email).toBe('fan@example.com');
  });
});

describe('matches and balls', () => {
  it('lists the demo match', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches.map((m: any) => m.id)).toContain('demo');
  });

  it('the README test logins work, are fans, and survive a restart', async () => {
    await seedDemoFans(db);
    await seedDemoFans(db);
    for (const { email } of DEMO_FANS) {
      const res = await request(app).post('/api/auth/login').send({ email, password: DEMO_PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.user.role).toBe('fan');
    }
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    for (const { email } of DEMO_FANS) expect(readme).toContain(`| \`${email}\` | \`${DEMO_PASSWORD}\` |`);
  });
  it('a fan can edit their own profile, but not their email or role', async () => {
    const { token, user } = (await request(app).post('/api/auth/signup').send({ email: 'profile@x.com', password: 'password123', name: 'Old Name' })).body;
    const patch = (body: object, t = token) => request(app).patch('/api/auth/me').set('Authorization', `Bearer ${t}`).send(body);
    const details = { name: 'New Name', city: 'Pune', favouriteTeam: 'Chennai Chargers', about: 'Test fan' };
    const res = await patch({ ...details, email: 'other@x.com', role: 'admin', id: 1 });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ ...details, id: user.id, email: 'profile@x.com', role: 'fan' });
    expect(JSON.stringify(res.body)).not.toContain('hash');
    expect((await patch({ city: '' }, res.body.token)).body.user).toMatchObject({ ...details, city: '' }); // only what was sent changes
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).body.user.name).toBe('New Name');

    expect((await request(app).patch('/api/auth/me').send(details)).status).toBe(401);
    for (const bad of [{ name: '  ' }, { name: 'x'.repeat(61) }, { favouriteTeam: 'Nobody' }, { about: 'x'.repeat(201) }]) expect((await patch(bad)).status).toBe(400);
    expect((await patch({ name: 'b1tch' })).status).toBe(422);
  });
  it('simulate is admin only', async () => {
    expect((await request(app).post('/api/matches/demo/simulate').send({})).status).toBe(401);
    expect((await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${fanToken}`).send({})).status).toBe(403);
    const res = await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`).send({ action: 'step', count: 10 });
    expect(res.status).toBe(200);
    expect(res.body.balls).toHaveLength(10);
  });

  it('returns every ball after since, in increasing seq order', async () => {
    const all = (await request(app).get('/api/matches/demo/balls?since=0')).body.balls;
    expect(all.length).toBe(10);
    all.forEach((b: any, i: number) => { expect(b.type).toBe('ball'); expect(b.seq).toBe(i + 1); });
    const tail = (await request(app).get('/api/matches/demo/balls?since=7')).body.balls;
    expect(tail.map((b: any) => b.seq)).toEqual([8, 9, 10]);
    expect((await request(app).get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await request(app).get('/api/matches/nope/balls')).status).toBe(404);
  });

  it('publishes each stored ball on the bus with the same seq', () => {
    expect(published.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('scoreboard agrees with the last ball', async () => {
    const { body } = await request(app).get('/api/matches/demo/scoreboard');
    const last = (await request(app).get('/api/matches/demo/balls?since=9')).body.balls[0];
    expect(body.scoreboard.current.runs).toBe(last.total_runs);
    expect(body.scoreboard.current.wickets).toBe(last.total_wickets);
    expect(body.scoreboard.lastSeq).toBe(10);
  });

  it('loops forever: a finished match starts a new cycle and seq keeps increasing', async () => {
    // 2-over match: at most ~2 innings * (12 legal + extras) deliveries
    for (let i = 0; i < 200 && !published.some((m) => m.type === 'match_start'); i++) await sim.step();
    expect(published.some((m) => m.type === 'innings_end')).toBe(true);
    expect(published.some((m) => m.type === 'match_end')).toBe(true);
    expect(published.some((m) => m.type === 'match_start')).toBe(true);
    const seqs = published.filter((m) => m.type === 'ball').map((m) => m.seq);
    seqs.forEach((s, i) => expect(s).toBe(i + 1));
    const { body } = await request(app).get('/api/matches/demo');
    expect(body.match.cycle).toBe(2);
  });

  it('since=0 starts at the latest loop, not at all history', async () => {
    const get = async (q: string) => (await request(app).get(`/api/matches/demo/balls${q}`)).body.balls;
    // Loop 2 has begun but has no balls yet: show the loop that just finished, never an empty list
    const { rows: [{ max }] } = await db.query('SELECT MAX(cycle) AS max FROM balls');
    const between = await get('?since=0');
    expect(between.length).toBeGreaterThan(0);
    expect(between.every((b: any) => b.cycle === max)).toBe(true);
    let first = await sim.step();
    while (!first || first.cycle !== 2) first = await sim.step();
    const now = await get('?since=0');
    expect(now.every((b: any) => b.cycle === 2)).toBe(true);
    expect(now.at(-1).seq).toBe(first.seq);
    expect(await get('')).toEqual(now);
    // A real position still gets everything after it, across loops
    const all = await get('?since=1');
    expect(all.map((b: any) => b.seq)).toEqual(Array.from({ length: first.seq - 1 }, (_, i) => i + 2));
  });

  it('a restarted simulator resumes from stored state', async () => {
    const before = (await request(app).get('/api/matches/demo/scoreboard')).body.scoreboard;
    const fresh = new Simulator(db, new MatchBus(), { matchId: 'demo', intervalMs: 1000, overs: 2 });
    await fresh.init();
    const ball = await fresh.step();
    expect(ball!.seq).toBe(before.lastSeq + 1);
  });
});

describe('match end', () => {
  it('starts the next match on the very next tick, so the feed never pauses', async () => {
    const own = new MatchBus();
    let ended = false;
    own.on('match', (_id, m) => { if (m.type === 'match_end') ended = true; });
    const s = new Simulator(db, own, { matchId: 'short', intervalMs: 2500, overs: 1 });
    await s.init();
    let last: any;
    while (!ended) last = await s.step();
    expect(await s.step()).toMatchObject({ seq: last.seq + 1, cycle: last.cycle + 1, innings: 1, over: 1 });
  });
});

describe('web app files', () => {
  it('re-checks the page on every visit but caches hashed build files for good', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'krikbuzz-web-'));
    const original = config.webDist;
    try {
      mkdirSync(join(dir, 'assets'));
      writeFileSync(join(dir, 'index.html'), '<!doctype html>');
      writeFileSync(join(dir, 'assets', 'index-abc.css'), 'a{}');
      (config as { webDist: string }).webDist = dir;
      const web = createApp(db, new Map());
      expect((await request(web).get('/')).headers['cache-control']).toBe('no-cache');
      expect((await request(web).get('/assets/index-abc.css')).headers['cache-control']).toContain('immutable');
      expect((await request(web).get('/assets/index-old.css')).status).toBe(404);
    } finally {
      (config as { webDist: string }).webDist = original;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
