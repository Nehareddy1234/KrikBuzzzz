import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { DEMO_TEAMS } from '@shared/teams';
import { api, type Profile } from './lib/api';
import { useAuth } from './lib/auth';
import { Button, Card, ErrorBox, Skeleton } from './components/ui';

type Details = Pick<Profile, 'name' | 'city' | 'favouriteTeam' | 'about'>;
const field = 'mt-1 w-full rounded-xl bg-pitch-700 px-3 py-3 text-base placeholder:text-slate-500';
const detailsOf = (p: Profile): Details => ({ name: p.name, city: p.city, favouriteTeam: p.favouriteTeam, about: p.about });

export function ProfilePage({ onSignOut }: { onSignOut: () => void }) {
  const { user, saveProfile } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [form, setForm] = useState<Details | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const userId = user?.id;

  const load = useCallback(() => {
    if (!userId) return;
    setError(null);
    api<{ user: Profile }>('/auth/me').then((r) => { setProfile(r.user); setForm(detailsOf(r.user)); }).catch((e) => setError(e.message));
  }, [userId]);
  useEffect(load, [load]);

  if (!user) {
    return (
      <main id="main" tabIndex={-1} className="mx-auto max-w-md px-4 py-10 outline-none">
        <Card>
          <h1 className="font-score text-3xl font-bold">Your profile</h1>
          <p className="mt-1 mb-5 text-sm text-slate-400">Sign in to see and edit your details.</p>
          <Button className="w-full" onClick={() => { location.hash = '/login?next=%2Fprofile'; }}>Sign in</Button>
        </Card>
      </main>
    );
  }

  const set = (k: keyof Details) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => f && { ...f, [k]: e.target.value }); };
  const changed = profile && form && JSON.stringify(detailsOf(profile)) !== JSON.stringify(form);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNote(null);
    try {
      const saved = await saveProfile(form!);
      setProfile(saved); setForm(detailsOf(saved)); setNote('Profile saved.');
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <main id="main" tabIndex={-1} className="mx-auto max-w-md space-y-4 px-4 py-6 outline-none">
      <div className="flex items-center gap-4">
        <span aria-hidden className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-amber-400 font-score text-3xl font-bold text-pitch-950">{user.name[0]?.toUpperCase()}</span>
        <div className="min-w-0">
          <h1 className="truncate font-score text-3xl leading-tight font-bold">{user.name}</h1>
          <p className="truncate text-sm text-slate-400">{user.email}</p>
          {profile && <p className="text-sm text-slate-400">{profile.role === 'admin' ? 'Admin' : 'Fan'} since {new Date(profile.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>}
        </div>
      </div>

      <Card>
        <h2 className="mb-4 font-score text-xl font-bold">Your details</h2>
        {!form ? (error ? <ErrorBox message={error} onRetry={load} /> : <div aria-busy="true" aria-label="Loading your details" className="space-y-4"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>) : (
          <form onSubmit={submit} className="space-y-4">
            <div><label htmlFor="p-name" className="text-sm font-medium">Name</label>
              <input id="p-name" required maxLength={60} autoComplete="nickname" aria-describedby="p-name-hint" value={form.name} onChange={set('name')} className={field} />
              <p id="p-name-hint" className="mt-1 text-xs text-slate-400">Everyone sees this in chat and on the leaderboard.</p></div>
            <div><label htmlFor="p-team" className="text-sm font-medium">Favourite team</label>
              <select id="p-team" value={form.favouriteTeam} onChange={set('favouriteTeam')} className={field}>
                <option value="">No favourite</option>
                {DEMO_TEAMS.map((t) => <option key={t.name}>{t.name}</option>)}
              </select></div>
            <div><label htmlFor="p-city" className="text-sm font-medium">City</label>
              <input id="p-city" maxLength={60} autoComplete="address-level2" value={form.city} onChange={set('city')} className={field} /></div>
            <div><label htmlFor="p-about" className="text-sm font-medium">About you</label>
              <textarea id="p-about" rows={3} maxLength={200} aria-describedby="p-about-hint" value={form.about} onChange={set('about')} className={field} />
              <p id="p-about-hint" className="mt-1 text-xs text-slate-400">{form.about.length} of 200. Only you can see your team, city and this.</p></div>
            {error && <ErrorBox message={error} />}
            <Button type="submit" disabled={busy || !changed} className="w-full">{busy ? 'Saving…' : 'Save changes'}</Button>
            <p role="status" className="min-h-5 text-center text-sm text-emerald-300">{note}</p>
          </form>
        )}
      </Card>
      <Button variant="subtle" className="w-full" onClick={onSignOut}>Sign out</Button>
    </main>
  );
}
