import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Printer } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { date, dateTime, inr, isMoney } from '@/lib/format';
import { useGet } from '@/lib/hooks';
import { Button, ErrorBox, Field, Input, Modal, Select, Spinner, StatusBadge, cx } from './ui';

/** Money text input: keeps the value as a string (never a float). */
export function MoneyInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-2.5 text-sm text-slate-400">₹</span>
      <Input inputMode="decimal" autoComplete="off" autoFocus={autoFocus} value={value} placeholder={placeholder ?? '0.00'} className="h-11 pl-7 text-base tabular-nums" onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} />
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

/** Active savings accounts of the signed-in customer (the only accounts money can be moved from online). */
export function useMySavings() {
  const q = useGet<any[]>('/me/accounts');
  const rows = (q.data ?? []).filter((a) => a.account_type?.category === 'SAVINGS' && a.status === 'ACTIVE');
  return { ...q, rows };
}

export function SavingsSelect({ value, onChange, label, required = true }: { value: string; onChange: (v: string) => void; label?: string; required?: boolean }) {
  const { t } = useI18n();
  const s = useMySavings();
  return (
    <Field label={label ?? t('c.fromAccount')} required={required} hint={s.data && !s.rows.length ? t('c.noSavings') : undefined}>
      <Select className="h-11" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('c.select')}</option>
        {s.rows.map((a) => <option key={a.id} value={a.id}>{a.account_no} · {t('c.available')} {inr(a.availableBalance)}</option>)}
      </Select>
    </Field>
  );
}

/** Receipt for one of the customer's own posted transactions (the server returns 404 for anyone else's). */
export function ReceiptModal({ txnId, onClose }: { txnId: number | null; onClose: () => void }) {
  const { t, ts } = useI18n();
  const r = useGet<any>(txnId ? `/me/transactions/${txnId}/receipt` : null);
  const inst = useGet<Record<string, string>>(txnId ? '/settings/public' : null);
  const { lang } = useI18n();
  const x = r.data;
  return (
    <Modal open={!!txnId} onClose={onClose} title={t('c.receipt')}>
      {r.error ? <ErrorBox error={r.error} /> : !x ? <Spinner /> : (
        <div>
          <div className="print-area mx-auto max-w-sm rounded border border-dashed border-slate-300 p-4 font-mono text-[13px]">
            <div className="text-center">
              <div className="font-sans text-base font-bold">{(lang === 'mr' ? inst.data?.['institution.name_mr'] : null) ?? inst.data?.['institution.name'] ?? t('app.name')}</div>
              <div className="text-[11px] text-slate-500">{inst.data?.['institution.address']}</div>
              <div className="mt-2 font-sans text-sm font-semibold">{t(`txn.${x.txn_type}`)}</div>
            </div>
            <hr className="my-2 border-dashed" />
            {([
              [t('c.receiptNo'), x.receipt_no],
              [t('c.txnNo'), x.txn_no],
              [t('c.date'), `${date(x.business_date)} · ${dateTime(x.posted_at)}`],
              [t('c.accountNo'), x.account?.account_no],
              [t('c.toAccount'), x.counter_account?.account_no],
              [t('c.name'), x.account?.customer?.full_name],
              [t('c.narration'), x.narration],
              [t('c.status'), ts(x.status)],
            ] as [string, ReactNode][]).filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><span className="text-slate-500">{k}</span><span className="text-right">{v}</span></div>
            ))}
            <hr className="my-2 border-dashed" />
            <div className="flex justify-between text-base font-bold"><span>{t('c.amount')}</span><span>{inr(x.amount)}</span></div>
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

export function BackLink({ to, children }: { to: string; children?: ReactNode }) {
  const { t } = useI18n();
  return <Link to={to} className="mb-3 inline-block text-sm text-brand-700 hover:underline">← {children ?? t('c.back')}</Link>;
}

/** Tappable list row for mobile lists. */
export function RowLink({ to, onClick, title, sub, right, rightSub }: { to?: string; onClick?: () => void; title: ReactNode; sub?: ReactNode; right?: ReactNode; rightSub?: ReactNode }) {
  const inner = (
    <>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-slate-900">{title}</div>
        {sub && <div className="truncate text-xs text-slate-500">{sub}</div>}
      </div>
      {(right || rightSub) && (
        <div className="shrink-0 text-right">
          {right && <div className="text-sm font-semibold tabular-nums">{right}</div>}
          {rightSub && <div className="text-xs text-slate-500">{rightSub}</div>}
        </div>
      )}
      {(to || onClick) && <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />}
    </>
  );
  const cls = 'flex min-h-[56px] w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 active:bg-slate-100';
  if (to) return <Link to={to} className={cls}>{inner}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
}

export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm', className)}>{children}</div>;
}

/** One transaction row (neutral amount). */
export function TxnRow({ tx, onClick }: { tx: any; onClick?: () => void }) {
  const { t } = useI18n();
  // Direction is deliberately not guessed from the type; account pages use the server's statement (debit/credit).
  return (
    <RowLink
      onClick={onClick}
      title={tx.narration || t(`txn.${tx.txn_type}`)}
      sub={`${date(tx.business_date)} · ${tx.account?.account_no ?? tx.txn_no}`}
      right={inr(tx.amount)}
      rightSub={tx.status !== 'POSTED' ? <StatusBadge status={tx.status} /> : t(`txn.${tx.txn_type}`)}
    />
  );
}

/** Statement line with server-computed debit / credit / running balance. */
export function EntryRow({ e }: { e: any }) {
  const { t } = useI18n();
  const credit = !!e.credit && e.credit !== '0.00';
  return (
    <RowLink
      title={e.narration || t(`txn.${e.txnType}`)}
      sub={`${date(e.date)} · ${e.txnNo}`}
      right={<span className={credit ? 'text-emerald-700' : 'text-slate-900'}>{credit ? `+${inr(e.credit)}` : `−${inr(e.debit)}`}</span>}
      rightSub={`${t('c.balance')} ${inr(e.balance)}`}
    />
  );
}

/** Where an account of a given category is shown in the portal. */
export function accountLink(category: string | undefined, id: number) {
  switch (category) {
    case 'FIXED_DEPOSIT': return `/fd/${id}`;
    case 'RECURRING_DEPOSIT': return `/rd/${id}`;
    case 'DAILY_DEPOSIT': return `/daily-deposit/${id}`;
    case 'CHIT_FUND': return '/chits';
    case 'LOAN': return '/loans';
    default: return `/accounts/${id}`;
  }
}
