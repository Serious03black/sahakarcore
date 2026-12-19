import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idempotencyKey, moneyString, ok, orderBy, paged, pageArgs, paginationQuery } from '../../shared/http';
import { D } from '../../shared/money';
import { businessDate, dateOnly, fmtDate } from '../../shared/dates';
import { auditReq } from '../audit/audit.service';
import { assertModeAllowed, settlementMode } from '../transactions/settlement';
import { agentOutstanding, closeDd, closureQuote, collect, loadDd, missedCollections, remit } from './dd.service';

export const ddRouter = Router();
ddRouter.use(...staff);

ddRouter.get(
  '/',
  requirePermission('deposits.read'),
  validate(paginationQuery.extend({ status: z.string().optional(), agentId: z.coerce.number().int().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.daily_deposit_accountsWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.agentId ? { agent_employee_id: q.agentId } : {}),
      ...(q.search ? { OR: [{ account: { account_no: { contains: q.search } } }, { account: { customer: { full_name: { contains: q.search } } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.daily_deposit_accounts.findMany({
        where,
        include: { scheme: true, agent: { select: { full_name: true } }, account: { include: { customer: { select: { customer_no: true, full_name: true } }, balance: true } } },
        ...pageArgs(q),
        orderBy: orderBy(q, ['id', 'maturity_date']),
      }),
      prisma.daily_deposit_accounts.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

/** Agent's collection sheet for a day: assigned accounts and whether each was collected. */
ddRouter.get(
  '/agent-sheet',
  requirePermission('deposits.read'),
  validate(z.object({ date: dateString.optional(), agentId: z.coerce.number().int().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const date = q.date ? dateOnly(q.date) : businessDate();
    const agentId = q.agentId ?? req.auth!.employeeId!;
    const accounts = await prisma.daily_deposit_accounts.findMany({
      where: { agent_employee_id: agentId, status: 'ACTIVE' },
      include: { account: { include: { customer: { select: { full_name: true, mobile: true } } } }, collections: { where: { collection_date: date, status: 'COLLECTED' } } },
      orderBy: { id: 'asc' },
    });
    const rows = accounts.map((a) => ({
      accountId: a.account_id,
      accountNo: a.account.account_no,
      customer: a.account.customer.full_name,
      mobile: a.account.customer.mobile,
      dailyAmount: a.daily_amount.toFixed(2),
      collected: a.collections.reduce((s, c) => s.plus(c.amount), D(0)).toFixed(2),
      done: a.collections.length > 0,
    }));
    ok(res, { date: fmtDate(date), agentId, rows, outstandingWithAgent: (await agentOutstanding(agentId)).toFixed(2) });
  }),
);

ddRouter.get('/agents/:id/outstanding', requirePermission('deposits.read'), ah(async (req, res) => ok(res, { agentId: Number(req.params.id), outstanding: (await agentOutstanding(Number(req.params.id))).toFixed(2) })));

ddRouter.post(
  '/remit',
  requirePermission('cash.deposit'),
  validate(z.object({ agentEmployeeId: z.coerce.number().int().positive(), amount: moneyString, idempotencyKey })),
  ah(async (req, res) => {
    const r = await remit(req.auth!.userId, req.body.agentEmployeeId, D(req.body.amount), req.body.idempotencyKey);
    if (!r.replayed) await auditReq(req, 'DD_REMITTANCE_RECEIVED', 'EMPLOYEE', req.body.agentEmployeeId, { amount: req.body.amount });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

ddRouter.get('/:accountId', requirePermission('deposits.read'), ah(async (req, res) => {
  const dd = await loadDd(prisma, Number(req.params.accountId));
  const [collections, missed, bal] = await Promise.all([
    prisma.deposit_collection_entries.findMany({ where: { dd_account_id: dd.id }, orderBy: { collection_date: 'desc' }, take: 120, include: { agent: { select: { full_name: true } }, transaction: { select: { txn_no: true } } } }),
    missedCollections(dd),
    prisma.account_balances.findUnique({ where: { account_id: dd.account_id } }),
  ]);
  ok(res, { ...dd, collections, missedDates: missed, balance: bal?.ledger_balance.toFixed(2) ?? '0.00', closureQuote: ['ACTIVE', 'MATURED'].includes(dd.status) ? await closureQuote(dd) : null });
}));

ddRouter.post(
  '/:accountId/collect',
  requirePermission('dd.collect'),
  validate(z.object({ amount: moneyString, idempotencyKey, collectionDate: dateString.optional() })),
  ah(async (req, res) => {
    const r = await collect(Number(req.params.accountId), req.auth!.userId, req.auth!.employeeId!, { ...req.body, amount: D(req.body.amount) });
    if (!r.replayed) await auditReq(req, 'DD_COLLECTED', 'ACCOUNT', req.params.accountId, { amount: req.body.amount });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

ddRouter.post(
  '/:accountId/close',
  requirePermission('dd.operate'),
  validate(z.object({ mode: settlementMode, payoutAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'OUT');
    const r = await closeDd(Number(req.params.accountId), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'DD_CLOSED', 'ACCOUNT', req.params.accountId, { amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed });
  }),
);
