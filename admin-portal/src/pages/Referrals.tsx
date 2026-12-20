import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Play } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useList } from '@/lib/hooks';
import { dateTime, inr, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, StatusBadge } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';

const lastMonth = () => {
  const [y, m] = todayIso().slice(0, 7).split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/** Staff view of customer referral commissions (credited monthly to the referrer's savings account). */
export function ReferralCommissionsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const { f, set, effective } = useFilters({ search: '', period: '', sourceType: '', status: '', referrerId: params.get('referrerId') ?? '' });
  const list = useList<any>('/referrals/commissions', { ...effective, period: effective.period || undefined, sourceType: effective.sourceType || undefined });
  const [run, setRun] = useState(false);
  const [period, setPeriod] = useState(lastMonth());
  const m = useAction(() => api.post('/referrals/run', { period }), {
    silentError: true,
    success: (r: any) => t('ref.runDone', { created: r.created ?? 0, credited: r.credited ?? 0 }),
    onDone: () => setRun(false),
  });
  const total = (list.data?.meta as any)?.totalAmount;
  return (
    <div>
      <PageHeader
        title={t('ref.commissions')}
        subtitle={t('ref.commissionsHelp')}
        actions={can('referrals.manage') && <Button variant="secondary" onClick={() => setRun(true)}><Play className="h-4 w-4" />{t('ref.run')}</Button>}
      />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Input type="month" className="w-40" value={f.period} max={lastMonth()} onChange={(e) => set('period', e.target.value)} aria-label={t('sales.month')} />
          <Select className="w-36" value={f.sourceType} onChange={(e) => set('sourceType', e.target.value)}>
            <option value="">{t('c.type')}: {t('c.all')}</option>
            <option value="FD">{t('p.FD')}</option>
            <option value="CHIT">{t('p.CHIT_FUND')}</option>
          </Select>
          <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['CREDITED', 'PENDING_ACCOUNT'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          {f.referrerId && <Button variant="ghost" size="sm" onClick={() => set('referrerId', '')}>{t('ref.clearReferrer')} ✕</Button>}
          {total !== undefined && <span className="ml-auto text-sm text-slate-600">{t('c.total')}: <b className="tabular-nums">{inr(total)}</b></span>}
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} empty={t('ref.none')} cols={[
          { key: 'p', header: t('sales.month'), render: (r) => <span className="font-mono text-xs">{r.period}</span> },
          { key: 'src', header: t('c.type'), render: (r) => r.source_type === 'FD' ? <span>{t('p.FD')} <span className="text-xs text-slate-500">Y{r.fd_year}</span></span> : t('p.CHIT_FUND') },
          { key: 'r', header: t('ref.referrer'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/customers/${r.referrer.id}`}>{r.referrer.full_name} <span className="text-xs text-slate-500">{r.referrer.customer_no}</span></Link> },
          { key: 'd', header: t('ref.referredCustomer'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/customers/${r.referred.id}`}>{r.referred.full_name} <span className="text-xs text-slate-500">{r.referred.customer_no}</span></Link> },
          { key: 'b', header: t('ref.base'), align: 'right', render: (r) => inr(r.base_amount) },
          { key: 'rt', header: t('c.rate'), align: 'right', render: (r) => `${r.rate_percent}%` },
          { key: 'a', header: t('ref.commission'), align: 'right', render: (r) => <b>{inr(r.amount)}</b> },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'ac', header: t('c.account'), render: (r) => r.credited_account?.account_no ?? '—' },
          { key: 'tx', header: t('c.txnNo'), render: (r) => (r.transaction ? <Link className="font-mono text-xs text-brand-700 hover:underline" to={`/transactions/${r.transaction.id}`}>{r.transaction.txn_no}</Link> : '—') },
          { key: 'at', header: t('ref.creditedAt'), render: (r) => (r.credited_at ? dateTime(r.credited_at) : '—') },
        ]} />
      </Card>
      <Modal open={run} onClose={() => setRun(false)} title={t('ref.run')}>
        <div className="space-y-3">
          <Notice>{t('ref.runHelp')}</Notice>
          <Field label={t('sales.month')} required><Input type="month" value={period} max={lastMonth()} onChange={(e) => setPeriod(e.target.value)} /></Field>
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setRun(false)}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!/^\d{4}-\d{2}$/.test(period)} onClick={() => m.mutate()}>{t('ref.run')}</Button></div>
        </div>
      </Modal>
    </div>
  );
}
