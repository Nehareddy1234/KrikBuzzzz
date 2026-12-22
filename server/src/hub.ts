import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { Db } from './db.js';
import type { MatchBus, MatchMessage } from './events.js';
import { ballsSince } from './balls.js';

interface Client {
  ws: WebSocket;
  matchId: string;
  /** false while replaying missed balls; live messages are buffered until replay finishes. */
  live: boolean;
  buffer: Array<{ msg: MatchMessage & { seq?: number }; data: string }>;
  lastSeq: number;
  alive: boolean;
}

export interface HubOptions {
  heartbeatMs?: number;
  /** Drop a client whose socket buffer grows past this (a slow consumer must not stall others). */
  maxBufferedBytes?: number;
  replayPageSize?: number;
}

/**
 * WebSocket hub at /ws?matchId=<id>&since=<seq>.
 *
 * Reconnect protocol (no gaps, no duplicates, strictly increasing seq):
 *   1. Join the match room immediately, in "replay" mode, so live messages are buffered, not lost.
 *   2. Read every ball with seq > since from the DB and send them in order.
 *   3. Flush the buffer, skipping any ball with seq <= the last one sent (it was already in the replay).
 *   4. Switch to live mode: from then on every message is sent as it is published.
 * Without step 1, a ball committed between the DB read and joining the room would be missed.
 */
export class Hub {
  readonly wss: WebSocketServer;
  private rooms = new Map<string, Set<Client>>();
  private heartbeat: NodeJS.Timeout;
  private readonly opts: Required<HubOptions>;

  constructor(private db: Db, bus: MatchBus, opts: HubOptions = {}) {
    this.opts = { heartbeatMs: 30_000, maxBufferedBytes: 1 << 20, replayPageSize: 1000, ...opts };
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
    bus.on('fanout', (matchId: string, msg: MatchMessage) => this.broadcast(matchId, msg));
    this.heartbeat = setInterval(() => this.sweep(), this.opts.heartbeatMs);
  }

  attach(server: Server) {
    server.on('upgrade', (req, socket, head) => void this.handleUpgrade(req, socket, head));
  }

  stats() {
    return { clients: this.wss.clients.size, rooms: Object.fromEntries([...this.rooms].map(([k, v]) => [k, v.size])) };
  }

  close() {
    clearInterval(this.heartbeat);
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  private reject(socket: Duplex, status: number, message: string) {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${message}`);
    socket.destroy();
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') return this.reject(socket, 404, 'Not Found');
    const matchId = url.searchParams.get('matchId') ?? '';
    const sinceRaw = url.searchParams.get('since');
    const since = sinceRaw === null || sinceRaw === '' ? null : Number(sinceRaw);
    if (since !== null && (!Number.isInteger(since) || since < 0)) return this.reject(socket, 400, 'Bad Request');
    try {
      const { rows } = await this.db.query('SELECT id, cycle, last_seq FROM matches WHERE id = $1', [matchId]);
      if (!rows[0]) return this.reject(socket, 404, 'Match Not Found');
      // No `since`: a brand-new viewer gets the current loop of the match, not all history.
      // A `since` ahead of the match (stale client after a reset) is clamped, or it would filter out every live ball.
      let from = since === null ? null : Math.min(since, rows[0].last_seq);
      if (from === null) {
        const { rows: r } = await this.db.query(
          'SELECT COALESCE(MIN(seq) - 1, 0) AS s FROM balls WHERE match_id = $1 AND cycle = $2', [matchId, rows[0].cycle]);
        from = Number(r[0].s);
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => void this.onConnection(ws, matchId, from!));
    } catch (e) {
      console.error('[hub] upgrade failed', e);
      this.reject(socket, 500, 'Internal Server Error');
    }
  }

  private async onConnection(ws: WebSocket, matchId: string, since: number) {
    const client: Client = { ws, matchId, live: false, buffer: [], lastSeq: since, alive: true };
    // Step 1: join the room before reading the DB.
    let room = this.rooms.get(matchId);
    if (!room) this.rooms.set(matchId, (room = new Set()));
    room.add(client);

    ws.on('pong', () => { client.alive = true; });
    ws.on('close', () => { room!.delete(client); if (!room!.size) this.rooms.delete(matchId); });
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw) => {
      // Tiny app-level ping for clients (browsers can't send WS ping frames).
      if (raw.toString() === '{"type":"ping"}') ws.send('{"type":"pong"}');
    });

    this.send(client, JSON.stringify({ type: 'hello', matchId, since }));
    try {
      // Step 2: replay from the DB, paged so a long gap doesn't load everything at once.
      for (;;) {
        const page = await ballsSince(this.db, matchId, client.lastSeq, this.opts.replayPageSize);
        for (const b of page) { this.send(client, JSON.stringify(b)); client.lastSeq = b.seq; }
        if (page.length < this.opts.replayPageSize) break;
      }
      // Step 3: flush what was published meanwhile, dropping balls the replay already covered.
      for (const { msg, data } of client.buffer) {
        if (msg.type === 'ball') {
          if ((msg.seq ?? 0) <= client.lastSeq) continue;
          client.lastSeq = msg.seq!;
        }
        this.send(client, data);
      }
      client.buffer = [];
      // Step 4: live. JS is single-threaded, so nothing can be published between the flush and this line.
      client.live = true;
      this.send(client, JSON.stringify({ type: 'replay_done', lastSeq: client.lastSeq }));
    } catch (e) {
      console.error('[hub] replay failed', e);
      ws.close(1011, 'replay failed');
    }
  }

  /** Serialize once, send the same string to every socket in the room. */
  private broadcast(matchId: string, msg: MatchMessage & { seq?: number }) {
    const room = this.rooms.get(matchId);
    if (!room?.size) return;
    const data = JSON.stringify(msg);
    for (const c of room) {
      if (!c.live) { c.buffer.push({ msg, data }); continue; }
      if (msg.type === 'ball') {
        if ((msg.seq ?? 0) <= c.lastSeq) continue;
        c.lastSeq = msg.seq!;
      }
      this.send(c, data);
    }
  }

  private send(c: Client, data: string) {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (c.ws.bufferedAmount > this.opts.maxBufferedBytes) { c.ws.terminate(); return; }
    c.ws.send(data);
  }

  private sweep() {
    for (const room of this.rooms.values())
      for (const c of room) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
  }
}
