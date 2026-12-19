import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Receipt, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr } from '@/lib/format';
import { Button, Card, ErrorBox, Input, KV, Notice, PageHeader, Select, Spinner, StatusBadge } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, CommentModal, ReceiptModal } from '@/components/domain';

export const TXN_TYPES = ['CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'TRANSFER', 'FD_FUNDING', 'FD_CLOSURE', 'RD_INSTALLMENT', 'RD_CLOSURE', 'DD_COLLECTION', 'DD_CLOSURE', 'CHIT_INSTALLMENT', 'CHIT_PRIZE_PAYOUT', 'LOAN_DISBURSEMENT', 'LOAN_REPAYMENT', 'LOAN_FORECLOSURE', 'ONLINE_DEPOSIT', 'ONLINE_WITHDRAWAL', 'INTEREST_CREDIT', 'CASH_DIFFERENCE', 'REVERSAL'];

export function TransactionsPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', type: '', status: '', channel: '', from: '', to: '', mine: '' });
  const list = useList<any>('/transactions', effective);
  return (
    <div>
      <PageHeader title={t('nav.transactions')} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} placeholder={t('txn.searchHint')} />
          <Select className="w-48" value={f.type} onChange={(e) => set('type', e.target.value)}>
            <option value="">{t('c.type')}: {t('c.all')}</option>
            {TXN_TYPES.map((s) => <option key={s} value={s}>{t(`txn.${s}`)}</option>)}
          </Select>
          <Select className="w-36" value={f.channel} onChange={(e) => set('channel', e.target.value)}>
            <option value="">{t('c.channel')}: {t('c.all')}</option>
            {['CASH', 'ONLINE', 'TRANSFER', 'SYSTEM'].map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['POSTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVERSED', 'FAILED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          <Input type="date" className="w-40" value={f.from} onChange={(e) => set('from', e.target.value)} aria-label={t('c.from')} />
          <Input type="date" className="w-40" value={f.to} onChange={(e) => set('to', e.target.value)} aria-label={t('c.to')} />
          <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={f.mine === 'true'} onChange={(e) => set('mine', e.target.checked ? 'true' : '')} />{t('c.mineOnly')}</label>
        </FilterBar>
        <DataTable
          rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage}
          onRowClick={(r) => nav(`/transactions/${r.id}`)}
          cols={[
            { key: 'd', header: t('c.date'), render: (r) => <div><div>{date(r.business_date)}</div><div className="text-xs text-slate-500">{dateTime(r.posted_at ?? r.created_at).split(', ')[1]}</div></div> },
            { key: 'no', header: t('c.txnNo'), className: 'font-mono text-xs', render: (r) => r.txn_no },
            { key: 'type', header: t('c.type'), render: (r) => t(`txn.${r.txn_type}`) },
            { key: 'acc', header: t('c.account'), render: (r) => r.account ? <div><div className="font-mono text-xs">{r.account.account_no}</div><div className="text-xs text-slate-500">{r.account.customer?.full_name}</div></div> : '—' },
            { key: 'ch', header: t('c.channel'), render: (r) => r.channel },
            { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => <span className="font-medium">{inr(r.amount)}</span> },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'by', header: t('c.by'), render: (r) => r.initiator?.employee?.full_name ?? r.initiator?.username ?? '—' },
          ]}
        />
      </Card>
    </div>
  );
}

export function TransactionDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const [receipt, setReceipt] = useState(false);
  const [rev, setRev] = useState(false);
  const q = useGet<any>(`/transactions/${id}`);
  const m = useAction((reason: string) => api.post(`/transactions/${id}/reversal-request`, { reason }), { success: t('txn.reversalRequested'), onDone: () => setRev(false), silentError: true });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const je = x.journal_entry;
  return (
    <div>
      <BackLink to="/transactions" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.txn_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={`${t(`txn.${x.txn_type}`)} · ${x.channel} · ${date(x.business_date)}`}
        actions={<>
          {x.status === 'POSTED' && <Button variant="secondary" onClick={() => setReceipt(true)}><Receipt className="h-4 w-4" />{t('c.receipt')}</Button>}
          {x.status === 'POSTED' && !x.reversed_by && x.txn_type !== 'REVERSAL' && can('transactions.reverse') && <Button variant="danger" onClick={() => setRev(true)}><Undo2 className="h-4 w-4" />{t('txn.requestReversal')}</Button>}
        </>}
      />
      {x.reversed_by && <div className="mb-4"><Notice kind="warn">{t('txn.reversedBy')} <Link className="underline" to={`/transactions/${x.reversed_by.id}`}>{x.reversed_by.txn_no}</Link></Notice></div>}
      {x.reversal_of && <div className="mb-4"><Notice>{t('txn.reversalOf')} <Link className="underline" to={`/transactions/${x.reversal_of.id}`}>{x.reversal_of.txn_no}</Link></Notice></div>}
      {x.failure_reason && <div className="mb-4"><Notice kind="warn">{x.failure_reason}</Notice></div>}
      <div className="space-y-5">
        <Card title={t('c.details')}>
          <KV items={[
            [t('c.amount'), <span className="text-lg">{inr(x.amount)}</span>],
            [t('c.account'), x.account ? <Link className="font-mono text-brand-700 hover:underline" to={`/accounts/${x.account.id}`}>{x.account.account_no}</Link> : '—'],
            [t('c.customer'), x.account?.customer ? <Link className="text-brand-700 hover:underline" to={`/customers/${x.account.customer.id}`}>{x.account.customer.full_name} ({x.account.customer.customer_no})</Link> : '—'],
            [t('txn.counterAccount'), x.counter_account?.account_no ?? '—'],
            [t('c.narration'), x.narration],
            [t('c.reference'), x.reference],
            [t('c.receiptNo'), x.receipt_no],
            [t('txn.postedAt'), dateTime(x.posted_at)],
            [t('txn.initiatedBy'), x.initiator?.employee?.full_name ?? x.initiator?.username],
            [t('cash.counter'), x.cash_session ? `${x.cash_session.cash_register?.name} (#${x.cash_session.id})` : '—'],
            [t('nav.approvals'), x.approval_request_id ? <Link className="text-brand-700 hover:underline" to={`/approvals/${x.approval_request_id}`}>#{x.approval_request_id}</Link> : '—'],
            [t('txn.idempotency'), <span className="font-mono text-xs">{x.idempotency_key}</span>],
          ]} />
        </Card>
        {je && (
          <Card title={`${t('txn.journal')} · ${je.entry_no}`} actions={<span className="text-xs text-slate-500">{t('txn.immutable')}</span>}>
            <DataTable dense rows={je.lines} cols={[
              { key: 'n', header: '#', render: (r) => r.line_no },
              { key: 'gl', header: t('ledger.account'), render: (r) => r.ledger_account ? `${r.ledger_account.code} · ${tn(r.ledger_account)}` : '—' },
              { key: 'sub', header: t('txn.subledger'), render: (r) => r.account?.account_no ?? '—' },
              { key: 'dr', header: t('acc.debit'), align: 'right', render: (r) => (r.debit !== '0' ? inr(r.debit) : '') },
              { key: 'cr', header: t('acc.credit'), align: 'right', render: (r) => (r.credit !== '0' ? inr(r.credit) : '') },
            ]} footer={<tr><td colSpan={3} className="px-3 py-1.5 text-right text-xs uppercase text-slate-500">{t('c.total')}</td><td className="px-3 py-1.5 text-right tabular-nums">{inr(je.total_debit)}</td><td className="px-3 py-1.5 text-right tabular-nums">{inr(je.total_credit)}</td></tr>} />
          </Card>
        )}
      </div>
      <ReceiptModal txnId={receipt ? x.id : null} onClose={() => setReceipt(false)} />
      <CommentModal open={rev} title={t('txn.requestReversal')} variant="danger" required minLength={5} label={t('c.reason')} onClose={() => setRev(false)} busy={m.isPending} error={m.error} onSubmit={(c) => m.mutate(c)}>
        <Notice kind="warn">{t('txn.reversalNote')}</Notice>
      </CommentModal>
    </div>
  );
}
