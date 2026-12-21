/**
 * Load + reconnect test against a running server (local or deployed).
 *
 *   npx tsx scripts/loadtest.ts [baseUrl] [clients] [seconds]
 *   npx tsx scripts/loadtest.ts https://krikbuzz.example.com 50 30
 *
 * Opens N WebSocket clients on the demo match. Halfway through, it drops a quarter of them
 * and reconnects them with their last seq. At the end, it checks that every client saw every
 * ball exactly once, in order, and reports fan-out latency.
 */
import WebSocket from 'ws';

const base = (process.argv[2] ?? 'http://localhost:4000').replace(/\/$/, '');
const N = Number(process.argv[3] ?? 50);
const seconds = Number(process.argv[4] ?? 30);
const wsBase = base.replace(/^http/, 'ws');

interface Fan { id: number; ws?: WebSocket; seqs: number[]; lastSeq: number; reconnects: number; live: boolean }
const firstSeen = new Map<number, number>();   // seq -> first receipt (ms)
const lastSeen = new Map<number, number>();    // seq -> last receipt across all clients
const serverLag: number[] = [];                // receipt - ball.createdAt (needs synced clocks)

function open(f: Fan, since: number | null) {
  return new Promise<void>((resolve, reject) => {
    const q = since === null ? '' : `&since=${since}`;
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo${q}`);
    f.ws = ws;
    f.live = false;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'replay_done') { f.live = true; resolve(); }
      if (m.type !== 'ball') return;
      const now = Date.now();
      f.seqs.push(m.seq);
      f.lastSeq = m.seq;
      if (!f.live) return; // replayed balls are not live fan-out
      if (!firstSeen.has(m.seq)) firstSeen.set(m.seq, now);
      lastSeen.set(m.seq, now);
      serverLag.push(now - Date.parse(m.createdAt));
    });
    ws.on('error', reject);
  });
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; };

async function main() {
  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  console.log(`health: ${JSON.stringify(health)}  clients: ${N}  duration: ${seconds}s`);
  const startSeq: number = (await fetch(`${base}/api/matches/demo`).then((r) => r.json())).match.lastSeq;
  const fans: Fan[] = Array.from({ length: N }, (_, id) => ({ id, seqs: [], lastSeq: startSeq, reconnects: 0, live: false }));
  await Promise.all(fans.map((f) => open(f, startSeq)));
  console.log(`all ${N} connected at seq ${startSeq}`);

  await new Promise((r) => setTimeout(r, (seconds * 1000) / 2));
  const dropped = fans.filter((f) => f.id % 4 === 0);
  dropped.forEach((f) => f.ws!.terminate());
  console.log(`dropped ${dropped.length} clients; reconnecting in 4s with their last seq`);
  await new Promise((r) => setTimeout(r, 4000));
  await Promise.all(dropped.map((f) => { f.reconnects++; return open(f, f.lastSeq); }));

  await new Promise((r) => setTimeout(r, (seconds * 1000) / 2));
  const endSeq = Math.min(...fans.map((f) => f.lastSeq));
  fans.forEach((f) => f.ws!.close());

  let failures = 0;
  for (const f of fans) {
    const got = f.seqs.filter((s) => s <= endSeq);
    const want = Array.from({ length: endSeq - startSeq }, (_, i) => startSeq + 1 + i);
    if (got.join() !== want.join()) {
      failures++;
      console.log(`client ${f.id}: expected ${want.length} balls, got ${got.length} (dupes/gaps/out of order)`);
    }
  }
  // Spread = time between the first and last client receiving a ball, a clock-skew-free fan-out measure.
  const spreads = [...firstSeen].filter(([s]) => s <= endSeq).map(([s, t]) => lastSeen.get(s)! - t);
  const balls = endSeq - startSeq;
  console.log(`\nballs: ${balls} (${(balls / seconds).toFixed(2)}/s)  clients ok: ${N - failures}/${N}`);
  console.log(`fan-out spread across clients (ms): p50 ${pct(spreads, 0.5)}  p95 ${pct(spreads, 0.95)}  max ${pct(spreads, 1)}`);
  console.log(`receipt - createdAt (ms, needs synced clocks): p50 ${pct(serverLag, 0.5)}  p95 ${pct(serverLag, 0.95)}`);
  console.log(failures ? 'FAIL' : 'PASS: every client got every ball exactly once, in order');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
