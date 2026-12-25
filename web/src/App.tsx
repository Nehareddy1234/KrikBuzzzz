import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './lib/auth';
import { AuthPage, MatchPage, MatchesPage, go, isTab } from './pages';
import { Button } from './components/ui';
import { Icon } from './components/Icon';

/** Tiny hash router: #/  #/match/:id/:tab  #/login?next=  #/signup?next= */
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
  const { user, loading, logout } = useAuth();
  const { parts, params } = useHashRoute();
  const here = `/${parts.join('/')}`;

  let page;
  if (parts[0] === 'login' || parts[0] === 'signup') page = <AuthPage mode={parts[0]} next={params.get('next') || '/match/demo'} />;
  else if (parts[0] === 'match' && parts[1]) {
    const tab = isTab(parts[2]) ? parts[2] : 'live';
    page = <MatchPage key={parts[1]} matchId={parts[1]} tab={tab} onTab={(t) => go(`/match/${parts[1]}/${t}`)} />;
  } else page = <MatchesPage />;

  return (
    <>
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only-focusable fixed top-2 left-2 z-50 rounded bg-amber-400 px-3 py-2 text-pitch-950">Skip to content</a>
      <header className="bg-pitch-950">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-1.5">
          <a href="#/" className="flex items-center gap-2 min-h-11 font-score text-2xl font-bold">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-red-600 text-white"><Icon name="ball" className="h-5 w-5" /></span>
            Krikbuzz Live
          </a>
          {loading ? null : user ? (
            <div className="flex items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline">Hi, {user.name}{user.role === 'admin' && ' (admin)'}</span>
              <Button variant="ghost" onClick={logout}>Sign out</Button>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => go(`/login?next=${encodeURIComponent(here)}`)}>Sign in</Button>
          )}
        </div>
      </header>
      {page}
    </>
  );
}

export default function App() {
  return <AuthProvider><Shell /></AuthProvider>;
}
