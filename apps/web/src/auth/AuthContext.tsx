import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getToken, isApiError, onUnauthorized, setToken } from '../api/client.ts';
import * as api from '../api/endpoints.ts';
import type { Manager, RegisterInput } from '../api/types.ts';
import { setLanguage } from '../i18n/index.ts';

export interface AuthContextValue {
  user: Manager | null;
  /** `loading` until the stored token (if any) has been checked against GET /api/me. */
  status: 'loading' | 'ready';
  login: (username: string, password: string) => Promise<Manager>;
  register: (input: RegisterInput) => Promise<Manager>;
  logout: () => void;
  /** Re-fetches GET /api/me (e.g. after a purchase changed the budget). */
  refresh: () => Promise<void>;
  setUser: (user: Manager) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function applyLocale(manager: Manager): void {
  if (manager.locale === 'en' || manager.locale === 'es') setLanguage(manager.locale);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<Manager | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready'>(() => (getToken() ? 'loading' : 'ready'));

  const logout = useCallback(() => {
    setToken(null);
    // Best effort: the local session ends even if the server can't be reached.
    api.logout().catch(() => {});
    setUserState(null);
  }, []);

  // A 401 on any authenticated request means the token is gone or invalid.
  useEffect(() => onUnauthorized(() => setUserState(null)), []);

  useEffect(() => {
    if (!getToken()) return;
    const ctrl = new AbortController();
    api
      .getMe(ctrl.signal)
      .then((me) => setUserState(me))
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        if (isApiError(err) && err.status === 401) setToken(null);
        setUserState(null);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setStatus('ready');
      });
    return () => ctrl.abort();
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await api.login(username, password);
    setToken(res.token);
    setUserState(res.manager);
    applyLocale(res.manager);
    return res.manager;
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    const res = await api.register(input);
    setToken(res.token);
    setUserState(res.manager);
    return res.manager;
  }, []);

  const refresh = useCallback(async () => {
    if (!getToken()) return;
    try {
      setUserState(await api.getMe());
    } catch {
      // 401 is handled by the client; other errors keep the current state.
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, login, register, logout, refresh, setUser: setUserState }),
    [user, status, login, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
