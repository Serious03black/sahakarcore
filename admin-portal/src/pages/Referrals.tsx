import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Play } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useList } from '@/lib/hooks';
import { dateTime, inr, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, StatusBadge, Tabs } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { CommentModal } from '@/components/domain';

const lastMonth = () => {
  const [y, m] = todayIso().slice(0, 7).split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

const STAFF_COMM_ROLES = ['TELECALLER', 'SALES_EXECUTIVE', 'SALES_TEAM_LEADER', 'CASHIER', 'MANAGER', 'SUPER_ADMIN'] as const;

/** Staff view of customer referral commissions and yearly staff FD sourcing commissions. */
export function ReferralCommissionsPage() {
  const { t } = useI18n();
  const { can, canAny } = useAuth();
  const canCustomer = can('referrals.read');
  const canStaff = can('staff_commissions.read');
  const canRun = canAny('referrals.manage', 'staff_commissions.manage');
  const [tab, setTab] = useState<'customer' | 'staff'>(canCustomer ? 'customer' : 'staff');
  const [run, setRun] = useState(false);
  const [runType, setRunType] = useState<'ALL' | 'FD' | 'CHIT' | 'STAFF_FD'>(can('referrals.manage') ? 'ALL' : 'STAFF_FD');
  const [period, setPeriod] = useState(lastMonth());

  const m = useAction(() => api.post('/referrals/run', { period, type: runType }), {
    silentError: true,
    success: (r: any) => (runType === 'STAFF_FD' ? t('ref.staffRunDone', { created: r.created ?? 0 }) : t('ref.runDone', { created: r.created ?? 0, credited: r.credited ?? 0 })),
    onDone: () => setRun(false),
  });

  const tabs: { id: 'customer' | 'staff'; label: string }[] = [
    ...(canCustomer ? [{ id: 'customer' as const, label: t('ref.customerTab') }] : []),
    ...(canStaff ? [{ id: 'staff' as const, label: t('ref.staffTab') }] : []),
  ];

  return (
    <div>
      <PageHeader
        title={t('ref.commissions')}
        subtitle={tab === 'staff' ? t('ref.staffHelp') : t('ref.commissionsHelp')}
        actions={canRun && <Button variant="secondary" onClick={() => setRun(true)}><Play className="h-4 w-4" />{t('ref.run')}</Button>}
      />
      {tabs.length > 1 && <Tabs value={tab} onChange={setTab} tabs={tabs} />}
      {tab === 'customer' && canCustomer && <CustomerReferralsTab />}
      {tab === 'staff' && canStaff && <StaffFdCommissionsTab />}

      <Modal open={run} onClose={() => setRun(false)} title={t('ref.run')}>
        <div className="space-y-3">
          <Notice>{t('ref.runHelp')}</Notice>
          {can('referrals.manage') && (
            <Field label={t('ref.calcType')}>
              <Select value={runType} onChange={(e) => setRunType(e.target.value as any)}>
                <option value="ALL">{t('ref.type.ALL')}</option>
                <option value="FD">{t('ref.type.FD')}</option>
                <option value="CHIT">{t('ref.type.CHIT')}</option>
                {can('staff_commissions.manage') && <option value="STAFF_FD">{t('ref.type.STAFF_FD')}</option>}
              </Select>
            </Field>
          )}
          {(runType === 'ALL' || runType === 'CHIT') && (
            <Field label={t('sales.month')} required><Input type="month" value={period} max={lastMonth()} onChange={(e) => setPeriod(e.target.value)} /></Field>
          )}
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRun(false)}>{t('c.cancel')}</Button>
            <Button loading={m.isPending} disabled={(runType === 'ALL' || runType === 'CHIT') && !/^\d{4}-\d{2}$/.test(period)} onClick={() => m.mutate()}>{t('ref.run')}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function CustomerReferralsTab() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const { f, set, effective } = useFilters({ search: '', period: '', sourceType: '', status: '', referrerId: params.get('referrerId') ?? '' });
  const list = useList<any>('/referrals/commissions', { ...effective, period: effective.period || undefined, sourceType: effective.sourceType || undefined });
  const total = (list.data?.meta as any)?.totalAmount;
  return (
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
  );
}

function StaffFdCommissionsTab() {
  const { t } = useI18n();
  const { can } = useAuth();
  const canManage = can('staff_commissions.manage');
  const { f, set, effective } = useFilters({ search: '', period: '', roleCode: '', status: '' });
  const list = useList<any>('/referrals/staff-commissions', { ...effective, period: effective.period || undefined, roleCode: effective.roleCode || undefined });
  const [paying, setPaying] = useState<any>(null);
  const payM = useAction(({ id, note }: { id: number; note?: string }) => api.post(`/referrals/staff-commissions/${id}/pay`, { note: note || undefined }), {
    success: t('ref.paidDone'),
    silentError: true,
    onDone: () => setPaying(null),
  });
  const total = (list.data?.meta as any)?.totalAmount;
  return (
    <Card>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        <Input type="month" className="w-40" value={f.period} onChange={(e) => set('period', e.target.value)} aria-label={t('sales.month')} />
        {canManage && (
          <Select className="w-48" value={f.roleCode} onChange={(e) => set('roleCode', e.target.value)}>
            <option value="">{t('emp.roles')}: {t('c.all')}</option>
            {STAFF_COMM_ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
          </Select>
        )}
        <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">{t('c.status')}: {t('c.all')}</option>
          {['ACCRUED', 'PAID'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
        </Select>
        {total !== undefined && <span className="ml-auto text-sm text-slate-600">{t('c.total')}: <b className="tabular-nums">{inr(total)}</b></span>}
      </FilterBar>
      <DataTable
        rows={list.rows}
        meta={list.meta}
        error={list.error}
        loading={list.isFetching}
        onPage={list.setPage}
        empty={t('ref.staffNone')}
        cols={[
          { key: 'p', header: t('sales.month'), render: (r) => <span className="font-mono text-xs">{r.period}</span> },
          { key: 'y', header: t('ref.fdYear'), render: (r) => `Y${r.fd_year}` },
          { key: 'e', header: t('emp.employee'), render: (r) => <div><div className="font-medium">{r.employee.full_name}</div><div className="font-mono text-xs text-slate-500">{r.employee.employee_code}</div></div> },
          { key: 'rl', header: t('emp.roles'), render: (r) => t(`role.${r.role_code}`) },
          { key: 'fd', header: t('p.FD'), render: (r) => <div><span className="font-mono text-xs">{r.fd_account.account.account_no}</span><div className="text-xs text-slate-500">{r.fd_account.account.customer.full_name}</div></div> },
          { key: 'pr', header: t('fd.principal'), align: 'right', render: (r) => inr(r.principal) },
          { key: 'rt', header: t('c.rate'), align: 'right', render: (r) => `${r.rate_percent}%` },
          { key: 'am', header: t('ref.commission'), align: 'right', render: (r) => <b>{inr(r.amount)}</b> },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'pa', header: t('c.remarks'), render: (r) => r.paid_at ? <div><div className="text-xs">{dateTime(r.paid_at)}</div>{r.payment_note && <div className="text-xs text-slate-500">{r.payment_note}</div>}</div> : '—' },
          {
            key: 'x',
            header: '',
            render: (r) => canManage && r.status === 'ACCRUED' && (
              <Button size="sm" variant="secondary" onClick={() => setPaying(r)}><CheckCircle2 className="h-3.5 w-3.5" />{t('ref.markPaid')}</Button>
            ),
          },
        ]}
      />
      <CommentModal
        open={!!paying}
        title={t('ref.markPaidTitle')}
        label={t('c.remarks')}
        onClose={() => setPaying(null)}
        busy={payM.isPending}
        error={payM.error}
        onSubmit={(note) => payM.mutate({ id: paying!.id, note })}
      >
        {paying && (
          <Notice>
            <b>{paying.employee.full_name}</b> ({t(`role.${paying.role_code}`)}) · Y{paying.fd_year} · <b>{inr(paying.amount)}</b>
          </Notice>
        )}
      </CommentModal>
    </Card>
  );
}
