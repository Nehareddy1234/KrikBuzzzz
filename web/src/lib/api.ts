import type { StoredBall } from '@shared/scoreboard';

export type Ball = StoredBall & { type: 'ball'; matchId: string; cycle: number; createdAt: string };
export interface User { id: number; email: string; name: string; role: 'fan' | 'admin' }
export interface Match { id: string; title: string; teamA: string; teamB: string; overs: number; status: string; cycle: number; lastSeq: number; result: string | null }
export interface ChatMessage { id: number; matchId: string; userId: number; name: string; text: string; createdAt: string }
export interface LeaderRow { rank: number; userId: number; name: string; points: number; scored: number; exact: number; pending: number }
export interface Prediction { id: number; cycle: number; innings: number; over: number; bucket: Bucket; points: number | null; createdAt: string }
export interface OpenOver { cycle: number; innings: number; over: number }
export interface Summary { cycle: number; innings: number; summary: string; highlights: string[]; source: string; createdAt: string }
export type Bucket = '0-5' | '6-10' | '11+';
export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly body?: any) { super(message); }
}

const TOKEN_KEY = 'krikbuzz.token';
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY)),
};

export async function api<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError("Can't reach the server. Check your connection.", 0, 'NETWORK');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const retry = res.headers.get('Retry-After');
    throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status, body.code, { ...body, retryAfterSec: retry ? Number(retry) : undefined });
  }
  return body as T;
}

export const wsUrl = (path: string) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
