import { createContext, forwardRef, useCallback, useContext, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-600/50',
  secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-50',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-600/50',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-emerald-600/50',
  ghost: 'text-slate-600 hover:bg-slate-100 disabled:opacity-50',
};

export function Button({ variant = 'primary', loading, className, children, size = 'md', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: 'sm' | 'md' }) {
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={cx('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed', size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm', variants[variant], className)}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

const inputCls = 'block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} {...p} className={cx(inputCls, className)} />);
Input.displayName = 'Input';
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...p }, ref) => (
  <select ref={ref} {...p} className={cx(inputCls, 'pr-8', className)}>{children}</select>
));
Select.displayName = 'Select';
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => <textarea ref={ref} rows={3} {...p} className={cx(inputCls, className)} />);
Textarea.displayName = 'Textarea';

export function Field({ label, error, hint, children, className, required }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}{required && <span className="text-red-500"> *</span>}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function Card({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={cx('p-4', bodyClass)}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const tone = (code: string) => {
  if (/^(ACTIVE|VERIFIED|APPROVED|POSTED|ACCOUNT_CREATED|SUCCESS|PAID|SANCTIONED|DISBURSED|OK|DONE|RESOLVED|CONVERTED|MATURED|COMPLETED|CEO_APPROVED|COLLECTED|REMITTED|VERIFIED)$/.test(code)) return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
  if (/^(REJECTED|FAILED|BLOCKED|FROZEN|OVERDUE|LOST|SUSPENDED|EXITED|LOCKED|MISMATCH|DEFAULTED|DISABLED|EXPIRED)$/.test(code)) return 'bg-red-50 text-red-700 ring-red-600/20';
  if (/(PENDING|SUBMITTED|UNDER_VERIFICATION|DUE|PARTIAL|INITIATED|OPEN|FOLLOW_UP|IN_PROGRESS|FORMING|SCHEDULED|RETURNED)/.test(code)) return 'bg-amber-50 text-amber-800 ring-amber-600/20';
  if (/^(REVERSED|CLOSED|CANCELLED|PREMATURE_CLOSED|FORECLOSED|REFUNDED|DORMANT|INACTIVE)$/.test(code)) return 'bg-slate-100 text-slate-600 ring-slate-500/20';
  return 'bg-brand-50 text-brand-700 ring-brand-600/20';
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const { ts } = useI18n();
  if (!status) return <span className="text-slate-400">—</span>;
  return <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tone(status))}>{ts(status)}</span>;
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin" /> {label ?? t('c.loading')}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { te, t } = useI18n();
  if (!error) return null;
  const fields = (error as any)?.fields as { path: string; message: string }[] | undefined;
  return (
    <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1">
        <div>{te(error)}</div>
        {fields?.length ? <ul className="mt-1 list-disc pl-4 text-xs">{fields.map((f) => <li key={f.path}>{f.path}: {f.message}</li>)}</ul> : null}
        {(error as any)?.requestId && <div className="mt-1 text-xs text-red-600/70">Ref: {(error as any).requestId}</div>}
      </div>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>{t('c.refresh')}</Button>}
    </div>
  );
}

export function Notice({ children, kind = 'info' }: { children: ReactNode; kind?: 'info' | 'warn' | 'success' }) {
  const s = kind === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900' : kind === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-brand-200 bg-brand-50 text-brand-900';
  const Icon = kind === 'success' ? CheckCircle2 : kind === 'warn' ? AlertTriangle : Info;
  return <div className={cx('flex items-start gap-2 rounded-md border p-3 text-sm', s)}><Icon className="mt-0.5 h-4 w-4 shrink-0" /><div className="flex-1">{children}</div></div>;
}

export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  return <div className="py-8 text-center text-sm text-slate-500">{children ?? t('c.noData')}</div>;
}

export function KV({ items, cols = 3 }: { items: [ReactNode, ReactNode][]; cols?: 2 | 3 | 4 }) {
  const c = cols === 2 ? 'sm:grid-cols-2' : cols === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2 lg:grid-cols-3';
  return (
    <dl className={cx('grid grid-cols-1 gap-x-6 gap-y-3', c)}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium text-slate-800">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Stat({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between text-xs font-medium text-slate-500">{label}{icon}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 print:static print:bg-white print:p-0" role="dialog" aria-modal="true">
      <div className={cx('mt-10 w-full rounded-lg bg-white shadow-xl print:mt-0 print:shadow-none', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b px-4 py-3 print:hidden">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((tb) => (
        <button key={tb.id} onClick={() => onChange(tb.id)} className={cx('-mb-px border-b-2 px-3 py-2 text-sm', value === tb.id ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>
          {tb.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ toasts
interface Toast { id: number; kind: 'success' | 'error' | 'info'; text: string }
const ToastCtx = createContext<{ push: (kind: Toast['kind'], text: string) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2 print:hidden">
        {items.map((i) => (
          <div key={i.id} className={cx('pointer-events-auto rounded-md px-4 py-3 text-sm text-white shadow-lg', i.kind === 'success' ? 'bg-emerald-600' : i.kind === 'error' ? 'bg-red-600' : 'bg-slate-800')}>{i.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const v = useContext(ToastCtx);
  const { te, t } = useI18n();
  if (!v) throw new Error('useToast outside provider');
  return {
    ok: (text?: string) => v.push('success', text ?? t('c.success')),
    err: (e: unknown) => v.push('error', te(e)),
    info: (text: string) => v.push('info', text),
  };
}
