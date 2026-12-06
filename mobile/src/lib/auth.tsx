import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, loadSession, saveSession, setUnauthorizedHandler, getServer, type Meta, type User } from './api';

interface AuthState {
  loading: boolean;
  startupError: string | null;
  retry: () => void;
  user: User | null;
  meta: Meta | null;
  signIn: (server: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshMeta: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [user, setUser] = useState<User | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);

  const signOut = useCallback(async () => {
    await saveSession(getServer(), null);
    setUser(null);
    setMeta(null);
  }, []);

  const refreshMeta = useCallback(async () => {
    const m = await api<Meta>('/meta');
    setMeta(m);
    setUser(m.user);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { signOut(); });
    (async () => {
      setLoading(true);
      setStartupError(null);
      const { token } = await loadSession();
      if (token) {
        try { await refreshMeta(); } catch (e: any) {
          // Keep the session when offline or the server is waking up; drop it only if the server refused it.
          if (e?.status === 401) await signOut();
          else setStartupError(e?.message ?? 'Could not reach the server');
        }
      }
      setLoading(false);
    })();
    return () => setUnauthorizedHandler(null);
  }, [refreshMeta, signOut, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const signIn = useCallback(async (server: string, email: string, password: string) => {
    const r = await api<{ token: string; user: User }>('/auth/login', { body: { email, password }, base: server });
    await saveSession(server, r.token);
    setUser(r.user);
    await refreshMeta();
  }, [refreshMeta]);

  const value = useMemo(
    () => ({ loading, startupError, retry, user, meta, signIn, signOut, refreshMeta }),
    [loading, startupError, retry, user, meta, signIn, signOut, refreshMeta],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}

export const isFinance = (u: User | null) => !!u && (u.role === 'admin' || u.role === 'finance');
