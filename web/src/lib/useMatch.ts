import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, wsUrl, type Ball, type ChatMessage, type LeaderRow, type Match, type OpenOver, type Summary } from './api';

export type ConnStatus = 'connecting' | 'replaying' | 'live' | 'reconnecting' | 'offline';

export interface OverResult { cycle: number; innings: number; over: number; runs: number; bucket: string; scored: number }

interface State {
  cycle: number;
  balls: Ball[];          // current loop only, ordered by seq, no duplicates
  lastSeq: number;        // highest seq seen in ANY loop: what we send as `since` on reconnect
  chat: ChatMessage[];
  leaderboard: LeaderRow[] | null;
  open: OpenOver | null | undefined; // undefined = not loaded yet
  lastOver: OverResult | null;
  summaries: Summary[];
  matchResult: string | null;
  /** The match that just ended, kept so its result can stay up while the next one is already being played. */
  ended: { cycle: number; balls: Ball[]; result: string } | null;
}

type Action =
  | { t: 'ball'; ball: Ball }
  | { t: 'commentary'; seq: number; text: string }
  | { t: 'chat'; messages: ChatMessage[] }
  | { t: 'leaderboard'; rows: LeaderRow[] }
  | { t: 'open'; open: OpenOver | null }
  | { t: 'over'; result: OverResult }
  | { t: 'summary'; summaries: Summary[] }
  | { t: 'match_start'; cycle: number }
  | { t: 'match_end'; result: string; live?: boolean }
  | { t: 'clear_ended' }
  | { t: 'reset' };

const initial: State = { cycle: 0, balls: [], lastSeq: 0, chat: [], leaderboard: null, open: undefined, lastOver: null, summaries: [], matchResult: null, ended: null };

function reducer(s: State, a: Action): State {
  switch (a.t) {
    case 'ball': {
      const b = a.ball;
      if (b.seq <= s.lastSeq) return s; // duplicate from replay/live overlap
      if (b.cycle > s.cycle) return { ...s, cycle: b.cycle, balls: [b], lastSeq: b.seq, matchResult: null, lastOver: null };
      if (b.cycle < s.cycle) return { ...s, lastSeq: b.seq };
      return { ...s, balls: [...s.balls, b], lastSeq: b.seq };
    }
    case 'commentary': {
      const i = s.balls.findIndex((b) => b.seq === a.seq);
      if (i < 0) return s;
      const balls = s.balls.slice();
      balls[i] = { ...balls[i], commentary: a.text };
      return { ...s, balls };
    }
    case 'chat': {
      const seen = new Set(s.chat.map((m) => m.id));
      const add = a.messages.filter((m) => !seen.has(m.id));
      return add.length ? { ...s, chat: [...s.chat, ...add].sort((x, y) => x.id - y.id).slice(-200) } : s;
    }
    case 'leaderboard': return { ...s, leaderboard: a.rows };
    case 'open': return { ...s, open: a.open };
    case 'over': return { ...s, lastOver: a.result };
    case 'summary': {
      const key = (x: Summary) => `${x.cycle}:${x.innings}`;
      const map = new Map(s.summaries.map((x) => [key(x), x]));
      a.summaries.forEach((x) => map.set(key(x), x));
      return { ...s, summaries: [...map.values()].sort((x, y) => y.cycle - x.cycle || y.innings - x.innings) };
    }
    case 'match_start': return a.cycle > s.cycle ? { ...s, cycle: a.cycle, balls: [], matchResult: null, lastOver: null } : s;
    case 'match_end': return { ...s, matchResult: a.result, ended: a.live && s.balls.length ? { cycle: s.cycle, balls: s.balls, result: a.result } : s.ended };
    case 'clear_ended': return { ...s, ended: null };
    case 'reset': return initial;
  }
}

// --- Offline persistence (PWA): the last known state of the match, per match id. ------------------
const storeKey = (id: string) => `krikbuzz.match.${id}`;
interface Saved { cycle: number; balls: Ball[]; lastSeq: number; match: Match | null; result: string | null }

function loadSaved(id: string): Saved | null {
  try { const s = JSON.parse(localStorage.getItem(storeKey(id)) ?? 'null'); return s && Array.isArray(s.balls) ? s : null; } catch { return null; }
}
function hydrate(id: string): State {
  const s = loadSaved(id);
  return s ? { ...initial, cycle: s.cycle, balls: s.balls, lastSeq: s.lastSeq, matchResult: s.result } : initial;
}

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 10000];
const STALL_MS = 20_000; // a ball comes at least every 3 s; silence this long means a dead socket

/**
 * Live state of one match over a WebSocket.
 * On (re)connect it sends `since=<last seq seen>`; the server replays every missed ball, in order,
 * before live ones. The reducer drops anything with seq <= lastSeq, so overlaps are harmless.
 */
export function useMatch(matchId: string) {
  // Start from the saved state: the scorecard shows instantly (even offline), and the first
  // connect asks only for balls after the saved seq instead of replaying the whole innings.
  const [state, dispatch] = useReducer(reducer, matchId, hydrate);
  const [status, setStatus] = useState<ConnStatus>(navigator.onLine ? 'connecting' : 'offline');
  const [match, setMatch] = useState<Match | null>(() => loadSaved(matchId)?.match ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const lastSeq = useRef(0);
  lastSeq.current = state.lastSeq;

  // REST snapshot for things the socket only sends as changes.
  const refresh = useCallback(async () => {
    try {
      const [m, chat, lb, open, sums] = await Promise.all([
        api<{ match: Match }>(`/matches/${matchId}`),
        api<{ messages: ChatMessage[] }>(`/matches/${matchId}/chat?limit=50`),
        api<{ leaderboard: LeaderRow[] }>(`/matches/${matchId}/leaderboard`),
        api<{ open: OpenOver | null }>(`/matches/${matchId}/predictions/open`),
        api<{ summaries: Summary[] }>(`/matches/${matchId}/summaries`),
      ]);
      setMatch(m.match);
      dispatch({ t: 'chat', messages: chat.messages });
      dispatch({ t: 'leaderboard', rows: lb.leaderboard });
      dispatch({ t: 'open', open: open.open });
      dispatch({ t: 'summary', summaries: sums.summaries });
      if (m.match.result) dispatch({ t: 'match_end', result: m.match.result });
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [matchId]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Persist after each ball (about one write every 2.5 s, roughly 100 KB for a full match).
  useEffect(() => {
    if (!state.balls.length) return;
    const saved: Saved = { cycle: state.cycle, balls: state.balls, lastSeq: state.lastSeq, match, result: state.matchResult };
    try { localStorage.setItem(storeKey(matchId), JSON.stringify(saved)); } catch { /* storage full or disabled: live still works */ }
  }, [matchId, state.balls, state.cycle, state.lastSeq, state.matchResult, match]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let attempt = 0;
    let retryTimer: number | undefined;
    let stallTimer: number | undefined;
    let pingTimer: number | undefined;
    let disposed = false;

    const armStall = () => {
      clearTimeout(stallTimer);
      stallTimer = window.setTimeout(() => ws?.close(), STALL_MS);
    };

    const connect = () => {
      if (disposed) return;
      clearTimeout(retryTimer);
      const since = lastSeq.current;
      // No saved state: no `since`, so the server sends the current loop of the match.
      ws = new WebSocket(wsUrl(`/ws?matchId=${encodeURIComponent(matchId)}${since ? `&since=${since}` : ''}`));
      setStatus(attempt ? 'reconnecting' : 'connecting');
      ws.onopen = () => {
        setStatus('replaying');
        armStall();
        pingTimer = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 20_000);
      };
      ws.onmessage = (ev) => {
        armStall();
        let m: any;
        try { m = JSON.parse(ev.data); } catch { return; }
        switch (m.type) {
          case 'hello':
            // The server clamps `since` to its last seq. Lower than ours means its data was reset:
            // drop the saved state, or every new ball would look like a duplicate.
            if (since && m.since < since) {
              dispatch({ t: 'reset' });
              localStorage.removeItem(storeKey(matchId));
              lastSeq.current = 0;
              ws?.close(); // reconnect without `since` to get the current loop from its first ball
            }
            break;
          case 'ball': dispatch({ t: 'ball', ball: m }); break;
          case 'replay_done':
            attempt = 0;
            setStatus('live');
            if (since) void refresh(); // catch up chat/leaderboard missed while offline
            break;
          case 'commentary': dispatch({ t: 'commentary', seq: m.seq, text: m.text }); break;
          case 'chat': dispatch({ t: 'chat', messages: [m.message] }); break;
          case 'leaderboard': dispatch({ t: 'leaderboard', rows: m.leaderboard }); break;
          case 'prediction_open': dispatch({ t: 'open', open: m.open }); break;
          case 'over_scored': dispatch({ t: 'over', result: m }); break;
          case 'innings_summary': dispatch({ t: 'summary', summaries: [m] }); break;
          case 'match_start': dispatch({ t: 'match_start', cycle: m.cycle }); break;
          case 'match_end': dispatch({ t: 'match_end', result: m.result, live: true }); break;
        }
      };
      ws.onclose = () => {
        clearInterval(pingTimer);
        clearTimeout(stallTimer);
        if (disposed) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = BACKOFF_MS[Math.min(attempt++, BACKOFF_MS.length - 1)] * (0.75 + Math.random() / 2);
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    // Network is back: reconnect now instead of waiting out the backoff.
    const online = () => {
      attempt = 0;
      if (ws?.readyState === WebSocket.OPEN) return;
      if (ws) { ws.onclose = null; ws.close(); }
      clearInterval(pingTimer); clearTimeout(stallTimer);
      connect();
    };
    const offline = () => setStatus('offline');
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    connect();
    return () => {
      disposed = true;
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      clearTimeout(retryTimer); clearTimeout(stallTimer); clearInterval(pingTimer);
      ws?.close();
    };
  }, [matchId, refresh]);

  const addChat = useCallback((m: ChatMessage) => dispatch({ t: 'chat', messages: [m] }), []);
  const setOpen = useCallback((o: OpenOver | null) => dispatch({ t: 'open', open: o }), []);

  const clearEnded = useCallback(() => dispatch({ t: 'clear_ended' }), []);

  return { ...state, clearEnded, status, match, loadError, refresh, addChat, setOpen };
}
