import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Printer } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useGet } from '@/lib/hooks';
import { date, daysAgoIso, inr, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Input, Notice, PageHeader, Select, Spinner, Stat, Tabs } from '@/components/ui';
import { DataTable } from '@/components/DataTable';

// dataviz reference palette, fixed categorical order
const S1 = '#257de0';
const S2 = '#f47230';
const S3 = '#00b894';
const GRID = '#e2e8f0';
const AXIS = '#64748b';
const compact = (v: number) => (v >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(v));

type Tab = 'fin' | 'deposits' | 'loans' | 'flow' | 'staff';

export function ReportsPage() {
  const { t } = useI18n();
  const { can, canAny } = useAuth();
  const tabs = [
    ...(can('reports.financial') ? [{ id: 'fin' as Tab, label: t('rep.financial') }] : []),
    { id: 'deposits' as Tab, label: t('rep.deposits') },
    { id: 'loans' as Tab, label: t('rep.loans') },
    { id: 'flow' as Tab, label: t('rep.flow') },
    ...(canAny('reports.financial', 'employees.activity') ? [{ id: 'staff' as Tab, label: t('rep.staff') }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0].id);
  return (
    <div>
      <PageHeader title={t('nav.reports')} actions={<Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" />{t('c.print')}</Button>} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'fin' && <Financial />}
      {tab === 'deposits' && <DepositPortfolio />}
      {tab === 'loans' && <LoanPortfolio />}
      {tab === 'flow' && <Flow />}
      {tab === 'staff' && <Staff />}
    </div>
  );
}

function Section({ title, rows, total, totalLabel }: { title: string; rows: any[]; total: string; totalLabel: string }) {
  const { tn } = useI18n();
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.code} className="border-b border-slate-100"><td className="py-1 font-mono text-xs text-slate-500">{r.code}</td><td className="py-1">{tn(r)}</td><td className="py-1 text-right tabular-nums">{inr(r.amount)}</td></tr>
          ))}
          <tr className="font-semibold"><td /><td className="py-1.5">{totalLabel}</td><td className="py-1.5 text-right tabular-nums">{inr(total)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function Financial() {
  const { t } = useI18n();
  const [asOf, setAsOf] = useState(todayIso());
  const q = useGet<any>('/reports/financial-statements', { asOf });
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Spinner />;
  const { balanceSheet: b, incomeStatement: i } = q.data;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 print:hidden"><span className="text-sm text-slate-600">{t('rep.asOf')}</span><Input type="date" className="w-44" value={asOf} max={todayIso()} onChange={(e) => setAsOf(e.target.value)} /></div>
      <Notice kind="warn">{t('rep.unaudited')}</Notice>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={`${t('rep.balanceSheet')} · ${date(q.data.asOf)}`} actions={<span className={b.balanced ? 'text-xs text-emerald-700' : 'text-xs text-red-700'}>{b.balanced ? t('ledger.balanced') : t('ledger.notBalanced')}</span>}>
          <div className="space-y-4">
            <Section title={t('gl.ASSET')} rows={b.assets} total={b.totalAssets} totalLabel={t('rep.totalAssets')} />
            <Section title={t('gl.LIABILITY')} rows={b.liabilities} total={b.totalLiabilities} totalLabel={t('rep.totalLiabilities')} />
            <Section title={t('gl.EQUITY')} rows={b.equity} total={b.totalEquity} totalLabel={t('rep.totalEquity')} />
            <div className="flex justify-between border-t pt-2 text-sm"><span>{t('rep.currentSurplus')}</span><span className="font-semibold tabular-nums">{inr(b.currentSurplus)}</span></div>
          </div>
        </Card>
        <Card title={t('rep.incomeStatement')}>
          <div className="space-y-4">
            <Section title={t('gl.INCOME')} rows={i.income} total={i.totalIncome} totalLabel={t('rep.totalIncome')} />
            <Section title={t('gl.EXPENSE')} rows={i.expenses} total={i.totalExpenses} totalLabel={t('rep.totalExpenses')} />
            <div className="flex justify-between border-t pt-2 text-base"><span className="font-semibold">{t('rep.surplus')}</span><span className="font-bold tabular-nums">{inr(i.surplus)}</span></div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function DepositPortfolio() {
  const { t, tp } = useI18n();
  const q = useGet<any[]>('/reports/deposit-portfolio');
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Spinner />;
  const data = q.data.map((r) => ({ name: tp(r.product), [t('c.balance')]: Number(r.balance), raw: r.balance, accounts: r.accounts }));
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title={t('rep.deposits')}>
        <DataTable rows={q.data} rowKey={(r) => r.product} cols={[
          { key: 'p', header: t('c.product'), render: (r) => tp(r.product) },
          { key: 'a', header: t('c.accounts'), align: 'right', render: (r) => r.accounts },
          { key: 'b', header: t('c.balance'), align: 'right', render: (r) => inr(r.balance) },
        ]} />
      </Card>
      <Card title={t('c.balance')}>
        <div className="h-72">
          <ResponsiveContainer>
            <BarChart data={data} margin={{ left: 0, right: 8 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: AXIS }} axisLine={{ stroke: GRID }} tickLine={false} />
              <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: AXIS }} axisLine={false} tickLine={false} width={48} />
              <Tooltip formatter={(_v: number, _n, p: any) => [`${inr(p.payload.raw)} · ${p.payload.accounts} ${t('c.accounts')}`, t('c.balance')]} />
              <Bar dataKey={t('c.balance')} fill={S1} radius={[4, 4, 0, 0]} barSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}

function LoanPortfolio() {
  const { t } = useI18n();
  const q = useGet<any>('/reports/loan-portfolio');
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Spinner />;
  const x = q.data;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-3">
        <Stat label={t('dash.activeLoans')} value={x.activeLoans} />
        <Stat label={t('loan.outstanding')} value={inr(x.outstanding)} />
        <Stat label={t('dash.overdue')} value={x.overdueLoans} />
      </div>
      <Card title={t('dash.loanBuckets')}>
        <DataTable rows={['current', '1', '2-3', '4+'].map((k) => ({ k, n: x.buckets[k] ?? 0 }))} rowKey={(r) => r.k} cols={[
          { key: 'k', header: t('rep.bucket'), render: (r) => (r.k === 'current' ? t('dash.current') : `${r.k} ${t('dash.emisOverdue')}`) },
          { key: 'n', header: t('c.accounts'), align: 'right', render: (r) => r.n },
        ]} />
        <p className="mt-3 text-xs text-slate-500">{t('rep.npaNote')}</p>
      </Card>
    </div>
  );
}

function Flow() {
  const { t } = useI18n();
  const [days, setDays] = useState('30');
  const q = useGet<any[]>('/reports/transactions-series', { days });
  if (q.error) return <ErrorBox error={q.error} />;
  const rows = q.data ?? [];
  const data = rows.map((s) => ({ date: s.date.slice(5), [t('dash.deposits')]: Number(s.deposits), [t('dash.withdrawals')]: Number(s.withdrawals), [t('dash.online')]: Number(s.online) }));
  return (
    <div className="space-y-5">
      <Card title={t('rep.flow')} actions={<Select className="w-32" value={days} onChange={(e) => setDays(e.target.value)}>{['7', '30', '60', '90'].map((d) => <option key={d} value={d}>{d} {t('c.days')}</option>)}</Select>}>
        {!q.data ? <Spinner /> : (
          <div className="h-72">
            <ResponsiveContainer>
              <BarChart data={data} margin={{ left: 0, right: 8 }} barGap={2}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: AXIS }} axisLine={{ stroke: GRID }} tickLine={false} />
                <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: AXIS }} axisLine={false} tickLine={false} width={48} />
                <Tooltip formatter={(v: number) => inr(v.toFixed(2))} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey={t('dash.deposits')} fill={S1} radius={[4, 4, 0, 0]} />
                <Bar dataKey={t('dash.withdrawals')} fill={S2} radius={[4, 4, 0, 0]} />
                <Bar dataKey={t('dash.online')} fill={S3} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>
      <Card title={t('rep.table')}>
        <DataTable dense rows={[...rows].reverse()} rowKey={(r) => r.date} cols={[
          { key: 'd', header: t('c.date'), render: (r) => date(r.date) },
          { key: 'dep', header: t('dash.deposits'), align: 'right', render: (r) => inr(r.deposits) },
          { key: 'w', header: t('dash.withdrawals'), align: 'right', render: (r) => inr(r.withdrawals) },
          { key: 'o', header: t('dash.online'), align: 'right', render: (r) => inr(r.online) },
          { key: 'c', header: '#', align: 'right', render: (r) => r.count },
        ]} />
      </Card>
    </div>
  );
}

function Staff() {
  const { t } = useI18n();
  const [from, setFrom] = useState(daysAgoIso(30));
  const [to, setTo] = useState(todayIso());
  const q = useGet<any>('/reports/employee-performance', { from, to });
  return (
    <Card title={t('rep.staff')} actions={<div className="flex gap-2"><Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>}>
      {q.error ? <ErrorBox error={q.error} /> : !q.data ? <Spinner /> : (
        <DataTable dense rows={q.data.rows} rowKey={(r) => r.employeeId} cols={[
          { key: 'c', header: t('emp.code'), className: 'font-mono text-xs', render: (r) => r.code },
          { key: 'n', header: t('c.name'), render: (r) => r.name },
          { key: 'r', header: t('emp.roles'), render: (r) => r.roles.map((x: string) => t(`role.${x}`)).join(', ') },
          { key: 'a', header: t('rep.actions'), align: 'right', render: (r) => r.actions },
          { key: 'tx', header: t('nav.transactions'), align: 'right', render: (r) => r.transactions },
          { key: 'ta', header: t('c.amount'), align: 'right', render: (r) => inr(r.transactionAmount) },
          { key: 'cr', header: t('rep.customersRegistered'), align: 'right', render: (r) => r.customersRegistered },
          { key: 'ad', header: t('rep.approvalDecisions'), align: 'right', render: (r) => r.approvalDecisions },
        ]} />
      )}
    </Card>
  );
}
