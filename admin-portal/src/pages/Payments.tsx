import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { dateTime, inr, isMoney } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, StatusBadge } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, CommentModal, MoneyField } from '@/components/domain';

const STATUSES = ['INITIATED', 'PENDING', 'SUCCESS', 'FAILED', 'EXPIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PROCESSED', 'REFUND_PENDING', 'REFUNDED'];

export function PaymentsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const [settle, setSettle] = useState(false);
  const { f, set, effective } = useFilters({ search: '', direction: '', status: '' });
  const list = useList<any>('/payments', effective);
  const rec = useAction(() => api.post('/payments/reconcile'), { success: (r: any) => `${t('pay.reconciled')}: ${t(`s.${r.status}`)} (${r.mismatch_count ?? 0})` });
  return (
    <div>
      <PageHeader title={t('nav.payments')} subtitle={t('pay.help')} actions={can('payments.manage') && <>
        <Button variant="secondary" loading={rec.isPending} onClick={() => rec.mutate()}><RefreshCw className="h-4 w-4" />{t('pay.reconcile')}</Button>
        <Button variant="secondary" onClick={() => setSettle(true)}>{t('pay.recordSettlement')}</Button>
      </>} />
      <Notice>{t('pay.sandboxNote')}</Notice>
      <Card className="mt-4">
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-40" value={f.direction} onChange={(e) => set('direction', e.target.value)}>
            <option value="">{t('pay.direction')}: {t('c.all')}</option>
            <option value="DEPOSIT">{t('pay.DEPOSIT')}</option>
            <option value="WITHDRAWAL">{t('pay.WITHDRAWAL')}</option>
          </Select>
          <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/payments/${r.id}`)} cols={[
          { key: 'no', header: t('c.no'), className: 'font-mono text-xs', render: (r) => r.request_no },
          { key: 'd', header: t('pay.direction'), render: (r) => t(`pay.${r.direction}`) },
          { key: 'c', header: t('c.customer'), render: (r) => `${r.customer.full_name} (${r.customer.customer_no})` },
          { key: 'a', header: t('c.account'), className: 'font-mono text-xs', render: (r) => r.account.account_no },
          { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
          { key: 'p', header: t('pay.provider'), render: (r) => r.provider },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'dt', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        ]} />
      </Card>
      <Settlement open={settle} onClose={() => setSettle(false)} />
    </div>
  );
}

function Settlement({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const m = useAction(() => api.post('/payments/settlements', { amount, reference, idempotencyKey: key }), { success: t('c.saved'), silentError: true, onDone: () => { setKey(newIdempotencyKey()); setAmount(''); setReference(''); onClose(); } });
  return (
    <Modal open={open} onClose={onClose} title={t('pay.recordSettlement')}>
      <div className="space-y-3">
        <Notice>{t('pay.settlementHelp')}</Notice>
        <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} />
        <Field label={t('pay.bankReference')} required><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} /></Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!isMoney(amount) || reference.trim().length < 4} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

export function PaymentDetailPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const { can } = useAuth();
  const q = useGet<any>(`/payments/${id}`);
  const [payout, setPayout] = useState(false);
  const [refund, setRefund] = useState(false);
  const [ref, setRef] = useState('');
  const po = useAction(() => api.post(`/payments/${id}/payout-complete`, { payoutReference: ref }), { success: t('pay.payoutDone'), silentError: true, onDone: () => setPayout(false) });
  const rf = useAction((reason: string) => api.post(`/payments/${id}/refund`, { reason }), { success: t('pay.refunded'), silentError: true, onDone: () => setRefund(false) });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  return (
    <div>
      <BackLink to="/payments" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.request_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={`${t(`pay.${x.direction}`)} · ${x.provider}`}
        actions={can('payments.manage') && <>
          {x.direction === 'WITHDRAWAL' && x.status === 'APPROVED' && <Button onClick={() => setPayout(true)}>{t('pay.markPayout')}</Button>}
          {x.direction === 'DEPOSIT' && x.status === 'SUCCESS' && <Button variant="danger" onClick={() => setRefund(true)}>{t('pay.refund')}</Button>}
        </>}
      />
      <div className="space-y-5">
        <Card title={t('c.details')}>
          <KV items={[
            [t('c.amount'), <span className="text-lg">{inr(x.amount)}</span>],
            [t('c.customer'), `${x.customer.full_name} (${x.customer.customer_no})`],
            [t('c.account'), x.account.account_no],
            [t('pay.providerOrder'), x.provider_order_id ?? '—'],
            [t('pay.beneficiary'), x.beneficiary_name ? `${x.beneficiary_name} · ${x.beneficiary_account} · ${x.beneficiary_ifsc}` : '—'],
            [t('pay.payoutRef'), x.payout_reference ?? '—'],
            [t('c.txnNo'), x.transaction_id ? <Link className="text-brand-700 hover:underline" to={`/transactions/${x.transaction_id}`}>#{x.transaction_id}</Link> : '—'],
            [t('nav.approvals'), x.approval_request_id ? <Link className="text-brand-700 hover:underline" to={`/approvals/${x.approval_request_id}`}>#{x.approval_request_id}</Link> : '—'],
            [t('pay.expires'), dateTime(x.expires_at)],
            [t('c.created'), dateTime(x.created_at)],
            [t('c.reason'), x.failure_reason ?? '—'],
          ]} />
        </Card>
        <Card title={t('pay.gatewayEvents')}>
          <DataTable dense rows={x.gateway_events ?? []} cols={[
            { key: 'r', header: t('c.date'), render: (r) => dateTime(r.received_at) },
            { key: 'e', header: t('pay.event'), render: (r) => r.event_type },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'a', header: t('c.amount'), align: 'right', render: (r) => (r.amount ? inr(r.amount) : '—') },
            { key: 'v', header: t('pay.signature'), render: (r) => (r.signature_verified ? <StatusBadge status="VERIFIED" /> : <StatusBadge status="REJECTED" />) },
            { key: 'p', header: t('pay.processed'), render: (r) => (r.processed ? t('c.yes') : t('c.no')) },
            { key: 'id', header: t('pay.eventId'), className: 'font-mono text-xs', render: (r) => r.provider_event_id },
          ]} />
          <p className="mt-2 text-xs text-slate-500">{t('pay.unverifiedNote')}</p>
        </Card>
      </div>
      <Modal open={payout} onClose={() => setPayout(false)} title={t('pay.markPayout')}>
        <div className="space-y-3">
          <Notice kind="warn">{t('pay.payoutHelp')}</Notice>
          <Field label={t('pay.payoutRef')} required><Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} /></Field>
          {po.error ? <ErrorBox error={po.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setPayout(false)}>{t('c.cancel')}</Button><Button loading={po.isPending} disabled={ref.trim().length < 4} onClick={() => po.mutate()}>{t('c.confirm')}</Button></div>
        </div>
      </Modal>
      <CommentModal open={refund} title={t('pay.refund')} variant="danger" required minLength={5} label={t('c.reason')} onClose={() => setRefund(false)} busy={rf.isPending} error={rf.error} onSubmit={(c) => rf.mutate(c)} />
    </div>
  );
}
