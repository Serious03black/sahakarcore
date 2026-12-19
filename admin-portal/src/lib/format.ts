/**
 * Display formatting. Money arrives from the API as decimal strings and is
 * formatted as a string (Indian digit grouping) — never converted to float.
 */
export function inr(v: string | number | null | undefined, withSymbol = true): string {
  if (v === null || v === undefined || v === '') return '—';
  let s = String(v).trim();
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  let [int, dec = ''] = s.split('.');
  dec = (dec + '00').slice(0, 2);
  int = int.replace(/^0+(?=\d)/, '');
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${neg ? '-' : ''}${withSymbol ? '₹' : ''}${grouped}.${dec}`;
}

/** Business dates are stored at UTC midnight: show the calendar date as-is. */
export function date(v: string | null | undefined): string {
  if (!v) return '—';
  const [y, m, d] = v.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function dateTime(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const pct = (v: string | number | null | undefined) => (v === null || v === undefined ? '—' : `${String(v)}%`);

export const humanize = (code: string | null | undefined) =>
  !code ? '—' : code.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export const todayIso = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const daysAgoIso = (n: number) => new Date(Date.now() + 5.5 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);

/** Validates a money string the same way the API does. */
export const MONEY_RE = /^\d{1,16}(\.\d{1,2})?$/;
export const isMoney = (s: string) => MONEY_RE.test(s.trim()) && /[1-9]/.test(s);
