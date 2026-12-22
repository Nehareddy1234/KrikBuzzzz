import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import RedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { createDb, type Db } from '../src/db.js';
import { createApp } from '../src/app.js';
import { MatchBus } from '../src/events.js';
import { Simulator } from '../src/simulator.js';
import { Hub } from '../src/hub.js';
import { LeaderElection, RedisLimiter, attachRedisBus } from '../src/redis.js';

/** One app instance: its own bus, hub, simulator and HTTP server; shared DB and Redis. */
interface Instance { id: string; bus: MatchBus; sim: Simulator; hub: Hub; server: Server; url: string; election: LeaderElection; redis: Redis[] }

let db: Db;
const instances: Instance[] = [];

async function boot(id: string): Promise<Instance> {
  const bus = new MatchBus();
  const cmd = new RedisMock() as unknown as Redis;
  const sub = new RedisMock() as unknown as Redis;
  await attachRedisBus(bus, cmd, sub);
  const sim = new Simulator(db, bus, { matchId: 'demo', intervalMs: 150, overs: 20 });
  await sim.init();
  const hub = new Hub(db, bus, { heartbeatMs: 60_000 });
  const server = createServer(createApp(db, new Map([['demo', sim]]), { hub }));
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  const election = new LeaderElection(cmd, sim, id, 900);
  return { id, bus, sim, hub, server, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, election, redis: [cmd, sub] };
}

function collect(url: string, query: string) {
  const balls: number[] = [];
  const ws = new WebSocket(`${url}/ws?${query}`);
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.type === 'ball') balls.push(m.seq); });
  return { ws, balls, open: new Promise((r) => ws.on('open', r)) };
}
const until = async (pred: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 20)); }
};
const lastSeq = async () => (await db.query(`SELECT last_seq FROM matches WHERE id = 'demo'`)).rows[0].last_seq as number;

beforeAll(async () => {
  db = await createDb({ memory: true });
  instances.push(await boot('A'), await boot('B'));
}, 30000);

afterAll(async () => {
  for (const i of instances) {
    await i.election.stop();
    i.hub.close();
    i.server.close();
    i.redis.forEach((r) => r.disconnect());
  }
  await db.close();
});

describe('G1: two instances behind Redis', () => {
  it('elects exactly one simulator leader', async () => {
    const [a, b] = instances;
    a.election.start();
    await until(() => a.election.leader);
    b.election.start();
    await new Promise((r) => setTimeout(r, 700)); // B tries a few times
    expect(a.election.leader).toBe(true);
    expect(b.election.leader).toBe(false);
    expect(a.sim.running).toBe(true);
    expect(b.sim.running).toBe(false);
  });

  it('fans out balls bowled on A to fans connected to B (and A), in order, no gaps', async () => {
    const [a, b] = instances;
    const start = await lastSeq();
    const onA = collect(a.url, `matchId=demo&since=${start}`);
    const onB = collect(b.url, `matchId=demo&since=${start}`);
    await Promise.all([onA.open, onB.open]);
    await until(() => onB.balls.length >= 8 && onA.balls.length >= 8);
    const n = Math.min(onA.balls.length, onB.balls.length);
    const expected = Array.from({ length: n }, (_, i) => start + 1 + i);
    expect(onB.balls.slice(0, n)).toEqual(expected);
    expect(onA.balls.slice(0, n)).toEqual(expected);
    onA.ws.close(); onB.ws.close();
  });

  it('fails over: when the leader stops, the other instance continues the same feed', async () => {
    const [a, b] = instances;
    const watcher = collect(b.url, `matchId=demo&since=${await lastSeq()}`);
    await watcher.open;
    await until(() => watcher.balls.length >= 2);
    await a.election.stop(); // leader goes away (releases the lock, like a graceful shutdown)
    await until(() => b.election.leader, 5000);
    const before = watcher.balls.length;
    await until(() => watcher.balls.length >= before + 4);
    // One continuous, gap-free sequence across the hand-over
    watcher.balls.forEach((s, i) => i && expect(s).toBe(watcher.balls[i - 1] + 1));
    expect(a.sim.running).toBe(false);
    expect(b.sim.running).toBe(true);
    watcher.ws.close();
    await b.election.stop();
  });

  it('shares the chat rate limit across instances', async () => {
    let t = 1_000_000;
    const shared = new RedisMock() as unknown as Redis;
    const onA = new RedisLimiter(shared, 5, 10_000, 'kb:rl:test:', () => t);
    const onB = new RedisLimiter(shared, 5, 10_000, 'kb:rl:test:', () => t);
    for (let i = 0; i < 5; i++) { t += 100; expect((await (i % 2 ? onA : onB).hit('fan1:demo')).allowed).toBe(true); }
    t += 100;
    const blocked = await onA.hit('fan1:demo');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(10_000 - 500);
    expect((await onB.hit('fan1:demo')).allowed).toBe(false); // the other instance agrees
    expect((await onB.hit('fan2:demo')).allowed).toBe(true);
    t += 10_000;
    expect((await onA.hit('fan1:demo')).allowed).toBe(true);
    shared.disconnect();
  });
});
