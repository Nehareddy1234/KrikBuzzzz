import type { StoredBall } from '@shared/scoreboard';

export type Ball = StoredBall & { type: 'ball'; matchId: string; cycle: number; createdAt: string };
export interface User { id: number; email: string; name: string; role: 'fan' | 'admin' }
/** The signed-in fan's own details. */
export interface Profile extends User { city: string; favouriteTeam: string; about: string; createdAt: string }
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

/** Sent when the server rejects the saved login, so the app can show "Sign in" again. */
export const SIGNED_OUT = 'krikbuzz:signed-out';

/**
 * Who the saved login belongs to, read from the token itself, so a fan stays signed in while the server
 * can't be reached. Display only: the server checks the token's signature on every request.
 */
export function savedUser(): User | null {
  try {
    const part = tokenStore.get()!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
    return p.exp * 1000 > Date.now() ? { id: Number(p.sub), email: p.email, name: p.name, role: p.role } : null;
  } catch { return null; }
}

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
    // Only a clear "not valid" signs the fan out, never a lost connection or a server error.
    if (res.status === 401 && token && path !== '/auth/login' && token === tokenStore.get()) {
      tokenStore.set(null);
      window.dispatchEvent(new Event(SIGNED_OUT));
    }
    const retry = res.headers.get('Retry-After');
    throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status, body.code, { ...body, retryAfterSec: retry ? Number(retry) : undefined });
  }
  return body as T;
}

export const wsUrl = (path: string) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
