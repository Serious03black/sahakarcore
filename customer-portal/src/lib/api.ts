/**
 * REST client for the SahakarCore backend.
 * - Access token lives in memory only (never localStorage).
 * - Refresh token is an httpOnly cookie; refresh/logout send the double-submit CSRF header.
 * - One refresh is shared by all concurrent 401s, then the original request is retried once.
 */
const BASE = '/api/v1';
const AUDIENCE = 'customer';

let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const onUnauthenticated = (fn: () => void) => { onSessionLost = fn; };

export interface Meta { page: number; pageSize: number; total: number; totalPages: number }
export interface FieldError { path: string; code: string; message: string }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public fields?: FieldError[], public requestId?: string) {
    super(message);
  }
}

const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('sc_csrf='))?.split('=')[1] ?? '';

export type Query = Record<string, string | number | boolean | undefined | null>;
const qs = (q?: Query) => {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

async function parse(res: Response) {
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok || body?.success === false) {
    const e = body?.error ?? {};
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? res.statusText, e.details, e.fields, body?.requestId);
  }
  return body as { success: true; data: any; meta?: Meta };
}

export async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() }, body: JSON.stringify({ audience: AUDIENCE }) });
        if (!res.ok) return false;
        const body = await res.json();
        setAccessToken(body.data.accessToken);
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => { refreshing = null; }, 0);
      }
    })();
  }
  return refreshing;
}

interface Opts { query?: Query; body?: unknown; form?: FormData; retry?: boolean }

async function raw(method: string, path: string, opts: Opts = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}${qs(opts.query)}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  if (res.status === 401 && opts.retry !== false && !path.startsWith('/auth/') ) {
    if (await refreshSession()) return raw(method, path, { ...opts, retry: false });
    setAccessToken(null);
    onSessionLost?.();
  }
  return res;
}

async function call<T = any>(method: string, path: string, opts?: Opts): Promise<{ data: T; meta?: Meta }> {
  const body = await parse(await raw(method, path, opts));
  return { data: body.data as T, meta: body.meta };
}

export const api = {
  get: <T = any>(path: string, query?: Query) => call<T>('GET', path, { query }).then((r) => r.data),
  page: <T = any>(path: string, query?: Query) => call<T[]>('GET', path, { query }),
  post: <T = any>(path: string, body?: unknown) => call<T>('POST', path, { body: body ?? {} }).then((r) => r.data),
  put: <T = any>(path: string, body?: unknown) => call<T>('PUT', path, { body: body ?? {} }).then((r) => r.data),
  patch: <T = any>(path: string, body?: unknown) => call<T>('PATCH', path, { body: body ?? {} }).then((r) => r.data),
  del: <T = any>(path: string) => call<T>('DELETE', path).then((r) => r.data),
  upload: <T = any>(path: string, form: FormData) => call<T>('POST', path, { form }).then((r) => r.data),
  /** Auth endpoints that use the refresh cookie need the CSRF header. */
  cookieAuth: async (path: '/auth/logout', body: unknown) => {
    await fetch(`${BASE}${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() }, body: JSON.stringify(body) });
  },
  /** Authenticated binary download (PDF statements, KYC documents). */
  download: async (path: string, filename: string, query?: Query) => {
    const res = await raw('GET', path, { query });
    if (!res.ok) await parse(res);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
};

export const AUTH_AUDIENCE = AUDIENCE;

/** Fresh idempotency key for each financial form submission attempt. */
export const newIdempotencyKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);
