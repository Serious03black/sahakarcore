import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idempotencyKey, idParam, moneyString, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { D } from '../../shared/money';
import { businessDate, dateOnly, fmtDate } from '../../shared/dates';
import { notFound } from '../../shared/errors';
import { auditReq } from '../audit/audit.service';
import * as svc from './cashier.service';

export const cashierRouter = Router();
cashierRouter.use(...staff);

cashierRouter.get('/registers', requirePermission('cash.session'), ah(async (_req, res) => ok(res, await prisma.cash_registers.findMany({ where: { is_active: true }, include: { ledger_account: { select: { code: true, name: true } } } }))));

cashierRouter.get(
  '/session/current',
  requirePermission('cash.session'),
  ah(async (req, res) => {
    const s = await prisma.cash_sessions.findFirst({ where: { cashier_user_id: req.auth!.userId, status: 'OPEN' } });
    ok(res, s ? await svc.sessionSummary(s.id) : null);
  }),
);

cashierRouter.post(
  '/session/open',
  requirePermission('cash.session'),
  validate(z.object({ registerId: z.coerce.number().int().positive(), openingBalance: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'INVALID_AMOUNT') })),
  ah(async (req, res) => {
    const r = await svc.openSession(req.auth!.userId, req.body.registerId, D(req.body.openingBalance));
    await auditReq(req, 'CASH_SESSION_OPENED', 'CASH_SESSION', r.session.id, { openingBalance: req.body.openingBalance, openingDifference: r.openingDifference });
    ok(res, r, 201);
  }),
);

cashierRouter.post(
  '/session/close',
  requirePermission('cash.session'),
  validate(z.object({ denominations: z.record(z.string(), z.number().int().min(0).max(100000)), coinsAmount: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).optional(), remarks: z.string().max(255).optional() })),
  ah(async (req, res) => {
    const s = await svc.closeSession(req.auth!.userId, req.body.denominations, req.body.coinsAmount, req.body.remarks);
    await auditReq(req, 'CASH_SESSION_CLOSED', 'CASH_SESSION', s.id, { expected: s.expected_closing, actual: s.actual_closing, difference: s.difference });
    ok(res, { ...s, needsVerification: await svc.differenceNeedsVerification(D(s.difference ?? 0)) });
  }),
);

cashierRouter.get(
  '/sessions',
  requireAnyPermission('cash.session', 'cash.verify'),
  validate(paginationQuery.extend({ date: dateString.optional(), status: z.enum(['OPEN', 'CLOSED', 'VERIFIED']).optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where = {
      ...(q.date ? { business_date: dateOnly(q.date) } : {}),
      ...(q.status ? { status: q.status } : {}),
      // cashiers without verify permission only see their own sessions
      ...(req.auth!.permissions.has('cash.verify') ? {} : { cashier_user_id: req.auth!.userId }),
    };
    const [items, total] = await Promise.all([
      prisma.cash_sessions.findMany({ where, include: { cash_register: true, cashier: { select: { username: true, employee: { select: { full_name: true } } } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.cash_sessions.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);


cashierRouter.get('/sessions/:id', requireAnyPermission('cash.session', 'cash.verify'), validate(idParam, 'params'), ah(async (req, res) => ok(res, await svc.sessionSummary(Number(req.params.id)))));

cashierRouter.post(
  '/sessions/:id/verify',
  requirePermission('cash.verify'),
  validate(idParam, 'params'),
  validate(z.object({ remarks: z.string().max(255).optional() })),
  ah(async (req, res) => {
    const s = await svc.verifySession(Number(req.params.id), req.auth!.userId, req.body.remarks);
    await auditReq(req, 'CASH_SESSION_VERIFIED', 'CASH_SESSION', s.id);
    ok(res, s);
  }),
);

const cashBody = z.object({
  accountId: z.coerce.number().int().positive(),
  amount: moneyString,
  idempotencyKey,
  narration: z.string().trim().max(200).optional(),
  depositorName: z.string().trim().max(120).optional(),
});

cashierRouter.post(
  '/deposits',
  requirePermission('cash.deposit'),
  validate(cashBody),
  ah(async (req, res) => {
    const { txn, replayed } = await svc.cashDeposit(req.auth!.userId, { ...req.body, amount: D(req.body.amount) });
    if (!replayed) await auditReq(req, 'CASH_DEPOSIT', 'TRANSACTION', txn.id, { accountId: req.body.accountId, amount: req.body.amount });
    ok(res, { ...txn, replayed }, replayed ? 200 : 201);
  }),
);

cashierRouter.post(
  '/withdrawals',
  requirePermission('cash.withdraw'),
  validate(cashBody.omit({ depositorName: true })),
  ah(async (req, res) => {
    const { txn, replayed } = await svc.cashWithdrawal(req.auth!.userId, { ...req.body, amount: D(req.body.amount) });
    if (!replayed) await auditReq(req, 'CASH_WITHDRAWAL', 'TRANSACTION', txn.id, { accountId: req.body.accountId, amount: req.body.amount, status: txn.status });
    ok(res, { ...txn, replayed }, txn.status === 'PENDING_APPROVAL' ? 202 : replayed ? 200 : 201);
  }),
);

cashierRouter.post(
  '/withdrawals/:id/pay',
  requirePermission('cash.withdraw'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const txn = await svc.payApprovedWithdrawal(Number(req.params.id), req.auth!.userId);
    await auditReq(req, 'CASH_WITHDRAWAL_PAID', 'TRANSACTION', txn.id);
    ok(res, txn);
  }),
);

/** Daily collection report: all cash movements for a business date (optionally one cashier). */
cashierRouter.get(
  '/daily-report',
  requireAnyPermission('cash.session', 'cash.verify'),
  validate(z.object({ date: dateString.optional(), cashierUserId: z.coerce.number().int().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const date = q.date ? dateOnly(q.date) : businessDate();
    const cashierFilter = req.auth!.permissions.has('cash.verify') ? (q.cashierUserId ? { cashier_user_id: q.cashierUserId } : {}) : { cashier_user_id: req.auth!.userId };
    const sessions = await prisma.cash_sessions.findMany({ where: { business_date: date, ...cashierFilter }, include: { cash_register: true, cashier: { select: { username: true, employee: { select: { full_name: true } } } } } });
    const txns = await prisma.transactions.findMany({
      where: { cash_session_id: { in: sessions.map((s) => s.id) }, status: { in: ['POSTED', 'REVERSED'] } },
      include: { account: { select: { account_no: true, customer: { select: { full_name: true } } } }, cash_movements: true },
      orderBy: { id: 'asc' },
    });
    const byType: Record<string, { count: number; total: string }> = {};
    let totalIn = D(0);
    let totalOut = D(0);
    for (const t of txns) {
      for (const m of t.cash_movements) {
        if (m.direction === 'IN') totalIn = totalIn.plus(m.amount);
        else totalOut = totalOut.plus(m.amount);
      }
      const e = byType[t.txn_type] ?? { count: 0, total: '0.00' };
      byType[t.txn_type] = { count: e.count + 1, total: D(e.total).plus(t.amount).toFixed(2) };
    }
    ok(res, { date: fmtDate(date), sessions, transactions: txns, byType, totalIn: totalIn.toFixed(2), totalOut: totalOut.toFixed(2), net: totalIn.minus(totalOut).toFixed(2) });
  }),
);

cashierRouter.get(
  '/pending-withdrawals',
  requirePermission('cash.withdraw'),
  ah(async (_req, res) => {
    const items = await prisma.transactions.findMany({
      where: { txn_type: 'CASH_WITHDRAWAL', status: { in: ['PENDING_APPROVAL', 'APPROVED'] } },
      include: { account: { select: { account_no: true, customer: { select: { full_name: true, customer_no: true } } } } },
      orderBy: { id: 'desc' },
    });
    if (!items) throw notFound();
    ok(res, items);
  }),
);
