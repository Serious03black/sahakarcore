import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, AUTH_AUDIENCE, onUnauthenticated, refreshSession, setAccessToken } from './api';
import { useI18n } from './i18n';

export interface Me {
  id: number;
  username: string;
  userType: 'EMPLOYEE' | 'CUSTOMER';
  email: string | null;
  mobile: string | null;
  preferredLanguage: 'en' | 'mr';
  mfaEnabled: boolean;
  mfaRequired: boolean;
  mustChangePassword: boolean;
  roles: string[];
  permissions: string[];
  employee: { id: number; code: string; fullName: string; designation: string | null; branch: string } | null;
}

type Status = 'loading' | 'anonymous' | 'mfa' | 'ready';

interface AuthState {
  status: Status;
  me: Me | null;
  login: (username: string, password: string) => Promise<'mfa' | 'ok'>;
  verifyMfa: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<Me | null>;
  can: (...perms: string[]) => boolean;
  canAny: (...perms: string[]) => boolean;
  hasRole: (...roles: string[]) => boolean;
  /** set when the backend requires MFA enrolment or a password change before anything else */
  gate: 'mfa-setup' | 'change-password' | null;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const qc = useQueryClient();
  const { setLang } = useI18n();

  const reload = useCallback(async () => {
    try {
      const m = await api.get<Me>('/auth/me');
      if (m.userType !== 'EMPLOYEE') throw new Error('not staff');
      setMe(m);
      setStatus('ready');
      return m;
    } catch {
      setMe(null);
      setStatus('anonymous');
      return null;
    }
  }, []);

  useEffect(() => {
    onUnauthenticated(() => {
      setMe(null);
      setStatus('anonymous');
      qc.clear();
    });
    (async () => {
      if (await refreshSession()) {
        const m = await reload();
        if (m) setLang(m.preferredLanguage);
      } else setStatus('anonymous');
    })();
  }, [qc, reload, setLang]);

  const login = useCallback(async (username: string, password: string) => {
    const r = await api.post('/auth/employee/login', { username, password });
    if (r.mfaRequired) {
      setMfaToken(r.mfaToken);
      setStatus('mfa');
      return 'mfa' as const;
    }
    setAccessToken(r.accessToken);
    const m = await reload();
    if (m) setLang(m.preferredLanguage);
    return 'ok' as const;
  }, [reload, setLang]);

  const verifyMfa = useCallback(async (code: string) => {
    const r = await api.post('/auth/mfa/verify', { mfaToken, code });
    setMfaToken(null);
    setAccessToken(r.accessToken);
    const m = await reload();
    if (m) setLang(m.preferredLanguage);
  }, [mfaToken, reload, setLang]);

  const logout = useCallback(async () => {
    try { await api.cookieAuth('/auth/logout', { audience: AUTH_AUDIENCE }); } catch { /* ignore */ }
    setAccessToken(null);
    setMe(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  const value = useMemo<AuthState>(() => {
    const perms = new Set(me?.permissions ?? []);
    return {
      status,
      me,
      login,
      verifyMfa,
      logout,
      reload,
      can: (...p) => p.every((x) => perms.has(x)),
      canAny: (...p) => p.some((x) => perms.has(x)),
      hasRole: (...r) => !!me && r.some((x) => me.roles.includes(x)),
      gate: !me ? null : me.mustChangePassword ? 'change-password' : me.mfaRequired && !me.mfaEnabled ? 'mfa-setup' : null,
    };
  }, [status, me, login, verifyMfa, logout, reload]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside provider');
  return v;
}
