import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Ball, type OpenOver, type Prediction, type User } from './api';
import { loadGuest, saveGuest, scoreGuest } from './guestPicks';
import type { ConnStatus, OverResult } from './useMatch';

export interface MyPredictions { mine: Prediction[] | null; error: string | null; load: () => Promise<void>; add: (p: Prediction) => void }

const sameOver = (p: Prediction, o: { cycle: number; innings: number; over: number }) =>
  p.cycle === o.cycle && p.innings === o.innings && p.over === o.over;
export const pickFor = (mine: Prediction[] | null, o: { cycle: number; innings: number; over: number } | null | undefined) =>
  (o && mine?.find((p) => sameOver(p, o))) || null;

interface MatchView { status: ConnStatus; lastOver: OverResult | null; open: OpenOver | null | undefined; balls: Ball[]; cycle: number }

/** The fan's own predictions, shared by the Predict tab, the reminder, the points banner and the result. A visitor gets practice picks. */
export function useMyPredictions(matchId: string, user: User | null, { status, lastOver, open, balls, cycle }: MatchView): MyPredictions {
  const [guest, setGuest] = useState(() => loadGuest(matchId));
  const [state, setState] = useState<{ userId: number; rows: Prediction[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userId = user?.id;
  const mine = userId === undefined ? guest : state && state.userId === userId ? state.rows : null;
  const latest = useRef(mine);
  useEffect(() => { latest.current = mine; }, [mine]);

  const load = useCallback(async () => {
    if (userId === undefined) return;
    try {
      const { predictions } = await api<{ predictions: Prediction[] }>(`/matches/${matchId}/predictions/me`);
      setState({ userId, rows: predictions });
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, [matchId, userId]);

  // On sign-in, and after each (re)connect, since overs may have been scored in the gap.
  const live = status === 'live';
  useEffect(() => { void load(); }, [load, live]);
  // After an over, only fans with a pick waiting on it need to ask for their points.
  useEffect(() => {
    if (userId !== undefined && lastOver && pickFor(latest.current, lastOver)?.points === null) void load();
  }, [lastOver, load, userId]);

  useEffect(() => { if (userId === undefined) setGuest((g) => scoreGuest(g, lastOver, balls, cycle)); }, [userId, lastOver, balls, cycle]);
  useEffect(() => { if (userId === undefined) saveGuest(matchId, guest); }, [matchId, userId, guest]);
  // Just signed in: a practice pick still waiting for its over becomes a real one. The server decides whether it's in time.
  useEffect(() => {
    if (userId === undefined || open === undefined) return;
    const waiting = pickFor(loadGuest(matchId), open);
    saveGuest(matchId, []);
    setGuest([]);
    if (!waiting || waiting.points !== null) return;
    api(`/matches/${matchId}/predictions`, { body: { innings: waiting.innings, over: waiting.over, bucket: waiting.bucket } })
      .catch(() => {}) // too late, or already predicted with this account
      .finally(() => void load());
  }, [matchId, userId, open, load]);

  const add = useCallback((p: Prediction) => {
    if (userId === undefined) setGuest((g) => [p, ...g]);
    else setState((s) => ({ userId, rows: [p, ...(s?.userId === userId ? s.rows : [])] }));
  }, [userId]);
  return { mine, error, load, add };
}
