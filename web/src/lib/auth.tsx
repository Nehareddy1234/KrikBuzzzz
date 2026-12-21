import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, tokenStore, type User } from './api';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  useEffect(() => {
    if (!tokenStore.get()) return;
    api<{ user: User }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => tokenStore.set(null)) // expired or invalid token
      .finally(() => setLoading(false));
  }, []);

  const finish = (r: { token: string; user: User }) => { tokenStore.set(r.token); setUser(r.user); };
  const login = useCallback(async (email: string, password: string) => finish(await api('/auth/login', { body: { email, password } })), []);
  const signup = useCallback(async (name: string, email: string, password: string) => finish(await api('/auth/signup', { body: { name, email, password } })), []);
  const logout = useCallback(() => { tokenStore.set(null); setUser(null); }, []);

  const value = useMemo(() => ({ user, loading, login, signup, logout }), [user, loading, login, signup, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
