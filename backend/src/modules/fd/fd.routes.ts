import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idempotencyKey, moneyString, ok, orderBy, paged, pageArgs, paginationQuery } from '../../shared/http';
import { notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { addDays, ageOn, businessDate, dateOnly } from '../../shared/dates';
import { getNumberSetting } from '../../shared/settings';
import { fdMaturity } from '../../services/calculators';
import { auditReq } from '../audit/audit.service';
import { assertModeAllowed, settlementMode } from '../transactions/settlement';
import { closeFd, closureQuote, fundFd, loadFd, processFdMaturities } from './fd.service';

export const fdRouter = Router();
fdRouter.use(...staff);

const include = {
  account: { include: { customer: { select: { id: true, customer_no: true, full_name: true } }, balance: true } },
  scheme: true,
  sourced_by: { select: { id: true, employee_code: true, full_name: true, user: { select: { user_roles: { select: { role: { select: { code: true } } } } } } } },
} satisfies Prisma.fd_accountsInclude;

fdRouter.get(
  '/',
  requirePermission('deposits.read'),
  validate(paginationQuery.extend({ status: z.string().optional(), maturingInDays: z.coerce.number().int().min(0).max(365).optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.fd_accountsWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.maturingInDays != null ? { status: 'ACTIVE', maturity_date: { lte: addDays(businessDate(), q.maturingInDays) } } : {}),
      ...(q.search ? { OR: [{ account: { account_no: { contains: q.search } } }, { account: { customer: { full_name: { contains: q.search } } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.fd_accounts.findMany({ where, include, ...pageArgs(q), orderBy: orderBy(q, ['id', 'maturity_date', 'principal']) }),
      prisma.fd_accounts.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

fdRouter.post(
  '/quote',
  requirePermission('deposits.read'),
  validate(z.object({ schemeId: z.coerce.number().int().positive(), amount: moneyString, tenureMonths: z.coerce.number().int().positive(), dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })),
  ah(async (req, res) => {
    const s = await prisma.fd_schemes.findUnique({ where: { id: req.body.schemeId } });
    if (!s) throw notFound('SCHEME_NOT_FOUND');
    if (req.body.tenureMonths < s.min_tenure_months || req.body.tenureMonths > s.max_tenure_months) throw unprocessable('TENURE_OUTSIDE_SCHEME_LIMITS');
    const senior = req.body.dateOfBirth && ageOn(dateOnly(req.body.dateOfBirth), businessDate()) >= (await getNumberSetting('deposits.senior_citizen_age', 60));
    const rate = senior ? D(s.interest_rate).plus(s.senior_citizen_bonus) : D(s.interest_rate);
    const m = fdMaturity(D(req.body.amount), rate, req.body.tenureMonths, s.compounding);
    ok(res, { rate: rate.toFixed(4), compounding: s.compounding, maturityAmount: m.maturityAmount.toFixed(2), interest: m.interest.toFixed(2), seniorCitizen: !!senior });
  }),
);

fdRouter.post('/process-maturities', requirePermission('fd.operate'), ah(async (req, res) => {
  const r = await processFdMaturities(req.auth!.userId);
  await auditReq(req, 'FD_MATURITIES_PROCESSED', 'FD', undefined, r);
  ok(res, r);
}));

fdRouter.get('/:accountId', requirePermission('deposits.read'), ah(async (req, res) => {
  const fd = await prisma.fd_accounts.findUnique({ where: { account_id: Number(req.params.accountId) }, include: { ...include, payout_account: { select: { account_no: true } }, renewed_to: { select: { account_id: true } } } });
  if (!fd) throw notFound('FD_NOT_FOUND');
  let quote = null;
  try { quote = closureQuote(fd as any); } catch { /* not closable */ }
  ok(res, { ...fd, closureQuote: quote });
}));

fdRouter.post(
  '/:accountId/fund',
  requireAnyPermission('fd.operate', 'cash.deposit'),
  validate(z.object({ mode: settlementMode, savingsAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'IN');
    if (req.body.mode === 'SAVINGS_TRANSFER' && !req.auth!.permissions.has('fd.operate')) throw unprocessable('PERMISSION_DENIED');
    const r = await fundFd(Number(req.params.accountId), req.auth!.userId, req.body.mode, req.body.idempotencyKey, req.body.savingsAccountId);
    if (!r.replayed) await auditReq(req, 'FD_FUNDED', 'ACCOUNT', req.params.accountId, { mode: req.body.mode });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

fdRouter.post(
  '/:accountId/close',
  requirePermission('fd.operate'),
  validate(z.object({ mode: z.enum(['CASH', 'SAVINGS_TRANSFER', 'RENEW']), payoutAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'OUT');
    await loadFd(prisma, Number(req.params.accountId));
    const r = await closeFd(Number(req.params.accountId), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'FD_CLOSED', 'ACCOUNT', req.params.accountId, { mode: req.body.mode, amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed });
  }),
);
