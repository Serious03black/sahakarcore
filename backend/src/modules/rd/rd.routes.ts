import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idempotencyKey, moneyString, ok, orderBy, paged, pageArgs, paginationQuery } from '../../shared/http';
import { notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { businessDate } from '../../shared/dates';
import { rdMaturity } from '../../services/calculators';
import { auditReq } from '../audit/audit.service';
import { assertModeAllowed, settlementMode } from '../transactions/settlement';
import { closeRd, closureQuote, loadRd, payInstallments, rdDues } from './rd.service';

export const rdRouter = Router();
rdRouter.use(...staff);

rdRouter.get(
  '/',
  requirePermission('deposits.read'),
  validate(paginationQuery.extend({ status: z.string().optional(), overdue: z.coerce.boolean().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.rd_accountsWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue ? { installments: { some: { status: { in: ['DUE', 'OVERDUE'] }, due_date: { lt: businessDate() } } } } : {}),
      ...(q.search ? { OR: [{ account: { account_no: { contains: q.search } } }, { account: { customer: { full_name: { contains: q.search } } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.rd_accounts.findMany({
        where,
        include: { scheme: true, account: { include: { customer: { select: { customer_no: true, full_name: true } }, balance: true } }, _count: { select: { installments: { where: { status: 'PAID' } } } } },
        ...pageArgs(q),
        orderBy: orderBy(q, ['id', 'maturity_date']),
      }),
      prisma.rd_accounts.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

rdRouter.post(
  '/quote',
  requirePermission('deposits.read'),
  validate(z.object({ schemeId: z.coerce.number().int().positive(), installment: moneyString, tenureMonths: z.coerce.number().int().positive() })),
  ah(async (req, res) => {
    const s = await prisma.rd_schemes.findUnique({ where: { id: req.body.schemeId } });
    if (!s) throw notFound('SCHEME_NOT_FOUND');
    if (req.body.tenureMonths < s.min_tenure_months || req.body.tenureMonths > s.max_tenure_months) throw unprocessable('TENURE_OUTSIDE_SCHEME_LIMITS');
    const m = rdMaturity(D(req.body.installment), s.interest_rate, req.body.tenureMonths, s.compounding);
    ok(res, { rate: s.interest_rate.toFixed(4), maturityAmount: m.maturityAmount.toFixed(2), totalDeposited: m.totalDeposited.toFixed(2), interest: m.interest.toFixed(2) });
  }),
);

rdRouter.get('/:accountId', requirePermission('deposits.read'), ah(async (req, res) => {
  const rd = await loadRd(prisma, Number(req.params.accountId));
  const bal = await prisma.account_balances.findUnique({ where: { account_id: rd.account_id } });
  ok(res, { ...rd, ...rdDues(rd), balance: bal?.ledger_balance.toFixed(2) ?? '0.00', closureQuote: ['ACTIVE', 'MATURED'].includes(rd.status) ? await closureQuote(rd) : null });
}));

rdRouter.post(
  '/:accountId/pay',
  requireAnyPermission('rd.operate', 'cash.deposit'),
  validate(z.object({ count: z.coerce.number().int().min(1).max(24).default(1), mode: settlementMode, savingsAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'IN');
    const r = await payInstallments(Number(req.params.accountId), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'RD_INSTALLMENT_PAID', 'ACCOUNT', req.params.accountId, { count: req.body.count, amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

rdRouter.post(
  '/:accountId/close',
  requirePermission('rd.operate'),
  validate(z.object({ mode: settlementMode, payoutAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'OUT');
    const r = await closeRd(Number(req.params.accountId), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'RD_CLOSED', 'ACCOUNT', req.params.accountId, { amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed });
  }),
);
