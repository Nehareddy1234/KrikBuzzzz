import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, savedUser, SIGNED_OUT, tokenStore, type User } from './api';

interface AuthState {
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(savedUser);

  useEffect(() => {
    const signedOut = () => setUser(null);
    window.addEventListener(SIGNED_OUT, signedOut);
    // Ask the server too. api() signs out on a 401; any other failure keeps the fan signed in.
    if (tokenStore.get()) api('/auth/me').catch(() => {});
    return () => window.removeEventListener(SIGNED_OUT, signedOut);
  }, []);

  const finish = (r: { token: string; user: User }) => { tokenStore.set(r.token); setUser(r.user); };
  const login = useCallback(async (email: string, password: string) => finish(await api('/auth/login', { body: { email, password } })), []);
  const signup = useCallback(async (name: string, email: string, password: string) => finish(await api('/auth/signup', { body: { name, email, password } })), []);
  const logout = useCallback(() => { tokenStore.set(null); setUser(null); }, []);

  const value = useMemo(() => ({ user, login, signup, logout }), [user, login, signup, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
