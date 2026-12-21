import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idParam, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { badRequest, conflict, notFound, unprocessable } from '../../shared/errors';
import { D, ZERO } from '../../shared/money';
import { businessDate, dateOnly, fmtDate } from '../../shared/dates';
import { auditReq } from '../audit/audit.service';
import { clearMappingCache } from './ledger.service';

export const ledgerRouter = Router();
ledgerRouter.use(...staff);

ledgerRouter.get('/accounts', requirePermission('ledger.read'), ah(async (_req, res) => ok(res, await prisma.ledger_accounts.findMany({ orderBy: { code: 'asc' } }))));

ledgerRouter.post(
  '/accounts',
  requirePermission('ledger.manage'),
  validate(
    z.object({
      code: z.string().regex(/^\d{4,10}$/),
      name: z.string().min(3).max(120),
      nameMr: z.string().max(120).optional(),
      accountType: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
      parentId: z.coerce.number().int().positive().optional(),
      isPostable: z.boolean().default(true),
    }),
  ),
  ah(async (req, res) => {
    const b = req.body;
    const normal = ['ASSET', 'EXPENSE'].includes(b.accountType) ? 'DEBIT' : 'CREDIT';
    if (b.parentId) {
      const parent = await prisma.ledger_accounts.findUnique({ where: { id: b.parentId } });
      if (!parent || parent.account_type !== b.accountType) throw badRequest('PARENT_TYPE_MISMATCH');
    }
    const acc = await prisma.ledger_accounts.create({ data: { code: b.code, name: b.name, name_mr: b.nameMr, account_type: b.accountType, normal_balance: normal, parent_id: b.parentId, is_postable: b.isPostable } });
    await auditReq(req, 'LEDGER_ACCOUNT_CREATED', 'LEDGER_ACCOUNT', acc.id, b);
    ok(res, acc, 201);
  }),
);

ledgerRouter.get('/mappings', requirePermission('ledger.read'), ah(async (_req, res) => ok(res, await prisma.ledger_mappings.findMany({ include: { ledger_account: true }, orderBy: { mapping_key: 'asc' } }))));

ledgerRouter.put(
  '/mappings/:key',
  requirePermission('ledger.manage'),
  validate(z.object({ ledgerAccountId: z.coerce.number().int().positive() })),
  ah(async (req, res) => {
    const key = String(req.params.key);
    const m = await prisma.ledger_mappings.findUnique({ where: { mapping_key: key } });
    if (!m) throw notFound('MAPPING_NOT_FOUND');
    const target = await prisma.ledger_accounts.findUnique({ where: { id: req.body.ledgerAccountId } });
    const current = await prisma.ledger_accounts.findUniqueOrThrow({ where: { id: m.ledger_account_id } });
    if (!target?.is_postable || target.account_type !== current.account_type) throw badRequest('MAPPING_TYPE_MISMATCH', 'Re-mapping must keep the same account type');
    // Re-mapping a control ledger with existing sub-ledger balances would split balances across GLs.
    const used = await prisma.journal_lines.count({ where: { ledger_account_id: m.ledger_account_id, account_id: { not: null } } });
    if (used > 0) throw conflict('MAPPING_IN_USE', 'Control ledger already carries customer balances; transfer them with a journal first');
    const updated = await prisma.ledger_mappings.update({ where: { mapping_key: key }, data: { ledger_account_id: target.id } });
    clearMappingCache();
    await auditReq(req, 'LEDGER_MAPPING_CHANGED', 'LEDGER_MAPPING', key, { from: m.ledger_account_id, to: target.id });
    ok(res, updated);
  }),
);

ledgerRouter.get(
  '/journal',
  requirePermission('ledger.read'),
  validate(paginationQuery.extend({ from: dateString.optional(), to: dateString.optional(), ledgerAccountId: z.coerce.number().int().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where = {
      ...(q.from || q.to ? { business_date: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) } } : {}),
      ...(q.ledgerAccountId ? { lines: { some: { ledger_account_id: q.ledgerAccountId } } } : {}),
      ...(q.search ? { OR: [{ entry_no: { contains: q.search } }, { narration: { contains: q.search } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.journal_entries.findMany({
        where,
        include: { lines: { include: { ledger_account: { select: { code: true, name: true } }, account: { select: { account_no: true } } }, orderBy: { line_no: 'asc' } }, transaction: { select: { txn_no: true, txn_type: true } } },
        ...pageArgs(q),
        orderBy: { id: 'desc' },
      }),
      prisma.journal_entries.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

/** Trial balance as at a date. Total debit must equal total credit. */
export async function trialBalance(asOf: Date) {
  const rows = await prisma.$queryRaw<{ id: number; code: string; name: string; name_mr: string | null; account_type: string; normal_balance: string; debit: unknown; credit: unknown }[]>`
    SELECT la.id, la.code, la.name, la.name_mr, la.account_type, la.normal_balance,
           COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
    FROM ledger_accounts la
    LEFT JOIN (journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.business_date <= ${asOf}) ON jl.ledger_account_id = la.id
    WHERE la.is_postable = 1
    GROUP BY la.id, la.code, la.name, la.name_mr, la.account_type, la.normal_balance
    ORDER BY la.code`;
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const lines = rows.map((r) => {
    const net = D(String(r.debit)).minus(String(r.credit));
    const debitBal = net.greaterThan(0) ? net : ZERO;
    const creditBal = net.isNegative() ? net.abs() : ZERO;
    totalDebit = totalDebit.plus(debitBal);
    totalCredit = totalCredit.plus(creditBal);
    return { ...r, debit: D(String(r.debit)).toFixed(2), credit: D(String(r.credit)).toFixed(2), debitBalance: debitBal.toFixed(2), creditBalance: creditBal.toFixed(2) };
  });
  return { asOf: fmtDate(asOf), lines, totalDebit: totalDebit.toFixed(2), totalCredit: totalCredit.toFixed(2), balanced: totalDebit.equals(totalCredit) };
}

ledgerRouter.get(
  '/trial-balance',
  requirePermission('ledger.read'),
  validate(z.object({ asOf: dateString.optional() }), 'query'),
  ah(async (req, res) => ok(res, await trialBalance((req.query as any).asOf ? dateOnly((req.query as any).asOf) : businessDate()))),
);

ledgerRouter.get(
  '/general-ledger/:id',
  requirePermission('ledger.read'),
  validate(idParam, 'params'),
  validate(z.object({ from: dateString.optional(), to: dateString.optional() }), 'query'),
  ah(async (req, res) => {
    const la = await prisma.ledger_accounts.findUnique({ where: { id: Number(req.params.id) } });
    if (!la) throw notFound('LEDGER_ACCOUNT_NOT_FOUND');
    const q = req.query as any;
    const to = q.to ? dateOnly(q.to) : businessDate();
    const from = q.from ? dateOnly(q.from) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
    const sign = (d: unknown, c: unknown) => (la.normal_balance === 'DEBIT' ? D(String(d)).minus(String(c)) : D(String(c)).minus(String(d)));
    const open = await prisma.journal_lines.aggregate({ where: { ledger_account_id: la.id, journal_entry: { business_date: { lt: from } } }, _sum: { debit: true, credit: true } });
    let running = sign(open._sum.debit ?? 0, open._sum.credit ?? 0);
    const opening = running;
    const lines = await prisma.journal_lines.findMany({
      where: { ledger_account_id: la.id, journal_entry: { business_date: { gte: from, lte: to } } },
      include: { journal_entry: { select: { entry_no: true, business_date: true, narration: true } }, account: { select: { account_no: true } } },
      orderBy: [{ journal_entry_id: 'asc' }, { line_no: 'asc' }],
      take: 2000,
    });
    const rows = lines.map((l) => {
      running = running.plus(sign(l.debit, l.credit));
      return { ...l, balance: running.toFixed(2) };
    });
    ok(res, { ledgerAccount: la, from: fmtDate(from), to: fmtDate(to), openingBalance: opening.toFixed(2), closingBalance: running.toFixed(2), lines: rows });
  }),
);

// ------------------------------------------------------------------ day closing
ledgerRouter.get('/day-closings', requirePermission('ledger.read'), validate(paginationQuery, 'query'), ah(async (req, res) => {
  const q = req.query as any;
  const [items, total] = await Promise.all([prisma.day_closings.findMany({ ...pageArgs(q), orderBy: { business_date: 'desc' } }), prisma.day_closings.count()]);
  paged(res, items, total, q);
}));

ledgerRouter.post(
  '/day-close',
  requirePermission('ledger.day_close'),
  validate(z.object({ date: dateString.optional(), remarks: z.string().max(255).optional() })),
  ah(async (req, res) => {
    const date = req.body.date ? dateOnly(req.body.date) : businessDate();
    if (date > businessDate()) throw badRequest('CANNOT_CLOSE_FUTURE_DATE');
    const existing = await prisma.day_closings.findUnique({ where: { business_date: date } });
    if (existing?.status === 'CLOSED') throw conflict('DAY_ALREADY_CLOSED');
    const unverified = await prisma.cash_sessions.count({ where: { business_date: date, status: { in: ['OPEN', 'CLOSED'] } } });
    if (unverified) throw unprocessable('OPEN_CASH_SESSIONS', `${unverified} cash session(s) still open or awaiting verification`);
    const pending = await prisma.transactions.count({ where: { business_date: date, status: { in: ['APPROVED'] } } });
    if (pending) throw unprocessable('APPROVED_UNPOSTED_TRANSACTIONS', `${pending} approved transaction(s) not yet posted`);
    const totals = await prisma.journal_lines.aggregate({ where: { journal_entry: { business_date: date } }, _sum: { debit: true, credit: true } });
    const debit = D(totals._sum.debit ?? 0);
    const credit = D(totals._sum.credit ?? 0);
    if (!debit.equals(credit)) throw unprocessable('LEDGER_NOT_BALANCED');
    const sessions = await prisma.cash_sessions.findMany({ where: { business_date: date } });
    const cashExpected = sessions.reduce((a, s) => a.plus(s.expected_closing ?? 0), ZERO);
    const cashActual = sessions.reduce((a, s) => a.plus(s.actual_closing ?? 0), ZERO);
    const txnCount = await prisma.transactions.count({ where: { business_date: date, status: { in: ['POSTED', 'REVERSED'] } } });
    const data = { status: 'CLOSED' as const, total_debit: debit, total_credit: credit, txn_count: txnCount, cash_expected: cashExpected, cash_actual: cashActual, remarks: req.body.remarks, closed_by: req.auth!.userId, closed_at: new Date() };
    const row = existing
      ? await prisma.day_closings.update({ where: { id: existing.id }, data })
      : await prisma.day_closings.create({ data: { business_date: date, ...data } });
    await auditReq(req, 'DAY_CLOSED', 'DAY_CLOSING', fmtDate(date)!, { debit: debit.toFixed(2), txnCount });
    ok(res, row);
  }),
);

ledgerRouter.post(
  '/day-closings/:id/reopen',
  requirePermission('ledger.manage'),
  validate(idParam, 'params'),
  validate(z.object({ reason: z.string().trim().min(5).max(255) })),
  ah(async (req, res) => {
    const row = await prisma.day_closings.update({ where: { id: Number(req.params.id) }, data: { status: 'REOPENED', reopened_by: req.auth!.userId, reopened_at: new Date(), remarks: req.body.reason } });
    await auditReq(req, 'DAY_REOPENED', 'DAY_CLOSING', row.id, req.body);
    ok(res, row);
  }),
);

// ------------------------------------------------------------------ reconciliation
export async function runReconciliation(runBy: number | null, date = businessDate()) {
  const unbalanced = await prisma.$queryRaw<unknown[]>`SELECT * FROM v_unbalanced_journal_entries`;
  const projection = await prisma.$queryRaw<unknown[]>`SELECT * FROM v_balance_projection_mismatches`;
  const totals = await prisma.journal_lines.aggregate({ _sum: { debit: true, credit: true } });
  const globalDiff = D(totals._sum.debit ?? 0).minus(totals._sum.credit ?? 0);
  const checked = await prisma.accounts.count();
  const mismatches = unbalanced.length + projection.length + (globalDiff.isZero() ? 0 : 1);
  const details = JSON.stringify({ unbalanced, projection, globalDifference: globalDiff.toFixed(2) }, (_k, v) => (typeof v === 'bigint' ? Number(v) : v));
  const run = await prisma.reconciliation_runs.create({
    data: { run_type: 'LEDGER_BALANCE', business_date: date, status: mismatches ? 'MISMATCH' : 'OK', checked_count: checked, mismatch_count: mismatches, details, run_by: runBy },
  });
  return { ...run, details: JSON.parse(details) };
}

ledgerRouter.post('/reconcile', requirePermission('ledger.reconcile'), ah(async (req, res) => {
  const r = await runReconciliation(req.auth!.userId);
  await auditReq(req, 'RECONCILIATION_RUN', 'RECONCILIATION', r.id, { status: r.status, mismatches: r.mismatch_count });
  ok(res, r);
}));

ledgerRouter.get('/reconciliations', requirePermission('ledger.read'), validate(paginationQuery, 'query'), ah(async (req, res) => {
  const q = req.query as any;
  const [items, total] = await Promise.all([prisma.reconciliation_runs.findMany({ ...pageArgs(q), orderBy: { id: 'desc' } }), prisma.reconciliation_runs.count()]);
  paged(res, items, total, q);
}));

ledgerRouter.get('/financial-years', requirePermission('ledger.read'), ah(async (_req, res) => ok(res, await prisma.financial_years.findMany({ orderBy: { start_date: 'desc' } }))));
