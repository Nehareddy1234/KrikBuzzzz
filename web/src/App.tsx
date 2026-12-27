import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './lib/auth';
import { AuthPage, MatchPage, MatchesPage, go, isTab } from './pages';
import { ProfilePage } from './ProfilePage';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Button } from './components/ui';
import { Icon } from './components/Icon';

/** Tiny hash router: #/  #/match/:id/:tab  #/login?next=  #/signup?next=  #/profile */
function useHashRoute() {
  const read = () => location.hash.replace(/^#/, '') || '/match/demo';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const [path, query = ''] = route.split('?');
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(query) };
}

function Shell() {
  const { user, logout } = useAuth();
  const { parts, params } = useHashRoute();
  const [leaving, setLeaving] = useState(false);
  const here = `/${parts.join('/')}`;

  let page;
  if (parts[0] === 'login' || parts[0] === 'signup') page = <AuthPage mode={parts[0]} next={params.get('next') || '/match/demo'} />;
  else if (parts[0] === 'match' && parts[1]) {
    const tab = isTab(parts[2]) ? parts[2] : 'live';
    page = <MatchPage key={parts[1]} matchId={parts[1]} tab={tab} onTab={(t) => go(`/match/${parts[1]}/${t}`)} />;
  } else if (parts[0] === 'profile') page = <ProfilePage key={user?.id} onSignOut={() => setLeaving(true)} />;
  else page = <MatchesPage />;

  return (
    <>
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only-focusable fixed top-2 left-2 z-50 rounded bg-amber-400 px-3 py-2 text-pitch-950">Skip to content</a>
      <header className="bg-pitch-950">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-1.5">
          <a href="#/" className="flex items-center gap-2 min-h-11 font-score text-2xl font-bold">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-red-600 text-white"><Icon name="ball" className="h-5 w-5" /></span>
            Krikbuzz Live
          </a>
          {user ? (
            <div className="flex items-center text-sm">
              <a href="#/profile" aria-label={`Your profile, ${user.name}`} className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl px-2 font-semibold text-slate-300 transition hover:bg-pitch-700 hover:text-white">
                <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-amber-400 font-score text-lg font-bold text-pitch-950">{user.name[0]?.toUpperCase()}</span>
                <span className="hidden max-w-40 truncate sm:inline">{user.name}{user.role === 'admin' && ' (admin)'}</span>
              </a>
              <Button variant="ghost" onClick={() => setLeaving(true)}>Sign out</Button>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => go(`/login?next=${encodeURIComponent(here)}`)}>Sign in</Button>
          )}
        </div>
      </header>
      {page}
      <ConfirmDialog open={leaving && user !== null} title="Sign out?" text="You'll need to sign in again to predict overs and chat." confirm="Sign out"
        onConfirm={() => { setLeaving(false); logout(); }} onClose={() => setLeaving(false)} />
    </>
  );
}

export default function App() {
  return <AuthProvider><Shell /></AuthProvider>;
}
