import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Download, Lock, Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime, daysAgoIso, inr, isMoney, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs, Textarea, useToast } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, MoneyField } from '@/components/domain';

const TYPES = ['SAVINGS', 'RD', 'FD', 'DAILY_DEPOSIT', 'CHIT_FUND', 'LOAN'];

export function AccountsPage() {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', type: '', status: '' });
  const list = useList<any>('/accounts', effective);
  return (
    <div>
      <PageHeader title={t('nav.accounts')} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} placeholder={t('acc.searchHint')} />
          <Select className="w-44" value={f.type} onChange={(e) => set('type', e.target.value)}>
            <option value="">{t('c.product')}: {t('c.all')}</option>
            {TYPES.map((s) => <option key={s} value={s}>{t(`p.${s}`)}</option>)}
          </Select>
          <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['ACTIVE', 'DORMANT', 'FROZEN', 'CLOSED', 'MATURED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable
          rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage}
          onRowClick={(r) => nav(`/accounts/${r.id}`)}
          cols={[
            { key: 'no', header: t('c.accountNo'), className: 'font-mono text-xs', render: (r) => r.account_no },
            { key: 'cust', header: t('c.customer'), render: (r) => <div><div className="font-medium">{r.customer.full_name}</div><div className="text-xs text-slate-500">{r.customer.customer_no}</div></div> },
            { key: 'p', header: t('c.product'), render: (r) => tn(r.account_type) },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'b', header: t('c.ledgerBalance'), align: 'right', render: (r) => inr(r.ledgerBalance) },
            { key: 'h', header: t('c.hold'), align: 'right', render: (r) => (r.holdAmount !== '0.00' ? inr(r.holdAmount) : '—') },
            { key: 'a', header: t('c.available'), align: 'right', render: (r) => <span className="font-medium">{inr(r.availableBalance)}</span> },
            { key: 'o', header: t('acc.openedOn'), render: (r) => date(r.opened_on) },
          ]}
        />
      </Card>
    </div>
  );
}

const productLink = (x: any): string | null => {
  const c = x.account_type?.category;
  if (c === 'FIXED_DEPOSIT' || x.fd_account) return `/fd/${x.id}`;
  if (c === 'RECURRING_DEPOSIT' || x.rd_account) return `/rd/${x.id}`;
  if (c === 'DAILY_DEPOSIT' || x.dd_account) return `/daily-deposit/${x.id}`;
  if (x.loan) return `/loans/${x.loan.id}`;
  if (x.chit_member) return `/chit-fund/groups/${x.chit_member.group_id}`;
  return null;
};

export function AccountDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const [tab, setTab] = useState<'statement' | 'txns' | 'holds' | 'history'>('statement');
  const [statusOpen, setStatusOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const a = useGet<any>(`/accounts/${id}`);
  const release = useAction((holdId: number) => api.post(`/holds/${holdId}/release`), { success: t('acc.holdReleased') });
  if (a.isLoading) return <Spinner />;
  if (a.error) return <ErrorBox error={a.error} />;
  const x = a.data;
  const pl = productLink(x);
  return (
    <div>
      <BackLink to="/accounts" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.account_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={<>{tn(x.account_type)} · <Link className="text-brand-700 hover:underline" to={`/customers/${x.customer.id}`}>{x.customer.full_name} ({x.customer.customer_no})</Link> · {x.branch?.name}</>}
        actions={<>
          {pl && <Link to={pl}><Button variant="secondary">{t('acc.productDetails')}</Button></Link>}
          {can('holds.manage') && x.status !== 'CLOSED' && <Button variant="secondary" onClick={() => setHoldOpen(true)}><Lock className="h-4 w-4" />{t('acc.addHold')}</Button>}
          {can('accounts.manage') && x.status !== 'CLOSED' && <Button variant="secondary" onClick={() => setStatusOpen(true)}>{t('acc.changeStatus')}</Button>}
        </>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('c.ledgerBalance')} value={inr(x.ledgerBalance)} />
        <Stat label={t('c.hold')} value={inr(x.holdAmount)} />
        <Stat label={t('c.available')} value={inr(x.availableBalance)} />
        <Stat label={t('acc.minBalance')} value={inr(x.minimum_balance)} sub={`${t('acc.openedOn')} ${date(x.opened_on)}`} />
      </div>
      {x.status === 'FROZEN' && <div className="mb-4"><Notice kind="warn">{t('acc.frozenNotice')}</Notice></div>}
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'statement', label: t('acc.statement') },
        { id: 'txns', label: t('nav.transactions') },
        { id: 'holds', label: `${t('acc.holds')} (${x.holds.filter((h: any) => h.status === 'ACTIVE').length})` },
        { id: 'history', label: t('acc.statusHistory') },
      ]} />
      {tab === 'statement' && <Statement accountId={x.id} accountNo={x.account_no} />}
      {tab === 'txns' && <AccountTxns accountId={x.id} />}
      {tab === 'holds' && (
        <Card>
          <DataTable rows={x.holds} cols={[
            { key: 'type', header: t('c.type'), render: (r) => r.hold_type },
            { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
            { key: 'reason', header: t('c.reason'), render: (r) => r.reason },
            { key: 'ref', header: t('c.reference'), render: (r) => r.reference ?? '—' },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'd', header: t('c.created'), render: (r) => dateTime(r.created_at) },
            { key: 'a', header: '', render: (r) => r.status === 'ACTIVE' && can('holds.manage') && <Button size="sm" variant="secondary" loading={release.isPending} onClick={() => release.mutate(r.id)}>{t('acc.release')}</Button> },
          ]} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <DataTable rows={x.status_history} cols={[
            { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
            { key: 'f', header: t('acc.from'), render: (r) => <StatusBadge status={r.from_status} /> },
            { key: 't', header: t('acc.to'), render: (r) => <StatusBadge status={r.to_status} /> },
            { key: 'r', header: t('c.reason'), render: (r) => r.reason },
          ]} />
        </Card>
      )}
      <StatusModal open={statusOpen} onClose={() => setStatusOpen(false)} account={x} />
      <HoldModal open={holdOpen} onClose={() => setHoldOpen(false)} accountId={x.id} />
    </div>
  );
}

function StatusModal({ open, onClose, account }: { open: boolean; onClose: () => void; account: any }) {
  const { t } = useI18n();
  const [status, setStatus] = useState('FROZEN');
  const [reason, setReason] = useState('');
  const m = useAction(() => api.post(`/accounts/${account.id}/status`, { status, reason }), { success: t('c.saved'), onDone: onClose, silentError: true });
  return (
    <Modal open={open} onClose={onClose} title={t('acc.changeStatus')}>
      <div className="space-y-3">
        <Field label={t('c.status')} required>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            {['ACTIVE', 'DORMANT', 'FROZEN'].filter((s) => s !== account.status).map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('c.reason')} required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

function HoldModal({ open, onClose, accountId }: { open: boolean; onClose: () => void; accountId: number }) {
  const { t } = useI18n();
  const [v, setV] = useState({ holdType: 'HOLD', amount: '', reason: '', reference: '' });
  const m = useAction(() => api.post(`/accounts/${accountId}/holds`, { ...v, reference: v.reference || undefined }), { success: t('c.saved'), onDone: () => { onClose(); setV({ holdType: 'HOLD', amount: '', reason: '', reference: '' }); }, silentError: true });
  return (
    <Modal open={open} onClose={onClose} title={t('acc.addHold')}>
      <div className="space-y-3">
        <Field label={t('c.type')}><Select value={v.holdType} onChange={(e) => setV({ ...v, holdType: e.target.value })}><option value="HOLD">{t('acc.hold')}</option><option value="LIEN">{t('acc.lien')}</option></Select></Field>
        <MoneyField label={t('c.amount')} value={v.amount} onChange={(amount) => setV({ ...v, amount })} />
        <Field label={t('c.reason')} required><Input value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></Field>
        <Field label={t('c.reference')}><Input value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} maxLength={40} /></Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!isMoney(v.amount) || v.reason.trim().length < 3} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

export function Statement({ accountId, accountNo }: { accountId: number; accountNo: string }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [from, setFrom] = useState(daysAgoIso(90));
  const [to, setTo] = useState(todayIso());
  const s = useGet<any>(`/accounts/${accountId}/statement`, { from, to });
  const [dl, setDl] = useState(false);
  const pdf = async () => {
    setDl(true);
    try { await api.download(`/reports/accounts/${accountId}/statement.pdf`, `statement-${accountNo}-${from}-${to}.pdf`, { from, to, lang }); } catch (e) { toast.err(e); } finally { setDl(false); }
  };
  return (
    <Card
      className="print-area"
      title={t('acc.statement')}
      actions={<div className="flex flex-wrap items-end gap-2 print:hidden">
        <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <Input type="date" value={to} min={from} max={todayIso()} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" />{t('c.print')}</Button>
        <Button size="sm" variant="secondary" onClick={pdf} loading={dl}><Download className="h-3.5 w-3.5" />PDF</Button>
      </div>}
    >
      {s.error ? <ErrorBox error={s.error} /> : !s.data ? <Spinner /> : (
        <>
          <div className="mb-3 hidden text-sm print:block">
            <b>{s.data.customer.full_name}</b> ({s.data.customer.customer_no}) · {s.data.account.accountNo} · {lang === 'mr' ? s.data.account.productNameMr : s.data.account.productName}
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div><div className="text-xs text-slate-500">{t('acc.opening')} ({date(s.data.from)})</div><div className="font-semibold">{inr(s.data.openingBalance)}</div></div>
            <div><div className="text-xs text-slate-500">{t('acc.totalDebit')}</div><div className="font-semibold">{inr(s.data.totalDebit)}</div></div>
            <div><div className="text-xs text-slate-500">{t('acc.totalCredit')}</div><div className="font-semibold">{inr(s.data.totalCredit)}</div></div>
            <div><div className="text-xs text-slate-500">{t('acc.closing')} ({date(s.data.to)})</div><div className="font-semibold">{inr(s.data.closingBalance)}</div></div>
          </div>
          <DataTable dense rows={s.data.entries} rowKey={(r) => r.entryNo + r.txnNo} cols={[
            { key: 'd', header: t('c.date'), render: (r) => date(r.date) },
            { key: 'txn', header: t('c.txnNo'), className: 'font-mono text-xs', render: (r) => r.txnNo ?? r.entryNo },
            { key: 'n', header: t('c.narration'), render: (r) => <div><div>{r.narration}</div><div className="text-xs text-slate-500">{t(`txn.${r.txnType}`)} · {r.channel}</div></div> },
            { key: 'dr', header: t('acc.debit'), align: 'right', render: (r) => (r.debit !== '0.00' ? inr(r.debit) : '') },
            { key: 'cr', header: t('acc.credit'), align: 'right', render: (r) => (r.credit !== '0.00' ? inr(r.credit) : '') },
            { key: 'b', header: t('c.balance'), align: 'right', render: (r) => <span className="font-medium">{inr(r.balance)}</span> },
          ]} />
        </>
      )}
    </Card>
  );
}

function AccountTxns({ accountId }: { accountId: number }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const list = useList<any>('/transactions', { accountId });
  return (
    <Card>
      <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/transactions/${r.id}`)} cols={[
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.posted_at ?? r.created_at) },
        { key: 'no', header: t('c.txnNo'), className: 'font-mono text-xs', render: (r) => r.txn_no },
        { key: 'type', header: t('c.type'), render: (r) => t(`txn.${r.txn_type}`) },
        { key: 'ch', header: t('c.channel'), render: (r) => r.channel },
        { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
        { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
      ]} />
    </Card>
  );
}
