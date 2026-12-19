import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, ok } from '../../shared/http';
import { D, ZERO } from '../../shared/money';
import { addDays, businessDate, dateOnly, fmtDate } from '../../shared/dates';
import { trialBalance } from '../ledger/ledger.routes';
import { sessionSummary } from '../cashier/cashier.service';
import { statementPdf } from './pdf.service';
import { isLeader, teamMemberIds } from '../sales/sales.service';

export const reportsRouter = Router();
reportsRouter.use(...staff);

const num = (v: unknown) => D(String(v ?? 0));

async function depositPortfolio() {
  const rows = await prisma.$queryRaw<{ product_code: string; category: string; account_count: bigint; total_balance: unknown }[]>`SELECT * FROM v_deposit_portfolio`;
  return rows.map((r) => ({ product: r.product_code, category: r.category, accounts: Number(r.account_count), balance: num(r.total_balance).toFixed(2) }));
}

async function dailySeries(days: number) {
  const from = addDays(businessDate(), -days + 1);
  const rows = await prisma.$queryRaw<{ business_date: Date; txn_type: string; channel: string; txn_count: bigint; total_amount: unknown }[]>`
    SELECT * FROM v_daily_transaction_summary WHERE business_date >= ${from} ORDER BY business_date`;
  const map = new Map<string, { date: string; deposits: string; withdrawals: string; online: string; count: number }>();
  for (let i = 0; i < days; i++) {
    const d = fmtDate(addDays(from, i))!;
    map.set(d, { date: d, deposits: '0.00', withdrawals: '0.00', online: '0.00', count: 0 });
  }
  for (const r of rows) {
    const e = map.get(fmtDate(r.business_date)!);
    if (!e) continue;
    e.count += Number(r.txn_count);
    if (['CASH_DEPOSIT', 'RD_INSTALLMENT', 'DD_COLLECTION', 'CHIT_INSTALLMENT', 'FD_FUNDING', 'LOAN_REPAYMENT'].includes(r.txn_type) && r.channel !== 'ONLINE') e.deposits = num(e.deposits).plus(num(r.total_amount)).toFixed(2);
    if (['CASH_WITHDRAWAL'].includes(r.txn_type)) e.withdrawals = num(e.withdrawals).plus(num(r.total_amount)).toFixed(2);
    if (r.channel === 'ONLINE') e.online = num(e.online).plus(num(r.total_amount)).toFixed(2);
  }
  return [...map.values()];
}

async function todayTotals(filter: Record<string, unknown> = {}) {
  const today = businessDate();
  const groups = await prisma.transactions.groupBy({ by: ['txn_type', 'channel'], where: { business_date: today, status: { in: ['POSTED', 'REVERSED'] }, ...filter }, _sum: { amount: true }, _count: true });
  return groups.map((g) => ({ type: g.txn_type, channel: g.channel, count: g._count, amount: num(g._sum.amount).toFixed(2) }));
}

async function loanPortfolio() {
  const rows = await prisma.$queryRaw<{ loan_id: number; principal_outstanding: unknown; overdue_installments: bigint; status: string }[]>`SELECT loan_id, principal_outstanding, overdue_installments, status FROM v_loan_outstanding`;
  const active = rows.filter((r) => r.status === 'ACTIVE');
  const outstanding = active.reduce((a, r) => a.plus(num(r.principal_outstanding)), ZERO);
  const buckets = { current: 0, '1': 0, '2-3': 0, '4+': 0 } as Record<string, number>;
  for (const r of active) {
    const o = Number(r.overdue_installments);
    buckets[o === 0 ? 'current' : o === 1 ? '1' : o <= 3 ? '2-3' : '4+']++;
  }
  return { activeLoans: active.length, outstanding: outstanding.toFixed(2), overdueLoans: active.filter((r) => Number(r.overdue_installments) > 0).length, buckets };
}

// ------------------------------------------------------------------ dashboards
reportsRouter.get('/dashboard/ceo', requirePermission('reports.financial'), ah(async (_req, res) => {
  const since30 = addDays(businessDate(), -30);
  const [customers, activeAccounts, pendingApps, rejectedApps, portfolio, loans, today, series, approvalsByRole, recentAudit, perf] = await Promise.all([
    prisma.customers.count({ where: { deleted_at: null } }),
    prisma.accounts.count({ where: { status: 'ACTIVE' } }),
    prisma.account_applications.groupBy({ by: ['status'], where: { status: { in: ['SUBMITTED', 'MANAGER_PENDING', 'MANAGER_APPROVED', 'CEO_PENDING', 'CEO_APPROVED'] } }, _count: true }),
    prisma.account_applications.count({ where: { status: 'REJECTED', updated_at: { gte: since30 } } }),
    depositPortfolio(),
    loanPortfolio(),
    todayTotals(),
    dailySeries(14),
    prisma.$queryRaw<{ pending_role: string; c: bigint }[]>`SELECT pending_role, COUNT(*) c FROM v_pending_approvals GROUP BY pending_role`,
    prisma.audit_logs.findMany({ orderBy: { id: 'desc' }, take: 10, include: { actor: { select: { username: true } } } }),
    prisma.employee_activity_logs.groupBy({ by: ['employee_id'], where: { created_at: { gte: since30 } }, _count: true, orderBy: { _count: { employee_id: 'desc' } }, take: 8 }),
  ]);
  const emps = await prisma.employees.findMany({ where: { id: { in: perf.map((p) => p.employee_id) } }, select: { id: true, full_name: true, user: { select: { user_roles: { select: { role: { select: { code: true } } } } } } } });
  const totalDeposits = portfolio.filter((p) => p.category !== 'LOAN').reduce((a, p) => a.plus(p.balance), ZERO);
  ok(res, {
    totals: { customers, activeAccounts, totalDeposits: totalDeposits.toFixed(2), loanOutstanding: loans.outstanding, rejectedApplications30d: rejectedApps },
    pendingApplications: pendingApps.map((p) => ({ status: p.status, count: p._count })),
    pendingApprovals: approvalsByRole.map((a) => ({ role: a.pending_role, count: Number(a.c) })),
    portfolio,
    loans,
    today,
    series,
    employeePerformance: perf.map((p) => ({ employeeId: p.employee_id, name: emps.find((e) => e.id === p.employee_id)?.full_name, roles: emps.find((e) => e.id === p.employee_id)?.user.user_roles.map((r) => r.role.code), actions: p._count })),
    recentAudit,
  });
}));

reportsRouter.get('/dashboard/manager', requirePermission('reports.operational'), ah(async (_req, res) => {
  const today = businessDate();
  const startOfDay = new Date(`${fmtDate(today)}T00:00:00Z`);
  const [employees, registrationsToday, apps, cashSessions, todayTxns, leads, fdPending, rdOverdue, series] = await Promise.all([
    prisma.employees.groupBy({ by: ['status'], _count: true }),
    prisma.customers.count({ where: { created_at: { gte: startOfDay } } }),
    prisma.account_applications.groupBy({ by: ['status'], _count: true }),
    prisma.cash_sessions.findMany({ where: { business_date: today }, include: { cash_register: true, cashier: { select: { employee: { select: { full_name: true } } } } } }),
    todayTotals(),
    prisma.leads.groupBy({ by: ['status'], _count: true }),
    prisma.fd_accounts.count({ where: { status: 'PENDING_FUNDING' } }),
    prisma.rd_installments.count({ where: { status: { in: ['DUE', 'OVERDUE'] }, due_date: { lt: today }, rd_account: { status: 'ACTIVE' } } }),
    dailySeries(7),
  ]);
  ok(res, {
    employees: employees.map((e) => ({ status: e.status, count: e._count })),
    registrationsToday,
    applications: apps.map((a) => ({ status: a.status, count: a._count })),
    cashSessions: await Promise.all(cashSessions.map((s) => sessionSummary(s.id))),
    today: todayTxns,
    leads: leads.map((l) => ({ status: l.status, count: l._count })),
    fdPendingFunding: fdPending,
    rdOverdueInstallments: rdOverdue,
    series,
  });
}));

reportsRouter.get('/dashboard/csa', requireAnyPermission('customers.create', 'applications.create'), ah(async (req, res) => {
  const uid = req.auth!.userId;
  const startOfMonth = new Date(Date.UTC(businessDate().getUTCFullYear(), businessDate().getUTCMonth(), 1));
  const [myCustomersMonth, kycPending, myApps, returned, recent] = await Promise.all([
    prisma.customers.count({ where: { created_by: uid, created_at: { gte: startOfMonth } } }),
    prisma.customers.count({ where: { kyc_status: 'PENDING', deleted_at: null } }),
    prisma.account_applications.groupBy({ by: ['status'], where: { created_by: uid }, _count: true }),
    prisma.account_applications.findMany({ where: { status: 'RETURNED_FOR_CORRECTION' }, include: { customer: { select: { full_name: true, customer_no: true } }, account_type: true }, take: 10, orderBy: { updated_at: 'desc' } }),
    prisma.customers.findMany({ where: { created_by: uid }, orderBy: { id: 'desc' }, take: 8, select: { id: true, customer_no: true, full_name: true, kyc_status: true, status: true, created_at: true } }),
  ]);
  ok(res, { myCustomersMonth, kycPending, myApplications: myApps.map((a) => ({ status: a.status, count: a._count })), returned, recent });
}));

reportsRouter.get('/dashboard/cashier', requirePermission('cash.session'), ah(async (req, res) => {
  const s = await prisma.cash_sessions.findFirst({ where: { cashier_user_id: req.auth!.userId, status: 'OPEN' } });
  const [today, recent, approvedWithdrawals] = await Promise.all([
    todayTotals({ initiated_by: req.auth!.userId }),
    prisma.transactions.findMany({ where: { initiated_by: req.auth!.userId }, orderBy: { id: 'desc' }, take: 10, include: { account: { select: { account_no: true, customer: { select: { full_name: true } } } } } }),
    prisma.transactions.findMany({ where: { txn_type: 'CASH_WITHDRAWAL', status: { in: ['APPROVED', 'PENDING_APPROVAL'] } }, include: { account: { select: { account_no: true, customer: { select: { full_name: true } } } } } }),
  ]);
  ok(res, { session: s ? await sessionSummary(s.id) : null, today, recent, approvedWithdrawals });
}));

reportsRouter.get('/dashboard/fd-rd', requirePermission('deposits.read'), ah(async (_req, res) => {
  const today = businessDate();
  const [apps, fdPending, fdMaturing, rdDueWeek, rdOverdue, ddToday, chitGroups] = await Promise.all([
    prisma.account_applications.groupBy({ by: ['status'], where: { account_type: { code: { in: ['FD', 'RD', 'DAILY_DEPOSIT', 'CHIT_FUND'] } } }, _count: true }),
    prisma.fd_accounts.count({ where: { status: 'PENDING_FUNDING' } }),
    prisma.fd_accounts.findMany({ where: { status: 'ACTIVE', maturity_date: { lte: addDays(today, 30) } }, include: { account: { select: { account_no: true, customer: { select: { full_name: true } } } } }, orderBy: { maturity_date: 'asc' }, take: 20 }),
    prisma.rd_installments.count({ where: { status: 'DUE', due_date: { gte: today, lte: addDays(today, 7) } } }),
    prisma.rd_installments.count({ where: { status: { in: ['DUE', 'OVERDUE'] }, due_date: { lt: today }, rd_account: { status: 'ACTIVE' } } }),
    prisma.deposit_collection_entries.aggregate({ where: { collection_date: today, status: 'COLLECTED' }, _sum: { amount: true }, _count: true }),
    prisma.chit_groups.groupBy({ by: ['status'], _count: true }),
  ]);
  ok(res, {
    applications: apps.map((a) => ({ status: a.status, count: a._count })),
    fdPendingFunding: fdPending,
    fdMaturing,
    rdDueThisWeek: rdDueWeek,
    rdOverdue,
    ddToday: { count: ddToday._count, amount: num(ddToday._sum.amount).toFixed(2) },
    chitGroups: chitGroups.map((g) => ({ status: g.status, count: g._count })),
  });
}));

reportsRouter.get('/dashboard/sales', requirePermission('leads.read'), ah(async (req, res) => {
  // Executives see their own pipeline, a team leader their team's; managers / CEO everything.
  const a = req.auth!;
  const mine: Prisma.leadsWhereInput = a.roles.some((r) => ['SUPER_ADMIN', 'MANAGER'].includes(r))
    ? {}
    : isLeader(a)
      ? { assigned_to: { in: [a.employeeId!, ...(await teamMemberIds(a.employeeId!))] } }
      : { assigned_to: a.employeeId };
  const today = businessDate();
  const [byStatus, followupsToday, recent] = await Promise.all([
    prisma.leads.groupBy({ by: ['status'], where: mine, _count: true }),
    prisma.lead_followups.findMany({ where: { completed_at: null, scheduled_at: { lte: addDays(today, 1) }, lead: mine }, include: { lead: { select: { id: true, full_name: true, mobile: true } } }, orderBy: { scheduled_at: 'asc' }, take: 20 }),
    prisma.leads.findMany({ where: mine, orderBy: { id: 'desc' }, take: 8 }),
  ]);
  const total = byStatus.reduce((a, b) => a + b._count, 0);
  const converted = byStatus.find((b) => b.status === 'CONVERTED')?._count ?? 0;
  ok(res, { byStatus: byStatus.map((b) => ({ status: b.status, count: b._count })), total, converted, conversionRate: total ? Math.round((converted / total) * 1000) / 10 : 0, followupsToday, recent });
}));

// ------------------------------------------------------------------ reports
reportsRouter.get('/deposit-portfolio', requireAnyPermission('reports.financial', 'reports.operational'), ah(async (_req, res) => ok(res, await depositPortfolio())));
reportsRouter.get('/loan-portfolio', requireAnyPermission('reports.financial', 'reports.operational'), ah(async (_req, res) => ok(res, await loanPortfolio())));
reportsRouter.get('/transactions-series', requireAnyPermission('reports.financial', 'reports.operational'), validate(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), 'query'), ah(async (req, res) => ok(res, await dailySeries((req.query as any).days))));

/** Balance sheet and income statement derived from the trial balance. */
reportsRouter.get('/financial-statements', requirePermission('reports.financial'), validate(z.object({ asOf: dateString.optional() }), 'query'), ah(async (req, res) => {
  const tb = await trialBalance((req.query as any).asOf ? dateOnly((req.query as any).asOf) : businessDate());
  const group = (type: string) => tb.lines.filter((l) => l.account_type === type).map((l) => ({ code: l.code, name: l.name, name_mr: l.name_mr, amount: (l.normal_balance === 'DEBIT' ? num(l.debitBalance).minus(l.creditBalance) : num(l.creditBalance).minus(l.debitBalance)).toFixed(2) }));
  const total = (rows: { amount: string }[]) => rows.reduce((a, r) => a.plus(r.amount), ZERO);
  const assets = group('ASSET');
  const liabilities = group('LIABILITY');
  const equity = group('EQUITY');
  const income = group('INCOME');
  const expenses = group('EXPENSE');
  const surplus = total(income).minus(total(expenses));
  ok(res, {
    asOf: tb.asOf,
    balanceSheet: { assets, liabilities, equity, totalAssets: total(assets).toFixed(2), totalLiabilities: total(liabilities).toFixed(2), totalEquity: total(equity).toFixed(2), currentSurplus: surplus.toFixed(2), balanced: total(assets).equals(total(liabilities).plus(total(equity)).plus(surplus)) },
    incomeStatement: { income, expenses, totalIncome: total(income).toFixed(2), totalExpenses: total(expenses).toFixed(2), surplus: surplus.toFixed(2) },
  });
}));

reportsRouter.get('/employee-performance', requireAnyPermission('reports.financial', 'employees.activity'), validate(z.object({ from: dateString.optional(), to: dateString.optional() }), 'query'), ah(async (req, res) => {
  const q = req.query as any;
  const to = q.to ? dateOnly(q.to) : businessDate();
  const from = q.from ? dateOnly(q.from) : addDays(to, -30);
  const toEnd = addDays(to, 1);
  const [activity, txns, customers, apps] = await Promise.all([
    prisma.employee_activity_logs.groupBy({ by: ['employee_id'], where: { created_at: { gte: from, lt: toEnd } }, _count: true }),
    prisma.transactions.groupBy({ by: ['initiated_by'], where: { business_date: { gte: from, lte: to }, status: 'POSTED' }, _count: true, _sum: { amount: true } }),
    prisma.customers.groupBy({ by: ['created_by'], where: { created_at: { gte: from, lt: toEnd } }, _count: true }),
    prisma.approval_actions.groupBy({ by: ['action_by'], where: { created_at: { gte: from, lt: toEnd }, action: { in: ['APPROVE', 'REJECT', 'RETURN'] } }, _count: true }),
  ]);
  const emps = await prisma.employees.findMany({ include: { user: { select: { id: true, user_roles: { select: { role: { select: { code: true } } } } } } } });
  ok(res, {
    from: fmtDate(from), to: fmtDate(to),
    rows: emps.map((e) => ({
      employeeId: e.id, code: e.employee_code, name: e.full_name, roles: e.user.user_roles.map((r) => r.role.code), status: e.status,
      actions: activity.find((a) => a.employee_id === e.id)?._count ?? 0,
      transactions: txns.find((t) => t.initiated_by === e.user_id)?._count ?? 0,
      transactionAmount: num(txns.find((t) => t.initiated_by === e.user_id)?._sum.amount).toFixed(2),
      customersRegistered: customers.find((c) => c.created_by === e.user_id)?._count ?? 0,
      approvalDecisions: apps.find((a) => a.action_by === e.user_id)?._count ?? 0,
    })),
  });
}));

reportsRouter.get(
  '/accounts/:id/statement.pdf',
  requirePermission('accounts.read'),
  validate(z.object({ from: dateString.optional(), to: dateString.optional(), lang: z.enum(['en', 'mr']).default('en') }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const pdf = await statementPdf(Number(req.params.id), q.from, q.to, q.lang);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="statement-${req.params.id}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  }),
);
