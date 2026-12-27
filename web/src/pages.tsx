import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { computeScoreboard, type Scoreboard } from '@shared/scoreboard';
import { api, ApiError, type Match } from './lib/api';
import { useAuth } from './lib/auth';
import { chaseText } from './lib/text';
import { useMatch, type ConnStatus } from './lib/useMatch';
import { Button, Card, ErrorBox, Skeleton, cx } from './components/ui';
import { Icon } from './components/Icon';
import { GuestInvite } from './components/GuestInvite';
import { PredictPrompt } from './components/PredictPrompt';
import { PointsMoment } from './components/PointsMoment';
import { MatchResult } from './components/MatchResult';
import { RunChart } from './components/RunChart';
import { useMyPredictions } from './lib/usePredictions';
import { canSpeak, useVoice } from './lib/useVoice';
import { Moment } from './components/Moment';
import { Crest, ScoreBar, ScoreHeader, scoreView } from './components/ScoreHeader';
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

  const field = 'mt-1 w-full rounded-xl bg-pitch-700 px-3 py-3 text-base placeholder:text-slate-500';
  return (
    <main id="main" tabIndex={-1} className="mx-auto max-w-sm px-4 py-10">
      <Card>
        <h1 ref={heading} tabIndex={-1} className="mb-1 font-score text-3xl font-bold">{mode === 'login' ? 'Welcome back' : 'Join Krikbuzz'}</h1>
        <p className="mb-5 text-sm text-slate-400">{mode === 'login' ? 'Sign in to earn points and chat.' : 'Free account. Your picks count on the leaderboard, and you can chat.'}</p>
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
    <main id="main" tabIndex={-1} className="mx-auto max-w-2xl space-y-4 px-4 py-6 outline-none">
      <h1 className="font-score text-3xl font-bold">Matches</h1>
      {error ? <ErrorBox message={error} onRetry={load} /> : !matches ? <Skeleton className="h-36 rounded-2xl" /> : matches.map((m) => (
        <MatchCard key={m.id} match={m} />
      ))}
    </main>
  );
}

const CARD_REFRESH_MS = 5000;

/** One match with its live score. The list has no socket, so it re-reads the score while the page is visible. */
function MatchCard({ match }: { match: Match }) {
  const [live, setLive] = useState<{ match: Match; scoreboard: Scoreboard } | null>(null);
  useEffect(() => {
    let gone = false;
    const load = () => {
      if (document.hidden) return;
      api<{ match: Match; scoreboard: Scoreboard }>(`/matches/${match.id}/scoreboard`)
        .then((r) => { if (!gone) setLive(r); }).catch(() => {}); // keep the last score; the next try may work
    };
    load();
    const timer = setInterval(load, CARD_REFRESH_MS);
    document.addEventListener('visibilitychange', load);
    return () => { gone = true; clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [match.id]);

  const m = live?.match ?? match;
  const board = live?.scoreboard;
  const state = m.result ?? (board && chaseText(board, m.overs)) ?? (board?.current ? `Run rate ${board.current.runRate.toFixed(2)}` : 'Starting soon');
  return (
    <a href={`#/match/${m.id}`} className="outfield block rounded-2xl p-4 transition hover:brightness-110">
      <span className="mb-3 flex items-center justify-between text-sm text-slate-300">
        <span>{m.overs} overs a side</span>{m.status !== 'completed' && <LiveDot />}
      </span>
      {[m.teamA, m.teamB].map((t) => {
        const inn = board?.innings.find((i) => i.battingTeam === t);
        const batting = board?.current?.battingTeam === t;
        return (
          <span key={t} className="mt-2 flex items-center gap-3">
            <Crest match={m} team={t} />
            <span className={cx('min-w-0 flex-1 text-lg leading-tight', batting ? 'font-semibold' : 'text-slate-300')}>{t}</span>
            {!board ? <Skeleton className="h-7 w-20" /> : inn ? (
              <span className="flex items-baseline gap-2 font-score tabular-nums">
                <span className={cx('text-3xl leading-none', batting ? 'font-bold' : 'font-semibold text-slate-300')}>{inn.runs}/{inn.wickets}</span>
                <span className="w-9 text-right text-slate-400">{inn.overs}</span>
              </span>
            ) : <span className="text-sm text-slate-400">Yet to bat</span>}
          </span>
        );
      })}
      <span className="mt-4 flex items-center justify-between gap-3 border-t border-white/10 pt-3 text-sm font-semibold">
        <span className="text-amber-200 tabular-nums">{board ? state : ''}</span>
        <span className="shrink-0 text-amber-300">Follow the match</span>
      </span>
    </a>
  );
}

const LiveDot = () => (
  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-300">
    <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-red-500" />Live
  </span>
);

// ---------------------------------------------------------------- Match centre

const TABS = [
  { id: 'live', label: 'Live', icon: 'live' },
  { id: 'card', label: 'Scorecard', icon: 'card' },
  { id: 'predict', label: 'Predict', icon: 'predict' },
  { id: 'board', label: 'Leaders', icon: 'board' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'ask', label: 'Ask', icon: 'ask' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const STATUS: Record<ConnStatus, { text: string; tone: string }> = {
  connecting: { text: 'Connecting…', tone: 'text-slate-400' },
  replaying: { text: 'Catching up…', tone: 'text-amber-300' },
  live: { text: 'Live', tone: 'text-red-300' },
  reconnecting: { text: 'Reconnecting…', tone: 'text-amber-300' },
  offline: { text: 'Offline', tone: 'text-slate-300' },
};

export function MatchPage({ matchId, tab, onTab }: { matchId: string; tab: TabId; onTab: (t: TabId) => void }) {
  const { user } = useAuth();
  const m = useMatch(matchId);
  const predictions = useMyPredictions(matchId, user, m);
  const board = useMemo(() => computeScoreboard(m.balls, m.match?.overs ?? 20), [m.balls, m.match?.overs]);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const back = encodeURIComponent(`/match/${matchId}/${tab}`);
  const signIn = () => go(`/login?next=${back}`);
  const join = () => go(`/signup?next=${back}`);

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

  // The slim score bar appears on phones once the full score has scrolled away, and always on other tabs.
  const cardRef = useRef<HTMLElement>(null);
  const [cardGone, setCardGone] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setCardGone(!e.isIntersecting), { rootMargin: '-56px 0px 0px' });
    if (cardRef.current) io.observe(cardRef.current);
    return () => io.disconnect();
  }, []);

  const last = m.balls.at(-1);
  // Quiet on the Ask tab, where the microphone would hear it.
  const voice = useVoice({ ball: last, live: m.status === 'live', result: m.ended?.result ?? null, muted: tab === 'ask' });
  const view = scoreView(m.match, board, m.balls, m.matchResult);
  // Balls left before the open over starts, when it directly follows the current one.
  const ballsToLock = last && m.open && m.open.innings === last.innings && m.open.over === last.over + 1 ? 6 - last.ball_in_over : null;
  const showResult = m.ended !== null && (tab === 'live' || tab === 'predict');
  const st = STATUS[m.status];
  const status = (
    <span className={cx('flex shrink-0 items-center gap-1.5 text-xs font-semibold', st.tone)}>
      <span aria-hidden className={cx('h-2 w-2 rounded-full bg-current', m.status === 'live' && 'animate-pulse')} />{st.text}
    </span>
  );
  return (
    <main id="main" tabIndex={-1} className="mx-auto max-w-6xl pb-24 outline-none sm:pb-10">
      <h1 className="sr-only">{m.match?.title ?? 'Loading match…'}</h1>
      <p role="status" className="sr-only">{st.text}</p>
      <p className="sr-only" aria-live="polite" aria-atomic="true">{view?.spoken}</p>
      <Moment ball={last} live={m.status === 'live'} />
      <PointsMoment lastOver={m.lastOver} mine={predictions.mine} />

      <div className={cx('fixed inset-x-0 top-0 z-20 bg-pitch-900 shadow-lg shadow-black/30 lg:hidden', !(cardGone && tab === 'live') && 'hidden')}>
        <ScoreBar match={m.match} board={board} balls={m.balls} result={m.matchResult} status={status} />
      </div>
      {tab !== 'live' && (
        <div className="sticky top-0 z-20 bg-pitch-900 lg:hidden">
          <ScoreBar match={m.match} board={board} balls={m.balls} result={m.matchResult} status={status} />
        </div>
      )}

      {(m.status === 'offline' || m.status === 'reconnecting') && m.balls.length > 0 && (
        <p className="mx-4 mt-3 rounded-xl bg-pitch-700 px-4 py-2.5 text-sm">
          {m.status === 'offline' ? "You're offline. This is the last score we have." : 'Connection lost. Reconnecting; you won\'t miss a ball.'}
        </p>
      )}
      {m.loadError && !m.match && <div className="px-4 pt-3"><ErrorBox message={m.loadError} onRetry={m.refresh} /></div>}

      <div className="lg:grid lg:grid-cols-[23rem_minmax(0,1fr)] lg:items-start lg:gap-6 lg:px-4 lg:pt-3">
        <aside ref={cardRef} aria-label="Score" className={cx('mx-4 mt-2 overflow-hidden rounded-2xl bg-pitch-800 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:mx-0 lg:mt-0 lg:block', tab !== 'live' && 'hidden')}>
          <div className="flex min-h-11 items-center gap-3 px-4 text-xs text-slate-300">
            <span className="mr-auto">{m.match ? `${m.match.overs} overs a side` : 'Loading match…'}</span>
            {canSpeak && (
              <button onClick={voice.toggle} aria-pressed={voice.on} aria-label="Voice commentary"
                className={cx('flex min-h-11 items-center gap-1.5 px-2 font-semibold transition', voice.on ? 'text-amber-300' : 'text-slate-300 hover:text-slate-100')}>
                <Icon name={voice.on ? 'sound' : 'mute'} />{voice.on ? 'Voice on' : 'Voice off'}
              </button>
            )}
            {status}
          </div>
          <ScoreHeader match={m.match} board={board} balls={m.balls} result={m.matchResult} hideResult={showResult} />
          <div className="hidden border-t border-white/10 lg:block"><RunChart match={m.match} balls={m.balls} /></div>
        </aside>

        <div className="min-w-0">
          {/* Tabs: a bottom bar on phones, a top row on larger screens. */}
          <nav aria-label="Match" className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-pitch-900 pb-[env(safe-area-inset-bottom)] sm:static sm:border-0 sm:bg-transparent sm:px-4 sm:pt-4 lg:px-0 lg:pt-0">
            <div role="tablist" aria-label="Match sections" onKeyDown={onKey} className="grid grid-cols-6 sm:flex sm:gap-1 sm:rounded-2xl sm:bg-pitch-900 sm:p-1">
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
                  className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition sm:min-h-11 sm:flex-1 sm:flex-row sm:gap-1.5 sm:rounded-xl sm:text-sm',
                    tab === t.id ? 'text-amber-300 sm:bg-pitch-700' : 'text-slate-400 hover:text-slate-100')}
                >
                  <Icon name={t.icon} className="h-5 w-5 sm:hidden md:block" />{t.label}
                </button>
              ))}
            </div>
          </nav>

          <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="px-4 pt-4 lg:px-0">
            {showResult && <MatchResult match={m.match} ended={m.ended!} summaries={m.summaries} user={user} mine={predictions.mine} onClose={m.clearEnded} />}
            {tab === 'live' && <LiveTab balls={m.balls} summaries={m.summaries} cycle={m.cycle} loading={m.status !== 'live' && !m.balls.length}
              prompt={m.status === 'live' && <><PredictPrompt mine={predictions.mine} open={m.open} ballsToLock={ballsToLock} onOpen={() => { onTab('predict'); window.scrollTo(0, 0); }} />{!user && <GuestInvite mine={predictions.mine} open={m.open} onJoin={join} />}</>} />}
            {tab === 'card' && <ScorecardTab match={m.match} board={board} balls={m.balls} />}
            {tab === 'predict' && <PredictTab matchId={matchId} user={user} predictions={predictions} open={m.open} ballsToLock={ballsToLock} lastOver={m.lastOver} onOpenChange={m.setOpen} onJoin={join} />}
            {tab === 'board' && <LeaderboardTab matchId={matchId} rows={m.leaderboard} user={user} />}
            {tab === 'chat' && <ChatTab matchId={matchId} user={user} messages={m.chat} onSent={m.addChat} onSignIn={signIn} />}
            {tab === 'ask' && <AskTab matchId={matchId} />}
          </section>
        </div>
      </div>
    </main>
  );
}

export const isTab = (t: string | undefined): t is TabId => TABS.some((x) => x.id === t);
