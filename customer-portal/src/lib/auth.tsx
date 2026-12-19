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
  mustChangePassword: boolean;
  customer: { id: number; customerNo: string; fullName: string } | null;
}

type Status = 'loading' | 'anonymous' | 'ready';

export interface LoginChallenge {
  otpRequired: boolean;
  otpToken?: string;
  maskedMobile?: string | null;
  maskedEmail?: string | null;
}

interface AuthState {
  status: Status;
  me: Me | null;
  login: (username: string, password: string) => Promise<LoginChallenge>;
  verifyLoginOtp: (otpToken: string, code: string) => Promise<void>;
  resendLoginOtp: (otpToken: string) => Promise<{ maskedMobile?: string | null; maskedEmail?: string | null }>;
  logout: () => Promise<void>;
  reload: () => Promise<Me | null>;
  /** set when the backend requires a password change before anything else */
  mustChangePassword: boolean;
}

const Ctx = createContext<AuthState | null>(null);

/**
 * Customer session. The access token is kept in memory only; the refresh token is an
 * httpOnly cookie scoped to the customer audience. Which customer's data is returned is
 * decided by the server from the session — the client never sends a customer id.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const qc = useQueryClient();
  const { setLang } = useI18n();

  const reload = useCallback(async () => {
    try {
      const m = await api.get<Me>('/auth/me');
      if (m.userType !== 'CUSTOMER' || !m.customer) throw new Error('not a customer');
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

  const login = useCallback(async (username: string, password: string): Promise<LoginChallenge> => {
    const r = await api.post('/auth/customer/login', { username, password });
    if (r.otpRequired) {
      return { otpRequired: true, otpToken: r.otpToken, maskedMobile: r.maskedMobile, maskedEmail: r.maskedEmail };
    }
    setAccessToken(r.accessToken);
    const m = await reload();
    if (m) setLang(m.preferredLanguage);
    return { otpRequired: false };
  }, [reload, setLang]);

  const verifyLoginOtp = useCallback(async (otpToken: string, code: string) => {
    const r = await api.post('/auth/customer/login/verify-otp', { otpToken, code });
    setAccessToken(r.accessToken);
    const m = await reload();
    if (m) setLang(m.preferredLanguage);
  }, [reload, setLang]);

  const resendLoginOtp = useCallback(async (otpToken: string) => {
    return api.post<{ maskedMobile?: string | null; maskedEmail?: string | null }>('/auth/customer/login/resend-otp', { otpToken });
  }, []);

  const logout = useCallback(async () => {
    try { await api.cookieAuth('/auth/logout', { audience: AUTH_AUDIENCE }); } catch { /* ignore */ }
    setAccessToken(null);
    setMe(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  const value = useMemo<AuthState>(() => ({ status, me, login, verifyLoginOtp, resendLoginOtp, logout, reload, mustChangePassword: !!me?.mustChangePassword }), [status, me, login, verifyLoginOtp, resendLoginOtp, logout, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside provider');
  return v;
}
