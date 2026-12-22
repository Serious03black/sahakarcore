import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, CornerUpLeft, Printer, Search, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { date, dateTime, inr, isMoney } from '@/lib/format';
import { useDebounced, useGet } from '@/lib/hooks';
import { Button, ErrorBox, Field, Input, Modal, Select, StatusBadge, Textarea, cx } from './ui';

/** Money text input: keeps the value as a string (never a float). */
export function MoneyInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-2 text-sm text-slate-400">₹</span>
      <Input inputMode="decimal" autoComplete="off" autoFocus={autoFocus} value={value} placeholder={placeholder ?? '0.00'} className="pl-7 tabular-nums" onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} />
    </div>
  );
}

export function MoneyField({ label, value, onChange, hint, required = true, autoFocus }: { label: string; value: string; onChange: (v: string) => void; hint?: string; required?: boolean; autoFocus?: boolean }) {
  const { t } = useI18n();
  const bad = value !== '' && !isMoney(value);
  return (
    <Field label={label} required={required} error={bad ? t('c.invalidAmount') : undefined} hint={hint ?? (value && !bad ? inr(value) : undefined)}>
      <MoneyInput value={value} onChange={onChange} autoFocus={autoFocus} />
    </Field>
  );
}

export interface AccountView {
  id: number; account_no: string; status: string; customer_id: number;
  account_type: { code: string; category: string; name_en: string; name_mr: string; allow_cash_deposit: boolean; allow_cash_withdrawal: boolean };
  customer: { id: number; customer_no: string; full_name: string; mobile?: string };
  ledgerBalance: string; holdAmount: string; availableBalance: string;
}

/** Look up an account by account number, Customer ID (CSID / customer_no), or customer name. */
export function AccountLookup({ onFound, account, label, placeholder }: { onFound: (a: AccountView | null) => void; account: AccountView | null; label?: string; placeholder?: string }) {
  const { t, tn } = useI18n();
  const [no, setNo] = useState(account?.account_no ?? '');
  const [matches, setMatches] = useState<AccountView[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    if (!account) setMatches([]);
    else setNo(account.account_no);
  }, [account]);
  const go = async () => {
    const q = no.trim();
    if (!q) return;
    setBusy(true);
    setErr(null);
    setMatches([]);
    try {
      const list = await api.get<AccountView[]>('/accounts', { search: q, pageSize: 10 });
      const rows = Array.isArray(list) ? list : [];
      if (rows.length === 1) {
        onFound(rows[0]);
      } else if (rows.length > 1) {
        onFound(null);
        setMatches(rows);
      } else {
        onFound(null);
        setErr({ error: { code: 'ACCOUNT_NOT_FOUND' } });
      }
    } catch (e) {
      setErr(e);
      onFound(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Field label={label ?? t('c.accountNo')} required>
        <div className="flex gap-2">
          <Input
            value={no}
            onChange={(e) => setNo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), go())}
            placeholder={placeholder ?? 'e.g. C0000006 or 0011000000001'}
          />
          <Button type="button" variant="secondary" onClick={go} loading={busy}><Search className="h-4 w-4" />{t('c.lookup')}</Button>
        </div>
      </Field>
      {err ? <ErrorBox error={err} /> : null}
      {matches.length > 1 && (
        <div className="divide-y divide-slate-200 overflow-hidden rounded-md border border-slate-200 bg-white">
          {matches.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => { onFound(m); setMatches([]); }}
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-brand-50"
            >
              <div>
                <div className="font-medium">{m.customer.full_name} <span className="text-xs text-slate-500">({m.customer.customer_no})</span></div>
                <div className="font-mono text-xs text-slate-600">{m.account_no} · {tn(m.account_type)}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold tabular-nums text-emerald-700">{inr(m.availableBalance)}</span>
                <StatusBadge status={m.status} />
              </div>
            </button>
          ))}
        </div>
      )}
      {account && (
        <div className="rounded-md border border-brand-200 bg-brand-50/60 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold">{account.customer.full_name}</div>
              <div className="text-xs text-slate-600">{account.customer.customer_no} · {tn(account.account_type)} · {account.account_no}</div>
            </div>
            <StatusBadge status={account.status} />
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
            <div><div className="text-slate-500">{t('c.ledgerBalance')}</div><div className="font-semibold tabular-nums">{inr(account.ledgerBalance)}</div></div>
            <div><div className="text-slate-500">{t('c.hold')}</div><div className="font-semibold tabular-nums">{inr(account.holdAmount)}</div></div>
            <div><div className="text-slate-500">{t('c.available')}</div><div className="font-semibold tabular-nums text-emerald-700">{inr(account.availableBalance)}</div></div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface CustomerLite { id: number; customer_no: string; full_name: string; mobile: string; kyc_status: string; status: string }

/** Search-as-you-type customer picker. */
export function CustomerPicker({ value, onChange }: { value: CustomerLite | null; onChange: (c: CustomerLite | null) => void }) {
  const { t, ts } = useI18n();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [open, setOpen] = useState(false);
  const res = useGet<CustomerLite[]>(dq.length >= 2 ? '/customers' : null, { search: dq, pageSize: 8 });
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-sm">
        <div><span className="font-medium">{value.full_name}</span> <span className="text-slate-500">· {value.customer_no} · {value.mobile} · KYC {ts(value.kyc_status)}</span></div>
        <Button size="sm" variant="ghost" type="button" onClick={() => onChange(null)}>{t('c.edit')}</Button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} placeholder={t('cust.searchHint')} />
      {open && dq.length >= 2 && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {res.isLoading && <div className="p-3 text-sm text-slate-500">{t('c.loading')}</div>}
          {res.data?.length === 0 && <div className="p-3 text-sm text-slate-500">{t('c.noData')}</div>}
          {res.data?.map((c) => (
            <button key={c.id} type="button" onClick={() => { onChange(c); setOpen(false); setQ(''); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-brand-50">
              <div className="font-medium">{c.full_name}</div>
              <div className="text-xs text-slate-500">{c.customer_no} · {c.mobile} · KYC {ts(c.kyc_status)}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A customer's accounts (optionally of one category) as a select. */
export function CustomerAccountSelect({ customerId, category, value, onChange, label, required }: { customerId: number | null | undefined; category?: string; value: string; onChange: (v: string) => void; label: string; required?: boolean }) {
  const { t, tn } = useI18n();
  const res = useGet<any[]>(customerId ? '/accounts' : null, { search: undefined, customerId: customerId ?? undefined, pageSize: 100, status: 'ACTIVE' } as any);
  const rows = (res.data ?? []).filter((a: any) => a.customer_id === customerId && (!category || a.account_type?.category === category));
  return (
    <Field label={label} required={required}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('c.select')}</option>
        {rows.map((a: any) => <option key={a.id} value={a.id}>{a.account_no} · {tn(a.account_type)} · {inr(a.availableBalance)}</option>)}
      </Select>
    </Field>
  );
}

/** Maker / checker trail for an approval request. */
export function ApprovalTimeline({ approval }: { approval: any }) {
  const { t, ts } = useI18n();
  if (!approval) return null;
  const steps: any[] = approval.workflow?.steps ?? [];
  const actions: any[] = approval.actions ?? [];
  const icon = (a: string) => a === 'APPROVE' ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : a === 'REJECT' ? <XCircle className="h-4 w-4 text-red-600" /> : a === 'RETURN' ? <CornerUpLeft className="h-4 w-4 text-amber-600" /> : <Circle className="h-4 w-4 text-brand-600" />;
  return (
    <div className="space-y-4">
      {steps.length > 0 && (
        <ol className="flex flex-wrap items-center gap-2 text-xs">
          {steps.map((s, i) => {
            const done = approval.status === 'APPROVED' || s.step_order < approval.current_step_order;
            const cur = approval.status === 'PENDING' && s.step_order === approval.current_step_order;
            return (
              <li key={s.id ?? i} className="flex items-center gap-2">
                <span className={cx('rounded-full px-2.5 py-1 ring-1', done ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : cur ? 'bg-amber-50 text-amber-800 ring-amber-300' : 'bg-slate-50 text-slate-500 ring-slate-200')}>
                  {s.step_order}. {s.name} <span className="opacity-70">({t(`role.${s.role_code}`)})</span>
                </span>
                {i < steps.length - 1 && <span className="text-slate-300">→</span>}
              </li>
            );
          })}
        </ol>
      )}
      <ul className="space-y-3">
        {actions.map((a) => (
          <li key={a.id} className="flex gap-3">
            <div className="mt-0.5">{icon(a.action)}</div>
            <div className="text-sm">
              <div>
                <span className="font-medium">{t(`act.${a.action}`)}</span> · {a.actor?.employee?.full_name ?? a.actor?.customer?.full_name ?? a.actor?.username ?? '—'}
                {a.role_code && a.role_code !== 'MAKER' && <span className="text-slate-500"> ({t(`role.${a.role_code}`)})</span>}
              </div>
              <div className="text-xs text-slate-500">{dateTime(a.created_at)}{a.new_status && <> · {ts(a.previous_status)} → {ts(a.new_status)}</>}</div>
              {a.comments && <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-700">“{a.comments}”</div>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Status history list for applications. */
export function StatusHistory({ rows }: { rows: any[] }) {
  const { ts } = useI18n();
  if (!rows?.length) return null;
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((h) => (
        <li key={h.id} className="flex flex-wrap gap-2">
          <span className="w-36 shrink-0 text-xs text-slate-500">{dateTime(h.created_at)}</span>
          <span>{h.from_status ? `${ts(h.from_status)} → ` : ''}<b>{ts(h.to_status)}</b></span>
          {h.comments && <span className="text-slate-500">— {h.comments}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Printable cash / transaction receipt from GET /transactions/:id/receipt. */
export function ReceiptModal({ txnId, onClose }: { txnId: number | null; onClose: () => void }) {
  const { t, lang, ts } = useI18n();
  const r = useGet<any>(txnId ? `/transactions/${txnId}/receipt` : null);
  return (
    <Modal open={!!txnId} onClose={onClose} title={t('c.receipt')}>
      {r.error ? <ErrorBox error={r.error} /> : !r.data ? <div className="py-6 text-center text-sm text-slate-500">{t('c.loading')}</div> : (
        <div>
          <div className="print-area mx-auto max-w-sm rounded border border-dashed border-slate-300 p-4 font-mono text-[13px]">
            <div className="text-center">
              <div className="font-sans text-base font-bold">{lang === 'mr' ? r.data.institutionMr : r.data.institution}</div>
              <div className="text-[11px] text-slate-500">{r.data.address}</div>
              <div className="mt-2 font-sans text-sm font-semibold">{t(`txn.${r.data.txnType}`)}</div>
            </div>
            <hr className="my-2 border-dashed" />
            {([
              [t('c.receiptNo'), r.data.receiptNo],
              [t('c.txnNo'), r.data.txnNo],
              [t('c.date'), `${date(r.data.businessDate)} ${dateTime(r.data.postedAt).split(', ')[1] ?? ''}`],
              [t('c.accountNo'), r.data.accountNo],
              [t('c.customer'), `${r.data.customerName} (${r.data.customerNo})`],
              [t('c.channel'), r.data.channel],
              [t('c.narration'), r.data.narration],
              [t('cash.counter'), r.data.counter],
              [t('cash.cashier'), r.data.cashier],
              [t('c.status'), ts(r.data.status)],
            ] as [string, ReactNode][]).filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><span className="text-slate-500">{k}</span><span className="text-right">{v}</span></div>
            ))}
            <hr className="my-2 border-dashed" />
            <div className="flex justify-between text-base font-bold"><span>{t('c.amount')}</span><span>{inr(r.data.amount)}</span></div>
            <div className="mt-3 text-center text-[10px] text-slate-400">{t('receipt.footer')}</div>
          </div>
          <div className="mt-4 flex justify-end gap-2 print:hidden">
            <Button variant="secondary" onClick={onClose}>{t('c.close')}</Button>
            <Button onClick={() => window.print()}><Printer className="h-4 w-4" />{t('c.print')}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Generic confirm-with-comments modal (approve / reject / return / reverse ...). */
export function CommentModal({ open, title, onClose, onSubmit, busy, required, label, confirmLabel, variant = 'primary', error, children, minLength = 0 }: {
  open: boolean; title: string; onClose: () => void; onSubmit: (comments: string) => void; busy?: boolean; required?: boolean; label?: string; confirmLabel?: string;
  variant?: 'primary' | 'danger' | 'success'; error?: unknown; children?: ReactNode; minLength?: number;
}) {
  const { t } = useI18n();
  const [c, setC] = useState('');
  useEffect(() => { if (open) setC(''); }, [open]);
  const tooShort = (required && !c.trim()) || c.trim().length < minLength;
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-3">
        {children}
        <Field label={label ?? t('c.comments')} required={required} hint={minLength ? t('c.minChars', { n: minLength }) : undefined}>
          <Textarea value={c} onChange={(e) => setC(e.target.value)} maxLength={500} autoFocus />
        </Field>
        {error ? <ErrorBox error={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button>
          <Button variant={variant} loading={busy} disabled={tooShort} onClick={() => onSubmit(c.trim())}>{confirmLabel ?? t('c.confirm')}</Button>
        </div>
      </div>
    </Modal>
  );
}

export function BackLink({ to, children }: { to: string; children?: ReactNode }) {
  const { t } = useI18n();
  return <Link to={to} className="mb-2 inline-block text-sm text-brand-700 hover:underline">← {children ?? t('c.back')}</Link>;
}

/** Settlement-mode picker used by FD/RD/chit/loan operations. */
export function ModeSelect({ value, onChange, modes = ['CASH', 'SAVINGS_TRANSFER'] }: { value: string; onChange: (v: string) => void; modes?: string[] }) {
  const { t } = useI18n();
  return (
    <Field label={t('c.mode')} required>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        {modes.map((m) => <option key={m} value={m}>{t(`mode.${m}`)}</option>)}
      </Select>
    </Field>
  );
}
