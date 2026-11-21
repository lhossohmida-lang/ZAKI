import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { canSeeCost, hasPermission, type Permission, type SessionUser } from '../../shared/permissions';
import { api, errMsg } from '../lib/api';

type Phase = 'loading' | 'setup' | 'login' | 'ready' | 'error';

interface AuthApi {
  phase: Phase;
  user: SessionUser | null;
  error: string;
  isAdmin: boolean;
  can: (p: Permission) => boolean;
  canSeeCost: boolean;
  login: (username: string, password: string) => Promise<void>;
  setup: (input: { fullName: string; username: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const s = await api('auth:status');
      setUser(s.user);
      setPhase(s.needsSetup ? 'setup' : s.user ? 'ready' : 'login');
    } catch (e) {
      setError(errMsg(e));
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const h = () => void refresh();
    window.addEventListener('auth:expired', h);
    return () => window.removeEventListener('auth:expired', h);
  }, [refresh]);

  const enter = (u: SessionUser) => {
    window.location.hash = '#/'; // land on the new user's home, not the previous user's page
    setUser(u);
    setPhase('ready');
  };

  const value = useMemo<AuthApi>(
    () => ({
      phase,
      user,
      error,
      isAdmin: user?.role === 'admin',
      can: (p) => hasPermission(user, p),
      canSeeCost: canSeeCost(user),
      login: async (username, password) => enter(await api('auth:login', { username, password })),
      setup: async (input) => enter(await api('auth:setup', input)),
      logout: async () => {
        await api('auth:logout').catch(() => undefined);
        setUser(null);
        setPhase('login');
      },
      refresh,
    }),
    [phase, user, error, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('AuthProvider missing');
  return c;
}
