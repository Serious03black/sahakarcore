import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, Banknote, CalendarClock, ClipboardList, Landmark, UserPlus, Users, Wallet } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useGet } from '@/lib/hooks';
import { date, dateTime, inr, todayIso } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Notice, PageHeader, Spinner, Stat, StatusBadge, Tabs } from '@/components/ui';
import { Leaderboard } from './Sales';
import { DataTable } from '@/components/DataTable';

// Validated categorical slots (dataviz reference palette, light mode), fixed order.
const S1 = '#257de0';
const S2 = '#f47230';
const S3 = '#00b894';
const GRID = '#e2e8f0';
const AXIS = '#64748b';

type Kind = 'ceo' | 'manager' | 'csa' | 'cashier' | 'fd-rd' | 'sales-lead' | 'sales';
const ROLE_DASH: [string, Kind][] = [
  ['SUPER_ADMIN', 'ceo'], ['MANAGER', 'manager'], ['ACCOUNTANT', 'manager'], ['CUSTOMER_SERVICE_ASSOCIATE', 'csa'], ['CASHIER', 'cashier'], ['FD_RD_OPERATOR', 'fd-rd'], ['SALES_TEAM_LEADER', 'sales-lead'], ['SALES_EXECUTIVE', 'sales'],
];

/** Money strings -> numbers only for chart geometry; every displayed value is formatted from the string. */
const num = (s: string | null | undefined) => (s ? Number(s) : 0);
const compact = (v: number) => (v >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(v));

export function DashboardPage() {
  const { me, hasRole } = useAuth();
  const { t } = useI18n();
  const kinds = ROLE_DASH.filter(([r]) => hasRole(r)).map(([, k]) => k);
  if (hasRole('SUPER_ADMIN') && !kinds.includes('manager')) kinds.push('manager');
  const [kind, setKind] = useState<Kind | undefined>(kinds[0]);
  return (
    <div>
      <PageHeader title={`${t('dash.welcome')}, ${me?.employee?.fullName ?? me?.username}`} subtitle={`${me?.employee?.designation ?? ''} · ${me?.employee?.branch ?? ''}`} />
      {kinds.length > 1 && <Tabs tabs={kinds.map((k) => ({ id: k, label: t(`dash.${k}`) }))} value={kind!} onChange={setKind} />}
      {!kind ? <Notice>{t('dash.none')}</Notice> : kind === 'ceo' ? <CeoDash /> : kind === 'manager' ? <ManagerDash /> : kind === 'csa' ? <CsaDash /> : kind === 'cashier' ? <CashierDash /> : kind === 'fd-rd' ? <FdRdDash /> : kind === 'sales-lead' ? <SalesDash leader /> : <SalesDash />}
    </div>
  );
}

function useDash(kind: Kind) {
  return useGet<any>(`/reports/dashboard/${kind}`, undefined, { refetchInterval: 120_000 });
}

function SeriesChart({ series }: { series: any[] }) {
  const { t } = useI18n();
  const data = series.map((s) => ({ date: s.date.slice(5), [t('dash.deposits')]: num(s.deposits), [t('dash.withdrawals')]: num(s.withdrawals), [t('dash.online')]: num(s.online) }));
  return (
    <div className="h-64">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tick={{ fontSize: 11, fill: AXIS }} tickFormatter={compact} tickLine={false} axisLine={false} width={48} />
          <Tooltip formatter={(v: number) => inr(v.toFixed(2))} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey={t('dash.deposits')} stroke={S1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
          <Line type="monotone" dataKey={t('dash.withdrawals')} stroke={S2} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
          <Line type="monotone" dataKey={t('dash.online')} stroke={S3} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function TodayTable({ rows }: { rows: any[] }) {
  const { t } = useI18n();
  return (
    <DataTable
      dense
      rows={rows}
      rowKey={(r) => `${r.type}-${r.channel}`}
      cols={[
        { key: 'type', header: t('c.type'), render: (r) => t(`txn.${r.type}`) },
        { key: 'channel', header: t('c.channel') },
        { key: 'count', header: '#', align: 'right' },
        { key: 'amount', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
      ]}
    />
  );
}

function CountList({ rows, label }: { rows: { status?: string; role?: string; count: number }[]; label?: (r: any) => string }) {
  if (!rows?.length) return <Empty />;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {rows.map((r, i) => (
        <li key={i} className="flex items-center justify-between py-1.5">
          <span>{label ? label(r) : <StatusBadge status={r.status} />}</span>
          <span className="font-semibold tabular-nums">{r.count}</span>
        </li>
      ))}
    </ul>
  );
}

function CeoDash() {
  const { t, tp } = useI18n();
  const d = useDash('ceo');
  if (d.isLoading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} />;
  const x = d.data;
  const portfolio = x.portfolio.map((p: any) => ({ name: tp(p.product), [t('c.balance')]: num(p.balance), accounts: p.accounts, raw: p.balance }));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('dash.customers')} value={x.totals.customers} icon={<Users className="h-4 w-4" />} />
        <Stat label={t('dash.activeAccounts')} value={x.totals.activeAccounts} icon={<Wallet className="h-4 w-4" />} />
        <Stat label={t('dash.totalDeposits')} value={inr(x.totals.totalDeposits)} icon={<Landmark className="h-4 w-4" />} />
        <Stat label={t('dash.loanOutstanding')} value={inr(x.totals.loanOutstanding)} sub={`${x.loans.activeLoans} ${t('dash.activeLoans')} · ${x.loans.overdueLoans} ${t('dash.overdue')}`} />
        <Stat label={t('dash.rejected30')} value={x.totals.rejectedApplications30d} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={t('dash.flow15')} className="lg:col-span-2"><SeriesChart series={x.series} /></Card>
        <Card title={t('dash.pendingApprovals')} actions={<Link className="text-xs text-brand-700 hover:underline" to="/approvals">{t('c.view')}</Link>}>
          <CountList rows={x.pendingApprovals} label={(r) => t(`role.${r.role}`)} />
          <div className="mt-4 text-xs font-medium uppercase text-slate-500">{t('dash.pendingApplications')}</div>
          <CountList rows={x.pendingApplications} />
        </Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.portfolio')}>
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={portfolio} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: AXIS }} tickFormatter={compact} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: AXIS }} width={110} axisLine={false} tickLine={false} />
                <Tooltip formatter={(_v: number, _n, p: any) => [`${inr(p.payload.raw)} · ${p.payload.accounts} ${t('c.accounts')}`, t('c.balance')]} />
                <Bar dataKey={t('c.balance')} fill={S1} radius={[0, 4, 4, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title={t('dash.today')}><TodayTable rows={x.today} /></Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.loanBuckets')}>
          <div className="grid grid-cols-4 gap-2 text-center">
            {(['current', '1', '2-3', '4+'] as const).map((b) => (
              <div key={b} className="rounded-md bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{b === 'current' ? t('dash.current') : `${b} ${t('dash.emisOverdue')}`}</div>
                <div className="text-lg font-semibold">{x.loans.buckets[b] ?? 0}</div>
              </div>
            ))}
          </div>
        </Card>
        <Card title={t('dash.employeePerformance')}>
          <DataTable dense rows={x.employeePerformance} rowKey={(r) => r.employeeId} cols={[
            { key: 'name', header: t('c.name') },
            { key: 'roles', header: t('emp.roles'), render: (r) => r.roles.map((x: string) => t(`role.${x}`)).join(', ') },
            { key: 'actions', header: t('dash.actions30'), align: 'right' },
          ]} />
        </Card>
      </div>
      <Card title={t('dash.recentAudit')} actions={<Link className="text-xs text-brand-700 hover:underline" to="/audit">{t('c.view')}</Link>}>
        <DataTable dense rows={x.recentAudit} cols={[
          { key: 'created_at', header: t('c.date'), render: (r) => dateTime(r.created_at) },
          { key: 'actor', header: t('c.by'), render: (r) => r.actor?.username ?? 'system' },
          { key: 'action', header: t('audit.action') },
          { key: 'entity', header: t('audit.entity'), render: (r) => `${r.entity_type ?? ''} ${r.entity_id ?? ''}` },
        ]} />
      </Card>
    </div>
  );
}

function ManagerDash() {
  const { t } = useI18n();
  const d = useDash('manager');
  if (d.isLoading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} />;
  const x = d.data;
  const activeEmp = x.employees.find((e: any) => e.status === 'ACTIVE')?.count ?? 0;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('dash.activeEmployees')} value={activeEmp} icon={<Users className="h-4 w-4" />} />
        <Stat label={t('dash.registrationsToday')} value={x.registrationsToday} />
        <Stat label={t('dash.fdPendingFunding')} value={x.fdPendingFunding} icon={<Landmark className="h-4 w-4" />} />
        <Stat label={t('dash.rdOverdue')} value={x.rdOverdueInstallments} icon={<CalendarClock className="h-4 w-4" />} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={t('dash.flow7')} className="lg:col-span-2"><SeriesChart series={x.series} /></Card>
        <Card title={t('dash.applicationsByStatus')} actions={<Link className="text-xs text-brand-700 hover:underline" to="/approvals">{t('nav.approvals')}</Link>}>
          <CountList rows={x.applications} />
        </Card>
      </div>
      <Card title={t('dash.cashSessions')} actions={<Link className="text-xs text-brand-700 hover:underline" to="/cashier">{t('nav.cashier')}</Link>}>
        <DataTable dense rows={x.cashSessions} cols={[
          { key: 'reg', header: t('cash.counter'), render: (r) => r.cash_register?.name },
          { key: 'cashier', header: t('cash.cashier'), render: (r) => r.cashier?.employee?.full_name ?? r.cashier?.username },
          { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'open', header: t('cash.opening'), align: 'right', render: (r) => inr(r.opening_balance) },
          { key: 'in', header: t('cash.in'), align: 'right', render: (r) => inr(r.cashIn) },
          { key: 'out', header: t('cash.out'), align: 'right', render: (r) => inr(r.cashOut) },
          { key: 'exp', header: t('cash.expected'), align: 'right', render: (r) => inr(r.expectedBalance) },
        ]} />
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.today')}><TodayTable rows={x.today} /></Card>
        <Card title={t('dash.leads')}><CountList rows={x.leads} /></Card>
      </div>
    </div>
  );
}

function CsaDash() {
  const { t } = useI18n();
  const d = useDash('csa');
  if (d.isLoading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} />;
  const x = d.data;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('dash.myCustomersMonth')} value={x.myCustomersMonth} icon={<Users className="h-4 w-4" />} />
        <Stat label={t('dash.kycPending')} value={x.kycPending} icon={<AlertTriangle className="h-4 w-4" />} />
        <Stat label={t('dash.returned')} value={x.returned.length} icon={<ClipboardList className="h-4 w-4" />} />
        <div className="flex flex-col justify-center gap-2 rounded-lg border border-dashed border-brand-300 p-3 text-sm">
          <Link className="text-brand-700 hover:underline" to="/customers/new">+ {t('cust.new')}</Link>
          <Link className="text-brand-700 hover:underline" to="/applications/new">+ {t('app.new')}</Link>
        </div>
      </div>
      {x.returned.length > 0 && (
        <Card title={t('dash.returnedForCorrection')}>
          <AppList rows={x.returned} />
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.myApplications')}><CountList rows={x.myApplications} /></Card>
        <Card title={t('dash.myRecentCustomers')}>
          <DataTable dense rows={x.recent} cols={[
            { key: 'no', header: t('c.customerNo'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/customers/${r.id}`}>{r.customer_no}</Link> },
            { key: 'name', header: t('c.name'), render: (r) => r.full_name },
            { key: 'kyc', header: 'KYC', render: (r) => <StatusBadge status={r.kyc_status} /> },
            { key: 'created', header: t('c.created'), render: (r) => date(r.created_at) },
          ]} />
        </Card>
      </div>
    </div>
  );
}

function AppList({ rows }: { rows: any[] }) {
  const { t, tn } = useI18n();
  return (
    <DataTable dense rows={rows} cols={[
      { key: 'no', header: t('c.no'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/applications/${r.id}`}>{r.application_no}</Link> },
      { key: 'customer', header: t('c.customer'), render: (r) => r.customer?.full_name ?? '—' },
      { key: 'product', header: t('c.product'), render: (r) => tn(r.account_type) },
      { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
    ]} />
  );
}

function CashierDash() {
  const { t } = useI18n();
  const d = useDash('cashier');
  if (d.isLoading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} />;
  const x = d.data;
  return (
    <div className="space-y-5">
      {x.session ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t('cash.counter')} value={x.session.cash_register?.name ?? '—'} sub={<StatusBadge status={x.session.status} />} icon={<Banknote className="h-4 w-4" />} />
          <Stat label={t('cash.opening')} value={inr(x.session.opening_balance)} />
          <Stat label={t('cash.in')} value={inr(x.session.cashIn)} />
          <Stat label={t('cash.expected')} value={inr(x.session.expectedBalance)} />
        </div>
      ) : (
        <Notice kind="warn">{t('cash.noSession')} <Link className="font-medium underline" to="/cashier">{t('cash.openSession')}</Link></Notice>
      )}
      {x.approvedWithdrawals.length > 0 && (
        <Card title={t('cash.approvedWithdrawals')} actions={<Link className="text-xs text-brand-700 hover:underline" to="/cashier">{t('nav.cashier')}</Link>}>
          <DataTable dense rows={x.approvedWithdrawals} cols={[
            { key: 'txn', header: t('c.txnNo'), render: (r) => r.txn_no },
            { key: 'acc', header: t('c.accountNo'), render: (r) => r.account?.account_no },
            { key: 'cust', header: t('c.customer'), render: (r) => r.account?.customer?.full_name },
            { key: 'amount', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
            { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.today')}><TodayTable rows={x.today} /></Card>
        <Card title={t('dash.recentTxns')}>
          <DataTable dense rows={x.recent} cols={[
            { key: 'txn', header: t('c.txnNo'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/transactions/${r.id}`}>{r.txn_no}</Link> },
            { key: 'type', header: t('c.type'), render: (r) => t(`txn.${r.txn_type}`) },
            { key: 'amount', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
            { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
      </div>
    </div>
  );
}

function FdRdDash() {
  const { t } = useI18n();
  const d = useDash('fd-rd');
  if (d.isLoading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} />;
  const x = d.data;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('dash.fdPendingFunding')} value={x.fdPendingFunding} />
        <Stat label={t('dash.fdMaturing')} value={x.fdMaturing.length} />
        <Stat label={t('dash.rdDueWeek')} value={x.rdDueThisWeek} />
        <Stat label={t('dash.rdOverdue')} value={x.rdOverdue} />
        <Stat label={t('dash.ddToday')} value={inr(x.ddToday.amount)} sub={`${x.ddToday.count} ${t('dash.collections')}`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.fdMaturing30')}>
          <DataTable dense rows={x.fdMaturing} cols={[
            { key: 'acc', header: t('c.accountNo'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/fd/${r.account_id}`}>{r.account?.account_no}</Link> },
            { key: 'cust', header: t('c.customer'), render: (r) => r.account?.customer?.full_name },
            { key: 'mat', header: t('fd.maturityDate'), render: (r) => date(r.maturity_date) },
            { key: 'amt', header: t('fd.maturityAmount'), align: 'right', render: (r) => inr(r.maturity_amount) },
          ]} />
        </Card>
        <Card title={t('dash.applicationsByStatus')}><CountList rows={x.applications} /></Card>
      </div>
      <Card title={t('nav.chit')}><CountList rows={x.chitGroups} /></Card>
    </div>
  );
}

function SalesDash({ leader }: { leader?: boolean }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const d = useDash('sales');
  if (d.isLoading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} />;
  const x = d.data;
  return (
    <div className="space-y-5">
      {leader && (
        <div className="flex flex-wrap gap-2">
          <Link to="/sales/team?new=1"><Button><UserPlus className="h-4 w-4" />{t('sales.addMember')}</Button></Link>
          <Link to="/sales/team"><Button variant="secondary">{t('sales.monthlyFigures')}</Button></Link>
          <Link to="/sales/customers"><Button variant="secondary">{t('nav.salesCustomers')}</Button></Link>
        </div>
      )}
      {can('sales_team.view') && (
        <Card title={`${t('sales.leaderboard')} · ${todayIso().slice(0, 7)}`} actions={<Link className="text-xs text-brand-700 hover:underline" to="/sales/leaderboard">{t('c.view')}</Link>}>
          <Leaderboard period={todayIso().slice(0, 7)} compact />
        </Card>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('dash.totalLeads')} value={x.total} />
        <Stat label={t('dash.converted')} value={x.converted} />
        <Stat label={t('dash.conversionRate')} value={`${x.conversionRate}%`} />
        <Stat label={t('dash.followupsToday')} value={x.followupsToday.length} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('dash.followupsToday')}>
          <DataTable dense rows={x.followupsToday} cols={[
            { key: 'lead', header: t('crm.lead'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/leads/${r.lead_id}`}>{r.lead?.full_name ?? r.lead_id}</Link> },
            { key: 'at', header: t('crm.scheduledAt'), render: (r) => dateTime(r.scheduled_at) },
            { key: 'notes', header: t('c.remarks'), render: (r) => r.notes ?? '—' },
          ]} />
        </Card>
        <Card title={t('dash.leadsByStatus')}><CountList rows={x.byStatus} /></Card>
      </div>
      <Card title={t('dash.recentLeads')} actions={<Link className="text-xs text-brand-700 hover:underline" to="/leads">{t('c.view')}</Link>}>
        <DataTable dense rows={x.recent} cols={[
          { key: 'name', header: t('c.name'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/leads/${r.id}`}>{r.full_name}</Link> },
          { key: 'mobile', header: t('c.mobile') },
          { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'created', header: t('c.created'), render: (r) => date(r.created_at) },
        ]} />
      </Card>
    </div>
  );
}
