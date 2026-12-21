import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { computeScoreboard } from '@shared/scoreboard';
import { api, ApiError, type Match } from './lib/api';
import { useAuth } from './lib/auth';
import { useMatch, type ConnStatus } from './lib/useMatch';
import { Button, Card, ErrorBox, Skeleton, Spinner, cx } from './components/ui';
import { ScoreHeader } from './components/ScoreHeader';
import { LiveTab } from './tabs/LiveTab';
import { ScorecardTab } from './tabs/ScorecardTab';
import { PredictTab } from './tabs/PredictTab';
import { LeaderboardTab } from './tabs/LeaderboardTab';
import { ChatTab } from './tabs/ChatTab';
import { AskTab } from './tabs/AskTab';

export const go = (path: string) => { location.hash = path; };

// ---------------------------------------------------------------- Auth

export function AuthPage({ mode, next }: { mode: 'login' | 'signup'; next: string }) {
  const { login, signup } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [mode]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === 'login') await login(email, password); else await signup(name, email, password);
      go(next);
    } catch (err) {
      setError((err as ApiError).message);
    } finally { setBusy(false); }
  };

  const field = 'mt-1 w-full rounded-xl bg-pitch-700 px-3 py-2.5 text-sm placeholder:text-slate-500';
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-10">
      <Card>
        <h1 ref={heading} tabIndex={-1} className="mb-1 text-xl font-bold">{mode === 'login' ? 'Welcome back' : 'Join Krikbuzz'}</h1>
        <p className="mb-5 text-sm text-slate-400">{mode === 'login' ? 'Sign in to predict overs and chat.' : 'Create a free fan account.'}</p>
        <form onSubmit={submit} className="space-y-4" noValidate={false}>
          {mode === 'signup' && (
            <div><label htmlFor="name" className="text-sm font-medium">Name</label>
              <input id="name" required maxLength={60} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} className={field} /></div>
          )}
          <div><label htmlFor="email" className="text-sm font-medium">Email</label>
            <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} /></div>
          <div><label htmlFor="password" className="text-sm font-medium">Password</label>
            <input id="password" type="password" required minLength={mode === 'signup' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              aria-describedby={mode === 'signup' ? 'pw-hint' : undefined} value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
            {mode === 'signup' && <p id="pw-hint" className="mt-1 text-xs text-slate-500">At least 8 characters.</p>}</div>
          {error && <ErrorBox message={error} />}
          <Button type="submit" disabled={busy} className="w-full">{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</Button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-400">
          {mode === 'login' ? 'New here? ' : 'Have an account? '}
          <a className="font-medium text-amber-300 underline-offset-2 hover:underline" href={`#/${mode === 'login' ? 'signup' : 'login'}?next=${encodeURIComponent(next)}`}>
            {mode === 'login' ? 'Create an account' : 'Sign in'}
          </a>
        </p>
      </Card>
    </main>
  );
}

// ---------------------------------------------------------------- Match list

export function MatchesPage() {
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => { setError(null); api<{ matches: Match[] }>('/matches').then((r) => setMatches(r.matches)).catch((e) => setError(e.message)); };
  useEffect(load, []);
  return (
    <main id="main" className="mx-auto max-w-2xl space-y-3 px-4 py-6">
      <h1 className="text-xl font-bold">Matches</h1>
      {error ? <ErrorBox message={error} onRetry={load} /> : !matches ? <Skeleton className="h-20" /> : matches.map((m) => (
        <a key={m.id} href={`#/match/${m.id}`} className="block rounded-2xl border border-white/5 bg-pitch-800 p-4 hover:border-amber-400/40">
          <span className="flex items-center justify-between">
            <span className="font-semibold">{m.title}</span>
            {m.status !== 'completed' && <LiveDot />}
          </span>
          <span className="text-sm text-slate-400">T20 · {m.overs} overs · {m.result ?? 'In progress'}</span>
        </a>
      ))}
    </main>
  );
}

const LiveDot = () => (
  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-400">
    <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-red-500" />LIVE
  </span>
);

// ---------------------------------------------------------------- Match centre

const TABS = [
  { id: 'live', label: 'Live', icon: '📡' },
  { id: 'card', label: 'Scorecard', icon: '📋' },
  { id: 'predict', label: 'Predict', icon: '🎯' },
  { id: 'board', label: 'Board', icon: '🏆' },
  { id: 'chat', label: 'Chat', icon: '💬' },
  { id: 'ask', label: 'Ask', icon: '🤖' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const STATUS: Record<ConnStatus, { text: string; tone: string }> = {
  connecting: { text: 'Connecting…', tone: 'text-slate-400' },
  replaying: { text: 'Catching up…', tone: 'text-amber-300' },
  live: { text: 'Live', tone: 'text-emerald-400' },
  reconnecting: { text: 'Reconnecting…', tone: 'text-amber-300' },
  offline: { text: 'Offline', tone: 'text-red-400' },
};

export function MatchPage({ matchId, tab, onTab }: { matchId: string; tab: TabId; onTab: (t: TabId) => void }) {
  const { user } = useAuth();
  const m = useMatch(matchId);
  const board = useMemo(() => computeScoreboard(m.balls, m.match?.overs ?? 20), [m.balls, m.match?.overs]);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const signIn = () => go(`/login?next=${encodeURIComponent(`/match/${matchId}/${tab}`)}`);

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const t = TABS[(n + TABS.length) % TABS.length].id;
    onTab(t);
    tabRefs.current[t]?.focus();
  };

  const st = STATUS[m.status];
  return (
    <main id="main" className="mx-auto max-w-2xl pb-24 sm:pb-6">
      <div className="sticky top-0 z-10 border-b border-white/5 bg-pitch-900/95 px-4 pt-3 pb-3 backdrop-blur">
        <div className="mb-2 flex items-center justify-between text-xs">
          <h1 className="truncate font-semibold text-slate-300">{m.match?.title ?? 'Loading match…'}</h1>
          <span role="status" className={cx('flex shrink-0 items-center gap-1.5 font-medium', st.tone)}>
            <span aria-hidden className={cx('h-2 w-2 rounded-full bg-current', m.status === 'live' && 'animate-pulse')} />{st.text}
          </span>
        </div>
        {m.loadError && !m.match ? <ErrorBox message={m.loadError} onRetry={m.refresh} /> : <ScoreHeader match={m.match} board={board} balls={m.balls} result={m.matchResult} />}
      </div>

      {/* Tabs: a bottom bar on phones, a top row on larger screens. */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-pitch-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:px-4 sm:pt-3">
        <div role="tablist" aria-label="Match sections" onKeyDown={onKey} className="mx-auto grid max-w-2xl grid-cols-6 sm:flex sm:gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => { tabRefs.current[t.id] = el; }}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
              className={cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium sm:flex-row sm:gap-1.5 sm:rounded-full sm:px-3 sm:py-1.5 sm:text-sm',
                tab === t.id ? 'text-amber-300 sm:bg-amber-400 sm:text-pitch-950' : 'text-slate-400 hover:text-white')}
            >
              <span aria-hidden className="text-base sm:text-sm">{t.icon}</span>{t.label}
            </button>
          ))}
        </div>
      </nav>

      <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="px-4 pt-4">
        {tab === 'live' && <LiveTab balls={m.balls} summaries={m.summaries} cycle={m.cycle} loading={m.status !== 'live' && !m.balls.length} />}
        {tab === 'card' && <ScorecardTab board={board} />}
        {tab === 'predict' && <PredictTab matchId={matchId} user={user} open={m.open} lastOver={m.lastOver} onOpenChange={m.setOpen} onSignIn={signIn} />}
        {tab === 'board' && <LeaderboardTab rows={m.leaderboard} user={user} />}
        {tab === 'chat' && <ChatTab matchId={matchId} user={user} messages={m.chat} onSent={m.addChat} onSignIn={signIn} />}
        {tab === 'ask' && <AskTab matchId={matchId} />}
      </section>
      {m.status === 'connecting' && !m.balls.length && <div className="px-4 pt-4"><Spinner label="Connecting to the match…" /></div>}
    </main>
  );
}

export const isTab = (t: string | undefined): t is TabId => TABS.some((x) => x.id === t);
