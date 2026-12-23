import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createDb, type Db } from '../src/db.js';
import { createApp } from '../src/app.js';
import { MatchBus } from '../src/events.js';
import { Simulator } from '../src/simulator.js';
import { Hub } from '../src/hub.js';

let db: Db;
let server: Server;
let hub: Hub;
let sim: Simulator;
let base = '';

interface TestClient {
  ws: WebSocket;
  msgs: any[];
  balls: () => any[];
  waitFor: (pred: (msgs: any[]) => boolean, ms?: number) => Promise<void>;
  receivedAt: Map<number, number>;
}

function connect(query: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base}/ws?${query}`);
    const msgs: any[] = [];
    const receivedAt = new Map<number, number>();
    const waiters: Array<() => void> = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      msgs.push(m);
      if (m.type === 'ball') receivedAt.set(m.seq, performance.now());
      waiters.forEach((w) => w());
    });
    ws.on('open', () => resolve({
      ws, msgs, receivedAt,
      balls: () => msgs.filter((m) => m.type === 'ball'),
      waitFor: (pred, ms = 5000) => new Promise<void>((res, rej) => {
        if (pred(msgs)) return res();
        const t = setTimeout(() => rej(new Error(`timeout; got ${msgs.map((m) => m.type + (m.seq ?? '')).join(',')}`)), ms);
        waiters.push(() => { if (pred(msgs)) { clearTimeout(t); res(); } });
      }),
    }));
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

const replayDone = (msgs: any[]) => msgs.some((m) => m.type === 'replay_done');
const hasSeq = (seq: number) => (msgs: any[]) => msgs.some((m) => m.type === 'ball' && m.seq === seq);
const expectContiguous = (balls: any[], from: number, to: number) =>
  expect(balls.map((b) => b.seq)).toEqual(Array.from({ length: to - from + 1 }, (_, i) => from + i));

beforeAll(async () => {
  db = await createDb({ memory: true });
  const bus = new MatchBus();
  sim = new Simulator(db, bus, { matchId: 'demo', intervalMs: 1000, overs: 20 });
  await sim.init();
  hub = new Hub(db, bus, { heartbeatMs: 60_000, replayPageSize: 7 }); // small pages exercise paging
  server = createServer(createApp(db, new Map([['demo', sim]]), { hub }));
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (let i = 0; i < 20; i++) await sim.step();
}, 30000);

afterAll(async () => { hub.close(); server.close(); await db.close(); });

describe('WebSocket hub', () => {
  it('rejects unknown matches and bad since', async () => {
    await expect(connect('matchId=nope&since=0')).rejects.toThrow('HTTP 404');
    await expect(connect('matchId=demo&since=abc')).rejects.toThrow('HTTP 400');
  });

  it('replays every ball after since in order (across pages), then goes live', async () => {
    const c = await connect('matchId=demo&since=0');
    await c.waitFor(replayDone);
    expectContiguous(c.balls(), 1, 20);
    c.balls().forEach((b) => expect(b.type).toBe('ball'));
    const next = await sim.step();
    await c.waitFor(hasSeq(next!.seq));
    expectContiguous(c.balls(), 1, 21);
    c.ws.close();
  });

  it('a reconnecting client with its last seq gets only the missed balls, then live ones', async () => {
    const first = await connect('matchId=demo&since=0');
    await first.waitFor(replayDone);
    const last = first.balls().at(-1).seq;
    first.ws.close(); // fan loses network...
    for (let i = 0; i < 5; i++) await sim.step(); // ...and misses 5 balls
    const again = await connect(`matchId=demo&since=${last}`);
    await again.waitFor(replayDone);
    expectContiguous(again.balls(), last + 1, last + 5);
    const live = await sim.step();
    await again.waitFor(hasSeq(live!.seq));
    expectContiguous(again.balls(), last + 1, live!.seq);
    again.ws.close();
  });

  it('no gaps or duplicates when balls are bowled while clients are connecting', async () => {
    const start = (await db.query('SELECT last_seq FROM matches WHERE id = $1', ['demo'])).rows[0].last_seq;
    // Connect 20 clients at different `since` values while the simulator keeps bowling.
    const pending: Promise<TestClient>[] = [];
    const bowling = (async () => { for (let i = 0; i < 15; i++) { await sim.step(); await new Promise((r) => setTimeout(r, 3)); } })();
    for (let i = 0; i < 20; i++) {
      pending.push(connect(`matchId=demo&since=${start - (i % 10)}`));
      await new Promise((r) => setTimeout(r, 2));
    }
    await bowling;
    const clients = await Promise.all(pending);
    const end = start + 15;
    await Promise.all(clients.map((c) => c.waitFor(hasSeq(end))));
    clients.forEach((c, i) => expectContiguous(c.balls(), start - (i % 10) + 1, end));
    clients.forEach((c) => c.ws.close());
  });

  it('without since, a new viewer gets the current loop of the match', async () => {
    const c = await connect('matchId=demo');
    await c.waitFor(replayDone);
    expect(c.msgs[0]).toMatchObject({ type: 'hello', since: 0 }); // first loop starts at seq 1
    c.ws.close();
  });

  it('fans out every ball to 50 clients within 1 second', async () => {
    const clients = await Promise.all(Array.from({ length: 50 }, () => connect('matchId=demo&since=999999')));
    await Promise.all(clients.map((c) => c.waitFor(replayDone)));
    const sent = new Map<number, number>();
    for (let i = 0; i < 10; i++) {
      const t = performance.now();
      const b = await sim.step();
      sent.set(b!.seq, t);
    }
    const lastSeq = Math.max(...sent.keys());
    await Promise.all(clients.map((c) => c.waitFor(hasSeq(lastSeq))));
    let worst = 0;
    for (const c of clients) {
      expect(c.balls().map((b) => b.seq)).toEqual([...sent.keys()]);
      for (const [seq, t] of sent) worst = Math.max(worst, c.receivedAt.get(seq)! - t);
    }
    expect(worst).toBeLessThan(1000);
    expect(hub.stats().rooms.demo).toBe(50);
    clients.forEach((c) => c.ws.close());
  });

  it('since=0 replays only the current loop, while a real since replays across loops', async () => {
    const before = (await db.query('SELECT last_seq FROM matches WHERE id = $1', ['demo'])).rows[0].last_seq;
    await sim.newCycle();
    let b = await sim.step();
    while (!b) b = await sim.step();
    const fresh = await connect('matchId=demo&since=0');
    await fresh.waitFor(replayDone);
    expectContiguous(fresh.balls(), before + 1, b.seq);
    const returning = await connect(`matchId=demo&since=${before - 5}`);
    await returning.waitFor(replayDone);
    expectContiguous(returning.balls(), before - 4, b.seq);
    fresh.ws.close(); returning.ws.close();
  });
});
