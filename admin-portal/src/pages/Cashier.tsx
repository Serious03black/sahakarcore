import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownCircle, ArrowUpCircle, Lock, Printer, Unlock } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr, isMoney, MONEY_RE, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs } from '@/components/ui';
import { DataTable } from '@/components/DataTable';
import { AccountLookup, CommentModal, MoneyField, ReceiptModal, type AccountView } from '@/components/domain';

const DENOMS = ['2000', '500', '200', '100', '50', '20', '10', '5', '2', '1'];

/** Exact paise arithmetic on decimal strings (no floats for money). */
const toPaise = (s: string) => {
  const [i, d = ''] = s.split('.');
  return BigInt(i || '0') * 100n + BigInt((d + '00').slice(0, 2));
};
const fromPaise = (p: bigint) => {
  const neg = p < 0n;
  const a = neg ? -p : p;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
};

export function CashierPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const tabs = [
    ...(can('cash.session') ? [{ id: 'counter' as const, label: t('cash.myCounter') }] : []),
    ...(can('cash.verify') ? [{ id: 'sessions' as const, label: t('cash.sessions') }] : []),
    { id: 'report' as const, label: t('cash.dailyReport') },
  ];
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>(tabs[0].id);
  return (
    <div>
      <PageHeader title={t('nav.cashier')} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'counter' && <Counter />}
      {tab === 'sessions' && <Sessions />}
      {tab === 'report' && <DailyReport />}
    </div>
  );
}

function Counter() {
  const { t } = useI18n();
  const { can } = useAuth();
  const s = useGet<any>('/cashier/session/current');
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [closing, setClosing] = useState(false);
  if (s.isLoading) return <Spinner />;
  if (s.error) return <ErrorBox error={s.error} />;
  if (!s.data) return <OpenSession />;
  const x = s.data;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('cash.counter')} value={x.cash_register?.name} sub={<>{date(x.business_date)} · <StatusBadge status={x.status} /></>} />
        <Stat label={t('cash.opening')} value={inr(x.opening_balance)} />
        <Stat label={t('cash.in')} value={inr(x.cashIn)} sub={`${x.receipts} ${t('cash.receipts')}`} />
        <Stat label={t('cash.out')} value={inr(x.cashOut)} sub={`${x.payments} ${t('cash.payments')}`} />
        <Stat label={t('cash.expected')} value={inr(x.expectedBalance)} />
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3" title={
          <div className="flex gap-1">
            {can('cash.deposit') && <Button size="sm" variant={mode === 'deposit' ? 'primary' : 'ghost'} onClick={() => setMode('deposit')}><ArrowDownCircle className="h-4 w-4" />{t('cash.deposit')}</Button>}
            {can('cash.withdraw') && <Button size="sm" variant={mode === 'withdraw' ? 'primary' : 'ghost'} onClick={() => setMode('withdraw')}><ArrowUpCircle className="h-4 w-4" />{t('cash.withdrawal')}</Button>}
          </div>
        }>
          <CashForm key={mode} mode={mode} />
        </Card>
        <div className="space-y-5 lg:col-span-2">
          <ApprovedWithdrawals />
          <Card title={t('cash.closeSession')}>
            <p className="mb-3 text-sm text-slate-600">{t('cash.closeHelp')}</p>
            <Button variant="danger" onClick={() => setClosing(true)}><Lock className="h-4 w-4" />{t('cash.closeSession')}</Button>
          </Card>
        </div>
      </div>
      <CloseSession open={closing} onClose={() => setClosing(false)} expected={x.expectedBalance} />
    </div>
  );
}

function OpenSession() {
  const { t } = useI18n();
  const regs = useGet<any[]>('/cashier/registers');
  const [registerId, setRegisterId] = useState('');
  const [opening, setOpening] = useState('');
  const m = useAction(() => api.post('/cashier/session/open', { registerId: Number(registerId), openingBalance: opening }), {
    success: (r: any) => (r.openingDifference && r.openingDifference !== '0.00' ? `${t('cash.opened')} · ${t('cash.openingDiff')} ${inr(r.openingDifference)}` : t('cash.opened')),
  });
  return (
    <Card title={<span className="flex items-center gap-2"><Unlock className="h-4 w-4" />{t('cash.openSession')}</span>} className="max-w-lg">
      <div className="space-y-3">
        <Notice>{t('cash.openHelp')}</Notice>
        <Field label={t('cash.counter')} required>
          <Select value={registerId} onChange={(e) => setRegisterId(e.target.value)}>
            <option value="">{t('c.select')}</option>
            {regs.data?.filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
          </Select>
        </Field>
        <Field label={t('cash.openingCount')} required hint={opening && MONEY_RE.test(opening) ? inr(opening) : t('cash.openingHint')}>
          <Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <Button loading={m.isPending} disabled={!registerId || !MONEY_RE.test(opening)} onClick={() => m.mutate()}>{t('cash.openSession')}</Button>
      </div>
    </Card>
  );
}

function CashForm({ mode }: { mode: 'deposit' | 'withdraw' }) {
  const { t } = useI18n();
  const [account, setAccount] = useState<AccountView | null>(null);
  const [amount, setAmount] = useState('');
  const [narration, setNarration] = useState('');
  const [depositor, setDepositor] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [receipt, setReceipt] = useState<number | null>(null);
  const [result, setResult] = useState<any>(null);
  // one key per confirmed attempt: a network retry of the same attempt can never double-post
  const [key, setKey] = useState(newIdempotencyKey);
  const m = useAction(
    () => api.post(mode === 'deposit' ? '/cashier/deposits' : '/cashier/withdrawals', {
      accountId: account!.id, amount, idempotencyKey: key, narration: narration || undefined, ...(mode === 'deposit' && depositor ? { depositorName: depositor } : {}),
    }),
    {
      silentError: true,
      onDone: (r: any) => {
        setConfirm(false);
        setResult(r);
        if (r.status === 'POSTED') setReceipt(r.id);
        setAmount(''); setNarration(''); setDepositor('');
        setKey(newIdempotencyKey());
        setAccount(null);
      },
    },
  );
  const allowed = account && (mode === 'deposit' ? account.account_type.allow_cash_deposit : account.account_type.allow_cash_withdrawal);
  const ok = !!account && allowed && isMoney(amount) && account.status === 'ACTIVE';
  return (
    <div className="space-y-4">
      {result && (
        <Notice kind={result.status === 'POSTED' ? 'success' : 'warn'}>
          {result.status === 'POSTED' ? `${t('cash.posted')} · ${result.txn_no}` : `${t('cash.pendingApproval')} · ${result.txn_no}`}
          {result.replayed && ` (${t('cash.replayed')})`}
          {result.status === 'POSTED' && <button className="ml-2 underline" onClick={() => setReceipt(result.id)}>{t('c.receipt')}</button>}
        </Notice>
      )}
      <AccountLookup account={account} onFound={setAccount} label={t('cash.lookupLabel')} placeholder={t('cash.lookupHint')} />
      {account && !allowed && <Notice kind="warn">{mode === 'deposit' ? t('cash.depositNotAllowed') : t('cash.withdrawNotAllowed')}</Notice>}
      {account && account.status !== 'ACTIVE' && <Notice kind="warn">{t('cash.accountNotActive')}</Notice>}
      <div className="grid gap-3 sm:grid-cols-2">
        <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} />
        {mode === 'deposit' && <Field label={t('cash.depositor')}><Input value={depositor} onChange={(e) => setDepositor(e.target.value)} maxLength={120} /></Field>}
        <Field label={t('c.narration')} className={mode === 'deposit' ? 'sm:col-span-2' : ''}><Input value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={200} /></Field>
      </div>
      {mode === 'withdraw' && account && isMoney(amount) && toPaise(amount) > toPaise(account.availableBalance) && <Notice kind="warn">{t('e.INSUFFICIENT_BALANCE')}</Notice>}
      <Button disabled={!ok} onClick={() => { m.reset(); setConfirm(true); }}>{mode === 'deposit' ? t('cash.deposit') : t('cash.withdrawal')}</Button>
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t('c.confirm')}>
        {account && (
          <div className="space-y-3">
            <div className="rounded-md bg-slate-50 p-4 text-center">
              <div className="text-sm text-slate-500">{mode === 'deposit' ? t('cash.deposit') : t('cash.withdrawal')}</div>
              <div className="text-3xl font-bold tabular-nums">{inr(amount)}</div>
              <div className="mt-1 text-sm">{account.customer.full_name} · <span className="font-mono">{account.account_no}</span></div>
            </div>
            {mode === 'withdraw' && <p className="text-xs text-slate-500">{t('cash.thresholdNote')}</p>}
            {m.error ? <ErrorBox error={m.error} /> : null}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirm(false)}>{t('c.cancel')}</Button>
              <Button loading={m.isPending} onClick={() => m.mutate()}>{t('c.confirm')}</Button>
            </div>
          </div>
        )}
      </Modal>
      <ReceiptModal txnId={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}

function ApprovedWithdrawals() {
  const { t } = useI18n();
  const { can } = useAuth();
  const q = useGet<any[]>('/cashier/pending-withdrawals', undefined, { refetchInterval: 30_000 });
  const [receipt, setReceipt] = useState<number | null>(null);
  const pay = useAction((id: number) => api.post(`/cashier/withdrawals/${id}/pay`), { success: t('cash.paid'), onDone: (r: any) => setReceipt(r.id) });
  return (
    <Card title={t('cash.approvedWithdrawals')}>
      <DataTable dense rows={q.data ?? []} loading={q.isLoading} error={q.error} empty={t('cash.noneWaiting')} cols={[
        { key: 'acc', header: t('c.account'), render: (r) => <div><div className="font-mono text-xs">{r.account?.account_no}</div><div className="text-xs text-slate-500">{r.account?.customer?.full_name}</div></div> },
        { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
        { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        { key: 'a', header: '', render: (r) => r.status === 'APPROVED' && can('cash.withdraw') && <Button size="sm" loading={pay.isPending} onClick={() => pay.mutate(r.id)}>{t('cash.pay')}</Button> },
      ]} />
      <ReceiptModal txnId={receipt} onClose={() => setReceipt(null)} />
    </Card>
  );
}

function CloseSession({ open, onClose, expected }: { open: boolean; onClose: () => void; expected: string }) {
  const { t } = useI18n();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [coins, setCoins] = useState('');
  const [remarks, setRemarks] = useState('');
  const [done, setDone] = useState<any>(null);
  const total = useMemo(() => {
    let p = 0n;
    for (const d of DENOMS) p += BigInt(d) * 100n * BigInt(counts[d] || '0');
    if (coins && MONEY_RE.test(coins)) p += toPaise(coins);
    return p;
  }, [counts, coins]);
  const diff = total - toPaise(expected);
  const m = useAction(() => api.post('/cashier/session/close', {
    denominations: Object.fromEntries(DENOMS.map((d) => [d, Number(counts[d] || '0')])),
    coinsAmount: coins || undefined,
    remarks: remarks || undefined,
  }), { silentError: true, onDone: setDone });
  return (
    <Modal open={open} onClose={() => { onClose(); setDone(null); }} title={t('cash.closeSession')} wide>
      {done ? (
        <div className="space-y-3">
          <Notice kind={done.difference === '0' || done.difference === '0.00' ? 'success' : 'warn'}>
            {t('cash.closed')} · {t('cash.expected')} {inr(done.expected_closing)} · {t('cash.actual')} {inr(done.actual_closing)} · {t('cash.difference')} {inr(done.difference)}
            {done.needsVerification && <div className="mt-1 font-medium">{t('cash.needsVerification')}</div>}
          </Notice>
          <div className="flex justify-end"><Button onClick={() => { onClose(); setDone(null); }}>{t('c.close')}</Button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-2">
            {DENOMS.map((d) => (
              <div key={d} className="flex items-center gap-2">
                <span className="w-16 text-right font-mono text-sm">₹{d} ×</span>
                <Input className="w-24" inputMode="numeric" value={counts[d] ?? ''} onChange={(e) => setCounts({ ...counts, [d]: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
                <span className="text-sm tabular-nums text-slate-500">= {inr(String(BigInt(d) * BigInt(counts[d] || '0')))}</span>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <span className="w-16 text-right text-sm">{t('cash.coins')}</span>
              <Input className="w-24" inputMode="decimal" value={coins} onChange={(e) => setCoins(e.target.value.replace(/[^\d.]/g, ''))} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 rounded-md bg-slate-50 p-3 text-sm">
            <div><div className="text-xs text-slate-500">{t('cash.expected')}</div><div className="font-semibold">{inr(expected)}</div></div>
            <div><div className="text-xs text-slate-500">{t('cash.counted')}</div><div className="font-semibold">{inr(fromPaise(total))}</div></div>
            <div><div className="text-xs text-slate-500">{t('cash.difference')}</div><div className={diff === 0n ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>{inr(fromPaise(diff))}</div></div>
          </div>
          <Field label={t('c.remarks')} hint={diff !== 0n ? t('cash.diffRemarks') : undefined}><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={255} /></Field>
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button>
            <Button variant="danger" loading={m.isPending} disabled={coins !== '' && !MONEY_RE.test(coins)} onClick={() => m.mutate()}>{t('cash.closeSession')}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Sessions() {
  const { t } = useI18n();
  const [d, setD] = useState(todayIso());
  const [status, setStatus] = useState('');
  const [verify, setVerify] = useState<any>(null);
  const list = useList<any>('/cashier/sessions', { date: d, status });
  const m = useAction((remarks: string) => api.post(`/cashier/sessions/${verify.id}/verify`, { remarks: remarks || undefined }), { success: t('cash.verified'), onDone: () => setVerify(null), silentError: true });
  const detail = useGet<any>(verify ? `/cashier/sessions/${verify.id}` : null);
  return (
    <Card>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input type="date" className="w-44" value={d} onChange={(e) => setD(e.target.value)} />
        <Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('c.status')}: {t('c.all')}</option>
          {['OPEN', 'CLOSED', 'VERIFIED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
        </Select>
      </div>
      <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
        { key: 'reg', header: t('cash.counter'), render: (r) => r.cash_register?.name },
        { key: 'cashier', header: t('cash.cashier'), render: (r) => r.cashier?.employee?.full_name ?? r.cashier?.username },
        { key: 'd', header: t('c.date'), render: (r) => date(r.business_date) },
        { key: 'o', header: t('cash.opening'), align: 'right', render: (r) => inr(r.opening_balance) },
        { key: 'e', header: t('cash.expected'), align: 'right', render: (r) => (r.expected_closing ? inr(r.expected_closing) : '—') },
        { key: 'a', header: t('cash.actual'), align: 'right', render: (r) => (r.actual_closing ? inr(r.actual_closing) : '—') },
        { key: 'diff', header: t('cash.difference'), align: 'right', render: (r) => (r.difference ? <span className={r.difference.startsWith('-') ? 'text-red-700' : r.difference === '0' ? '' : 'text-amber-700'}>{inr(r.difference)}</span> : '—') },
        { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        { key: 'x', header: '', render: (r) => r.status === 'CLOSED' && <Button size="sm" onClick={() => setVerify(r)}>{t('cash.verify')}</Button> },
      ]} />
      <CommentModal open={!!verify} title={t('cash.verify')} variant="success" label={t('c.remarks')} onClose={() => setVerify(null)} busy={m.isPending} error={m.error} onSubmit={(c) => m.mutate(c)}>
        {detail.data && (
          <div className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-3 text-sm">
            <span>{t('cash.in')}: <b>{inr(detail.data.cashIn)}</b></span><span>{t('cash.out')}: <b>{inr(detail.data.cashOut)}</b></span>
            <span>{t('cash.expected')}: <b>{inr(detail.data.expected_closing ?? detail.data.expectedBalance)}</b></span><span>{t('cash.actual')}: <b>{inr(detail.data.actual_closing)}</b></span>
            {detail.data.denominations && <span className="col-span-2 text-xs text-slate-500">{Object.entries(typeof detail.data.denominations === 'string' ? JSON.parse(detail.data.denominations) : detail.data.denominations).filter(([, n]) => Number(n) > 0).map(([d, n]) => `₹${d}×${n}`).join('  ')}</span>}
          </div>
        )}
        <p className="text-xs text-slate-500">{t('cash.verifyNote')}</p>
      </CommentModal>
    </Card>
  );
}

function DailyReport() {
  const { t } = useI18n();
  const [d, setD] = useState(todayIso());
  const r = useGet<any>('/cashier/daily-report', { date: d });
  return (
    <Card className="print-area" title={`${t('cash.dailyReport')} · ${date(d)}`} actions={<div className="flex gap-2 print:hidden"><Input type="date" className="w-44" value={d} max={todayIso()} onChange={(e) => setD(e.target.value)} /><Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" />{t('c.print')}</Button></div>}>
      {r.error ? <ErrorBox error={r.error} /> : !r.data ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <Stat label={t('cash.totalIn')} value={inr(r.data.totalIn)} />
            <Stat label={t('cash.totalOut')} value={inr(r.data.totalOut)} />
            <Stat label={t('cash.net')} value={inr(r.data.net)} />
          </div>
          {Object.keys(r.data.byType ?? {}).length > 0 && (
            <DataTable dense rows={Object.entries(r.data.byType).map(([type, v]: [string, any]) => ({ type, ...v }))} rowKey={(x) => x.type} cols={[
              { key: 'type', header: t('c.type'), render: (x) => t(`txn.${x.type}`) },
              { key: 'count', header: '#', align: 'right', render: (x) => x.count },
              { key: 'total', header: t('c.total'), align: 'right', render: (x) => inr(x.total) },
            ]} />
          )}
          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('nav.transactions')}</h3>
            <DataTable dense rows={r.data.transactions} cols={[
              { key: 'no', header: t('c.txnNo'), render: (x) => <Link className="font-mono text-xs text-brand-700 hover:underline" to={`/transactions/${x.id}`}>{x.txn_no}</Link> },
              { key: 'time', header: t('c.time'), render: (x) => dateTime(x.posted_at ?? x.created_at) },
              { key: 'acc', header: t('c.account'), render: (x) => x.account?.account_no ?? '—' },
              { key: 'type', header: t('c.type'), render: (x) => t(`txn.${x.txn_type}`) },
              { key: 'amt', header: t('c.amount'), align: 'right', render: (x) => inr(x.amount) },
              { key: 's', header: t('c.status'), render: (x) => <StatusBadge status={x.status} /> },
            ]} />
          </div>
        </div>
      )}
    </Card>
  );
}
