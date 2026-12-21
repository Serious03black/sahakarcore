import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, inr, isMoney, pct, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, CustomerAccountSelect, ModeSelect, MoneyField, ReceiptModal } from '@/components/domain';

/* ================================================================== FD */

export function FdPage() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', status: '', maturingInDays: '' });
  const list = useList<any>('/fd', effective);
  const proc = useAction(() => api.post('/fd/process-maturities'), { success: (r: any) => `${t('fd.processed')}: ${JSON.stringify(r)}` });
  return (
    <div>
      <PageHeader title={t('nav.fd')} actions={can('fd.operate') && <Button variant="secondary" loading={proc.isPending} onClick={() => proc.mutate()}>{t('fd.processMaturities')}</Button>} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['PENDING_FUNDING', 'ACTIVE', 'MATURED', 'CLOSED', 'PREMATURE_CLOSED', 'RENEWED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          <Select className="w-44" value={f.maturingInDays} onChange={(e) => set('maturingInDays', e.target.value)}>
            <option value="">{t('fd.maturing')}: {t('c.all')}</option>
            {['7', '30', '90'].map((d) => <option key={d} value={d}>{t('fd.within', { n: d })}</option>)}
          </Select>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/fd/${r.account_id}`)} cols={[
          { key: 'no', header: t('c.accountNo'), className: 'font-mono text-xs', render: (r) => r.account.account_no },
          { key: 'c', header: t('c.customer'), render: (r) => r.account.customer.full_name },
          { key: 'sch', header: t('c.scheme'), render: (r) => tn(r.scheme) },
          { key: 'p', header: t('fd.principal'), align: 'right', render: (r) => inr(r.principal) },
          { key: 'r', header: t('c.rate'), align: 'right', render: (r) => pct(r.interest_rate) },
          { key: 'm', header: t('fd.maturityDate'), render: (r) => date(r.maturity_date) },
          { key: 'ma', header: t('fd.maturityAmount'), align: 'right', render: (r) => inr(r.maturity_amount) },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      </Card>
    </div>
  );
}

export function FdDetailPage() {
  const { accountId } = useParams();
  const { t, tn } = useI18n();
  const { can, canAny } = useAuth();
  const q = useGet<any>(`/fd/${accountId}`);
  const [fund, setFund] = useState(false);
  const [close, setClose] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const cq = x.closureQuote;
  return (
    <div>
      <BackLink to="/fd" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.account.account_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={<>{tn(x.scheme)} · <Link className="text-brand-700 hover:underline" to={`/customers/${x.account.customer.id}`}>{x.account.customer.full_name}</Link></>}
        actions={<>
          <Link to={`/accounts/${x.account_id}`}><Button variant="secondary">{t('acc.statement')}</Button></Link>
          {x.status === 'PENDING_FUNDING' && canAny('fd.operate', 'cash.deposit') && <Button onClick={() => setFund(true)}>{t('fd.fund')}</Button>}
          {['ACTIVE', 'MATURED'].includes(x.status) && can('fd.operate') && <Button variant={x.status === 'ACTIVE' ? 'danger' : 'primary'} onClick={() => setClose(true)}>{x.status === 'ACTIVE' ? t('fd.prematureClose') : t('fd.closePay')}</Button>}
        </>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('fd.principal')} value={inr(x.principal)} />
        <Stat label={t('c.rate')} value={pct(x.interest_rate)} sub={x.compounding} />
        <Stat label={t('fd.maturityAmount')} value={inr(x.maturity_amount)} sub={date(x.maturity_date)} />
        <Stat label={t('c.balance')} value={inr(x.account.balance?.ledger_balance ?? '0')} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('c.details')}>
          <KV cols={2} items={[
            [t('fd.startDate'), date(x.start_date)], [t('c.tenure'), `${x.tenure_months} ${t('c.months')}`],
            [t('fd.payoutAccount'), x.payout_account?.account_no ?? '—'], [t('fd.autoRenew'), x.auto_renew ? t('c.yes') : t('c.no')],
            [t('fd.closedOn'), date(x.closed_on)], [t('fd.interestPaid'), x.interest_paid ? inr(x.interest_paid) : '—'],
            [t('fd.closureAmount'), x.closure_amount ? inr(x.closure_amount) : '—'], [t('fd.renewedTo'), x.renewed_to ? <Link className="text-brand-700 hover:underline" to={`/fd/${x.renewed_to.account_id}`}>{x.renewed_to.account?.account_no ?? `#${x.renewed_to.id}`}</Link> : '—'],
            [t('fd.sourcedBy'), x.sourced_by ? `${x.sourced_by.full_name} (${x.sourced_by.employee_code})` : '—'],
          ]} />
        </Card>
        {cq && (
          <Card title={cq.type === 'PREMATURE' ? t('fd.prematureQuote') : t('fd.maturityQuote')}>
            <KV cols={2} items={[
              [t('fd.principal'), inr(cq.principal)], [t('fd.interest'), inr(cq.interest)],
              [t('fd.effectiveRate'), pct(cq.effectiveRate)], [t('fd.monthsCompleted'), cq.monthsCompleted],
              [t('fd.payout'), <span className="text-lg">{inr(cq.payout)}</span>],
            ]} />
            {cq.type === 'PREMATURE' && <p className="mt-3 text-xs text-slate-500">{t('fd.prematureNote', { rate: pct(x.scheme.premature_penalty_rate) })}</p>}
          </Card>
        )}
      </div>
      <FdFund open={fund} onClose={() => setFund(false)} fd={x} />
      <FdClose open={close} onClose={() => setClose(false)} fd={x} />
    </div>
  );
}

function FdFund({ open, onClose, fd }: { open: boolean; onClose: () => void; fd: any }) {
  const { t } = useI18n();
  const [mode, setMode] = useState('CASH');
  const [sav, setSav] = useState('');
  const [key] = useState(newIdempotencyKey);
  const [receipt, setReceipt] = useState<number | null>(null);
  const m = useAction(() => api.post(`/fd/${fd.account_id}/fund`, { mode, savingsAccountId: mode === 'SAVINGS_TRANSFER' ? Number(sav) : undefined, idempotencyKey: key }), { success: t('fd.funded'), silentError: true, onDone: (r: any) => { onClose(); if (r?.transaction?.id ?? r?.id) setReceipt(r.transaction?.id ?? r.id); } });
  return (
    <>
      <Modal open={open} onClose={onClose} title={t('fd.fund')}>
        <div className="space-y-3">
          <Notice>{t('fd.fundAmount')}: <b>{inr(fd.principal)}</b></Notice>
          <ModeSelect value={mode} onChange={setMode} />
          {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={fd.account.customer_id} category="SAVINGS" value={sav} onChange={setSav} label={t('fd.fundingAccount')} required />}
          {mode === 'CASH' && <p className="text-xs text-slate-500">{t('fd.cashNeedsSession')}</p>}
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={mode === 'SAVINGS_TRANSFER' && !sav} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
        </div>
      </Modal>
      <ReceiptModal txnId={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}

function FdClose({ open, onClose, fd }: { open: boolean; onClose: () => void; fd: any }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(fd.payout_account_id ? 'SAVINGS_TRANSFER' : 'CASH');
  const [payout, setPayout] = useState(fd.payout_account_id ? String(fd.payout_account_id) : '');
  const [key] = useState(newIdempotencyKey);
  const m = useAction(() => api.post(`/fd/${fd.account_id}/close`, { mode, payoutAccountId: mode === 'SAVINGS_TRANSFER' ? Number(payout) : undefined, idempotencyKey: key }), { success: t('fd.closed'), silentError: true, onDone: onClose });
  const modes = fd.status === 'ACTIVE' ? ['CASH', 'SAVINGS_TRANSFER'] : ['CASH', 'SAVINGS_TRANSFER', 'RENEW'];
  return (
    <Modal open={open} onClose={onClose} title={fd.status === 'ACTIVE' ? t('fd.prematureClose') : t('fd.closePay')}>
      <div className="space-y-3">
        {fd.closureQuote && <Notice kind={fd.status === 'ACTIVE' ? 'warn' : 'info'}>{t('fd.payout')}: <b>{inr(fd.closureQuote.payout)}</b> ({t('fd.interest')} {inr(fd.closureQuote.interest)})</Notice>}
        <ModeSelect value={mode} onChange={setMode} modes={modes} />
        {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={fd.account.customer_id} category="SAVINGS" value={payout} onChange={setPayout} label={t('fd.payoutAccount')} required />}
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button variant="danger" loading={m.isPending} disabled={mode === 'SAVINGS_TRANSFER' && !payout} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
      </div>
    </Modal>
  );
}

/* ================================================================== RD */

export function RdPage() {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', status: '', overdue: '' });
  const list = useList<any>('/rd', effective);
  return (
    <div>
      <PageHeader title={t('nav.rd')} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['ACTIVE', 'MATURED', 'CLOSED', 'PREMATURE_CLOSED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={f.overdue === 'true'} onChange={(e) => set('overdue', e.target.checked ? 'true' : '')} />{t('rd.overdueOnly')}</label>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/rd/${r.account_id}`)} cols={[
          { key: 'no', header: t('c.accountNo'), className: 'font-mono text-xs', render: (r) => r.account.account_no },
          { key: 'c', header: t('c.customer'), render: (r) => r.account.customer.full_name },
          { key: 'sch', header: t('c.scheme'), render: (r) => tn(r.scheme) },
          { key: 'i', header: t('rd.installment'), align: 'right', render: (r) => inr(r.installment_amount) },
          { key: 'paid', header: t('rd.paid'), align: 'right', render: (r) => `${r._count?.installments ?? 0} / ${r.tenure_months}` },
          { key: 'bal', header: t('c.balance'), align: 'right', render: (r) => inr(r.account.balance?.ledger_balance ?? '0') },
          { key: 'm', header: t('fd.maturityDate'), render: (r) => date(r.maturity_date) },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      </Card>
    </div>
  );
}

export function RdDetailPage() {
  const { accountId } = useParams();
  const { t, tn } = useI18n();
  const { can, canAny } = useAuth();
  const q = useGet<any>(`/rd/${accountId}`);
  const [pay, setPay] = useState(false);
  const [close, setClose] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const cq = x.closureQuote;
  return (
    <div>
      <BackLink to="/rd" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.account.account_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={<>{tn(x.scheme)} · <Link className="text-brand-700 hover:underline" to={`/customers/${x.account.customer.id}`}>{x.account.customer.full_name}</Link></>}
        actions={<>
          <Link to={`/accounts/${x.account_id}`}><Button variant="secondary">{t('acc.statement')}</Button></Link>
          {x.status === 'ACTIVE' && canAny('rd.operate', 'cash.deposit') && <Button onClick={() => setPay(true)}>{t('rd.payInstallment')}</Button>}
          {['ACTIVE', 'MATURED'].includes(x.status) && can('rd.operate') && <Button variant="danger" onClick={() => setClose(true)}>{t('rd.close')}</Button>}
        </>}
      />
      {x.exceedsMissLimit && <div className="mb-4"><Notice kind="warn">{t('rd.missLimit', { n: x.scheme.max_missed_installments })}</Notice></div>}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('rd.installment')} value={inr(x.installment_amount)} sub={`${pct(x.interest_rate)} · ${x.compounding}`} />
        <Stat label={t('rd.paid')} value={`${x.paidInstallments} / ${x.tenure_months}`} />
        <Stat label={t('rd.missed')} value={x.missedInstallments} />
        <Stat label={t('c.balance')} value={inr(x.balance)} />
        <Stat label={t('rd.expectedMaturity')} value={inr(x.expected_maturity)} sub={date(x.maturity_date)} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={t('rd.schedule')} className="lg:col-span-2">
          <DataTable dense rows={x.installments} cols={[
            { key: 'n', header: '#', render: (r) => r.installment_no },
            { key: 'd', header: t('rd.due'), render: (r) => date(r.due_date) },
            { key: 'a', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
            { key: 'p', header: t('rd.paidAmount'), align: 'right', render: (r) => (r.paid_amount !== '0' ? inr(r.paid_amount) : '—') },
            { key: 'pen', header: t('rd.penalty'), align: 'right', render: (r) => (r.status === 'PAID' ? (r.penalty_amount !== '0' ? inr(r.penalty_amount) : '—') : r.livePenalty !== '0.00' ? <span className="text-red-700">{inr(r.livePenalty)}</span> : '—') },
            { key: 'po', header: t('rd.paidOn'), render: (r) => date(r.paid_on) },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.overdue && r.status !== 'PAID' ? 'OVERDUE' : r.status} /> },
          ]} />
        </Card>
        {cq && (
          <Card title={cq.type === 'PREMATURE' ? t('fd.prematureQuote') : t('fd.maturityQuote')}>
            <KV cols={2} items={[[t('rd.totalDeposited'), inr(cq.deposited)], [t('fd.interest'), inr(cq.interest)], [t('fd.effectiveRate'), pct(cq.effectiveRate)], [t('fd.payout'), <span className="text-lg">{inr(cq.payout)}</span>]]} />
          </Card>
        )}
      </div>
      <RdPay open={pay} onClose={() => setPay(false)} rd={x} />
      <SettleClose open={close} onClose={() => setClose(false)} path={`/rd/${x.account_id}/close`} customerId={x.account.customer_id} payout={cq?.payout} title={t('rd.close')} />
    </div>
  );
}

function RdPay({ open, onClose, rd }: { open: boolean; onClose: () => void; rd: any }) {
  const { t } = useI18n();
  const [count, setCount] = useState('1');
  const [mode, setMode] = useState('CASH');
  const [sav, setSav] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const [receipt, setReceipt] = useState<number | null>(null);
  const pending = rd.installments.filter((i: any) => i.status !== 'PAID');
  const m = useAction(() => api.post(`/rd/${rd.account_id}/pay`, { count: Number(count), mode, savingsAccountId: mode === 'SAVINGS_TRANSFER' ? Number(sav) : undefined, idempotencyKey: key }), {
    success: t('rd.paidOk'), silentError: true,
    onDone: (r: any) => { onClose(); setKey(newIdempotencyKey()); const id = r?.transaction?.id ?? r?.txn?.id ?? r?.id; if (id) setReceipt(id); },
  });
  return (
    <>
      <Modal open={open} onClose={onClose} title={t('rd.payInstallment')}>
        <div className="space-y-3">
          <Field label={t('rd.count')} required hint={t('rd.countHint', { n: pending.length })}>
            <Input type="number" min={1} max={Math.min(24, pending.length)} value={count} onChange={(e) => setCount(e.target.value)} />
          </Field>
          <Notice>{t('rd.payNote')}: {inr(rd.installment_amount)} × {count || 0}{pending.slice(0, Number(count) || 0).some((i: any) => i.livePenalty !== '0.00') ? ` + ${t('rd.penalty')}` : ''}</Notice>
          <ModeSelect value={mode} onChange={setMode} />
          {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={rd.account.customer_id} category="SAVINGS" value={sav} onChange={setSav} label={t('fd.fundingAccount')} required />}
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!(Number(count) >= 1) || (mode === 'SAVINGS_TRANSFER' && !sav)} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
        </div>
      </Modal>
      <ReceiptModal txnId={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}

/** Shared closure modal for RD / Daily Deposit (CASH or transfer to savings). */
function SettleClose({ open, onClose, path, customerId, payout, title }: { open: boolean; onClose: () => void; path: string; customerId: number; payout?: string; title: string }) {
  const { t } = useI18n();
  const [mode, setMode] = useState('SAVINGS_TRANSFER');
  const [acc, setAcc] = useState('');
  const [key] = useState(newIdempotencyKey);
  const m = useAction(() => api.post(path, { mode, payoutAccountId: mode === 'SAVINGS_TRANSFER' ? Number(acc) : undefined, idempotencyKey: key }), { success: t('fd.closed'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-3">
        {payout && <Notice kind="warn">{t('fd.payout')}: <b>{inr(payout)}</b></Notice>}
        <ModeSelect value={mode} onChange={setMode} />
        {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={customerId} category="SAVINGS" value={acc} onChange={setAcc} label={t('fd.payoutAccount')} required />}
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button variant="danger" loading={m.isPending} disabled={mode === 'SAVINGS_TRANSFER' && !acc} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
      </div>
    </Modal>
  );
}

/* ================================================================== Daily deposit */

export function DdPage() {
  const { t } = useI18n();
  const { can, me } = useAuth();
  const [tab, setTab] = useState<'accounts' | 'sheet' | 'remit'>(can('dd.collect') ? 'sheet' : 'accounts');
  return (
    <div>
      <PageHeader title={t('nav.dd')} />
      <Tabs value={tab} onChange={setTab} tabs={[
        ...(can('dd.collect') || me?.employee ? [{ id: 'sheet' as const, label: t('dd.agentSheet') }] : []),
        { id: 'accounts' as const, label: t('c.accounts') },
        ...(can('cash.deposit') ? [{ id: 'remit' as const, label: t('dd.remit') }] : []),
      ]} />
      {tab === 'accounts' && <DdAccounts />}
      {tab === 'sheet' && <AgentSheet />}
      {tab === 'remit' && <Remit />}
    </div>
  );
}

function DdAccounts() {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', status: '' });
  const list = useList<any>('/daily-deposit', effective);
  return (
    <Card>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">{t('c.status')}: {t('c.all')}</option>
          {['ACTIVE', 'MATURED', 'CLOSED', 'PREMATURE_CLOSED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
        </Select>
      </FilterBar>
      <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/daily-deposit/${r.account_id}`)} cols={[
        { key: 'no', header: t('c.accountNo'), className: 'font-mono text-xs', render: (r) => r.account.account_no },
        { key: 'c', header: t('c.customer'), render: (r) => r.account.customer.full_name },
        { key: 'sch', header: t('c.scheme'), render: (r) => tn(r.scheme) },
        { key: 'd', header: t('dd.dailyAmount'), align: 'right', render: (r) => inr(r.daily_amount) },
        { key: 'ag', header: t('dd.agent'), render: (r) => r.agent?.full_name ?? '—' },
        { key: 'b', header: t('c.balance'), align: 'right', render: (r) => inr(r.account.balance?.ledger_balance ?? '0') },
        { key: 'm', header: t('fd.maturityDate'), render: (r) => date(r.maturity_date) },
        { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
      ]} />
    </Card>
  );
}

function AgentSheet() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [d, setD] = useState(todayIso());
  const [agentId, setAgentId] = useState('');
  const agents = useGet<any[]>(can('employees.read') ? '/employees' : null, { role: 'FD_RD_OPERATOR', status: 'ACTIVE', pageSize: 100 });
  const sheet = useGet<any>('/daily-deposit/agent-sheet', { date: d, agentId: agentId || undefined });
  const [collect, setCollect] = useState<any>(null);
  return (
    <Card title={t('dd.agentSheet')} actions={<div className="flex gap-2">
      {agents.data && (
        <Select className="w-52" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="">{t('dd.me')}</option>
          {agents.data.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
        </Select>
      )}
      <Input type="date" className="w-40" value={d} max={todayIso()} onChange={(e) => setD(e.target.value)} />
    </div>}>
      {sheet.error ? <ErrorBox error={sheet.error} /> : !sheet.data ? <Spinner /> : (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Stat label={t('c.accounts')} value={sheet.data.rows.length} />
            <Stat label={t('dd.collectedToday')} value={sheet.data.rows.filter((r: any) => r.done).length} />
            <Stat label={t('dd.outstanding')} value={inr(sheet.data.outstandingWithAgent)} sub={t('dd.outstandingHint')} />
          </div>
          <DataTable dense rows={sheet.data.rows} rowKey={(r) => r.accountId} cols={[
            { key: 'no', header: t('c.accountNo'), render: (r) => <Link className="font-mono text-xs text-brand-700 hover:underline" to={`/daily-deposit/${r.accountId}`}>{r.accountNo}</Link> },
            { key: 'c', header: t('c.customer'), render: (r) => r.customer },
            { key: 'm', header: t('c.mobile'), render: (r) => r.mobile },
            { key: 'd', header: t('dd.dailyAmount'), align: 'right', render: (r) => inr(r.dailyAmount) },
            { key: 'col', header: t('dd.collected'), align: 'right', render: (r) => (r.done ? inr(r.collected) : '—') },
            { key: 'a', header: '', render: (r) => (r.done ? <StatusBadge status="COLLECTED" /> : can('dd.collect') && !agentId && <Button size="sm" onClick={() => setCollect({ ...r, date: d })}>{t('dd.collect')}</Button>) },
          ]} />
        </>
      )}
      <DdCollect row={collect} onClose={() => setCollect(null)} />
    </Card>
  );
}

function DdCollect({ row, onClose }: { row: any; onClose: () => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const m = useAction(() => api.post(`/daily-deposit/${row.accountId}/collect`, { amount: amount || row.dailyAmount, idempotencyKey: key, collectionDate: row.date !== todayIso() ? row.date : undefined }), {
    success: t('dd.collectedOk'), silentError: true, onDone: () => { setKey(newIdempotencyKey()); setAmount(''); onClose(); },
  });
  return (
    <Modal open={!!row} onClose={onClose} title={t('dd.collect')}>
      {row && (
        <div className="space-y-3">
          <div className="text-sm"><b>{row.customer}</b> · <span className="font-mono">{row.accountNo}</span></div>
          <MoneyField label={t('c.amount')} value={amount || row.dailyAmount} onChange={setAmount} />
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!isMoney(amount || row.dailyAmount)} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
        </div>
      )}
    </Modal>
  );
}

function Remit() {
  const { t } = useI18n();
  const agents = useGet<any[]>('/employees', { role: 'FD_RD_OPERATOR', status: 'ACTIVE', pageSize: 100 });
  const [agent, setAgent] = useState('');
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const out = useGet<any>(agent ? `/daily-deposit/agents/${agent}/outstanding` : null);
  const m = useAction(() => api.post('/daily-deposit/remit', { agentEmployeeId: Number(agent), amount, idempotencyKey: key }), { success: t('dd.remitted'), onDone: () => { setAmount(''); setKey(newIdempotencyKey()); } });
  return (
    <Card title={t('dd.remit')} className="max-w-lg">
      <div className="space-y-3">
        <Notice>{t('dd.remitHelp')}</Notice>
        <Field label={t('dd.agent')} required>
          <Select value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="">{t('c.select')}</option>
            {agents.data?.map((a) => <option key={a.id} value={a.id}>{a.full_name} ({a.employee_code})</option>)}
          </Select>
        </Field>
        {agents.error ? <ErrorBox error={agents.error} /> : null}
        {out.data && <Notice kind="warn">{t('dd.outstanding')}: <b>{inr(out.data.outstanding)}</b></Notice>}
        <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} />
        {m.error ? <ErrorBox error={m.error} /> : null}
        <Button loading={m.isPending} disabled={!agent || !isMoney(amount)} onClick={() => m.mutate()}>{t('dd.remit')}</Button>
      </div>
    </Card>
  );
}

export function DdDetailPage() {
  const { accountId } = useParams();
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const q = useGet<any>(`/daily-deposit/${accountId}`);
  const [close, setClose] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const cq = x.closureQuote;
  return (
    <div>
      <BackLink to="/daily-deposit" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.account.account_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={<>{tn(x.scheme)} · <Link className="text-brand-700 hover:underline" to={`/customers/${x.account.customer.id}`}>{x.account.customer.full_name}</Link> · {t('dd.agent')}: {x.agent?.full_name}</>}
        actions={<>
          <Link to={`/accounts/${x.account_id}`}><Button variant="secondary">{t('acc.statement')}</Button></Link>
          {['ACTIVE', 'MATURED'].includes(x.status) && can('dd.operate') && <Button variant="danger" onClick={() => setClose(true)}>{t('rd.close')}</Button>}
        </>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('dd.dailyAmount')} value={inr(x.daily_amount)} sub={pct(x.interest_rate)} />
        <Stat label={t('c.balance')} value={inr(x.balance)} />
        <Stat label={t('dd.missedDays')} value={x.missedDates.length} />
        <Stat label={t('fd.maturityDate')} value={date(x.maturity_date)} sub={`${t('fd.startDate')} ${date(x.start_date)}`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={t('dd.collections')} className="lg:col-span-2">
          <DataTable dense rows={x.collections} cols={[
            { key: 'd', header: t('c.date'), render: (r) => date(r.collection_date) },
            { key: 'a', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
            { key: 'ag', header: t('dd.agent'), render: (r) => r.agent?.full_name },
            { key: 'txn', header: t('c.txnNo'), className: 'font-mono text-xs', render: (r) => r.transaction?.txn_no },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
        <div className="space-y-5">
          {cq && <Card title={cq.type === 'PREMATURE' ? t('fd.prematureQuote') : t('fd.maturityQuote')}><KV cols={2} items={[[t('rd.totalDeposited'), inr(cq.deposited)], [t('fd.interest'), inr(cq.interest)], [t('dd.collections'), cq.collections], [t('fd.payout'), <b>{inr(cq.payout)}</b>]]} /></Card>}
          {x.missedDates.length > 0 && <Card title={t('dd.missedDays')}><div className="flex flex-wrap gap-1 text-xs">{x.missedDates.slice(-30).map((d: string) => <span key={d} className="rounded bg-red-50 px-1.5 py-0.5 text-red-700">{date(d)}</span>)}</div></Card>}
        </div>
      </div>
      <SettleClose open={close} onClose={() => setClose(false)} path={`/daily-deposit/${x.account_id}/close`} customerId={x.account.customer_id} payout={cq?.payout} title={t('rd.close')} />
    </div>
  );
}
