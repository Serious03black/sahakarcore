import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTransaction } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idParam, ok, orderBy, paged, pageArgs, paginationQuery } from '../../shared/http';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { dateOnly } from '../../shared/dates';
import { getSetting } from '../../shared/settings';
import { auditReq } from '../audit/audit.service';
import { registerHandler, startApproval } from '../approvals/approval.engine';
import { postReversal, REVERSIBLE } from './txn.service';

export const transactionsRouter = Router();
transactionsRouter.use(...staff);

export const txnListInclude = {
  account: { select: { id: true, account_no: true, customer: { select: { id: true, customer_no: true, full_name: true } } } },
  counter_account: { select: { id: true, account_no: true } },
  initiator: { select: { username: true, employee: { select: { full_name: true } } } },
} satisfies Prisma.transactionsInclude;

transactionsRouter.get(
  '/',
  requirePermission('transactions.read'),
  validate(
    paginationQuery.extend({
      type: z.string().optional(),
      status: z.string().optional(),
      channel: z.enum(['CASH', 'ONLINE', 'TRANSFER', 'SYSTEM']).optional(),
      accountId: z.coerce.number().int().optional(),
      from: dateString.optional(),
      to: dateString.optional(),
      mine: z.coerce.boolean().optional(),
    }),
    'query',
  ),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.transactionsWhereInput = {
      ...(q.type ? { txn_type: { in: String(q.type).split(',') as any } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.channel ? { channel: q.channel } : {}),
      ...(q.accountId ? { OR: [{ account_id: q.accountId }, { counter_account_id: q.accountId }] } : {}),
      ...(q.from || q.to ? { business_date: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) } } : {}),
      ...(q.mine ? { initiated_by: req.auth!.userId } : {}),
      ...(q.search ? { OR: [{ txn_no: { contains: q.search } }, { receipt_no: { contains: q.search } }, { account: { account_no: { contains: q.search } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.transactions.findMany({ where, include: txnListInclude, ...pageArgs(q), orderBy: orderBy(q, ['id', 'amount', 'business_date', 'created_at']) }),
      prisma.transactions.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

transactionsRouter.get(
  '/:id',
  requirePermission('transactions.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const t = await prisma.transactions.findUnique({
      where: { id: Number(req.params.id) },
      include: {
        ...txnListInclude,
        journal_entry: { include: { lines: { include: { ledger_account: { select: { code: true, name: true } }, account: { select: { account_no: true } } }, orderBy: { line_no: 'asc' } } } },
        reversal_of: { select: { id: true, txn_no: true } },
        reversed_by: { select: { id: true, txn_no: true } },
        cash_session: { include: { cash_register: { select: { code: true, name: true } } } },
      },
    });
    if (!t) throw notFound('TRANSACTION_NOT_FOUND');
    ok(res, t);
  }),
);

/** Receipt data for printing (the admin UI renders a printable receipt). */
transactionsRouter.get(
  '/:id/receipt',
  requirePermission('transactions.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const t = await prisma.transactions.findUnique({ where: { id: Number(req.params.id) }, include: { ...txnListInclude, cash_session: { include: { cash_register: true } } } });
    if (!t) throw notFound('TRANSACTION_NOT_FOUND');
    if (t.status !== 'POSTED' && t.status !== 'REVERSED') throw conflict('RECEIPT_ONLY_FOR_POSTED');
    ok(res, {
      institution: await getSetting('institution.name', 'SahakarCore'),
      institutionMr: await getSetting('institution.name_mr', ''),
      address: await getSetting('institution.address', ''),
      receiptNo: t.receipt_no,
      txnNo: t.txn_no,
      txnType: t.txn_type,
      channel: t.channel,
      status: t.status,
      amount: t.amount.toFixed(2),
      accountNo: t.account?.account_no,
      customerName: t.account?.customer.full_name,
      customerNo: t.account?.customer.customer_no,
      narration: t.narration,
      businessDate: t.business_date,
      postedAt: t.posted_at,
      counter: t.cash_session?.cash_register.name,
      cashier: t.initiator.employee?.full_name ?? t.initiator.username,
    });
  }),
);

/** Maker-checker reversal: request here, a Manager approves, the engine posts the reversal entry. */
transactionsRouter.post(
  '/:id/reversal-request',
  requirePermission('transactions.reverse'),
  validate(idParam, 'params'),
  validate(z.object({ reason: z.string().trim().min(5).max(255) })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const t = await prisma.transactions.findUnique({ where: { id }, include: { account: true } });
    if (!t) throw notFound('TRANSACTION_NOT_FOUND');
    if (t.status !== 'POSTED') throw conflict('ONLY_POSTED_CAN_BE_REVERSED');
    if (!REVERSIBLE.includes(t.txn_type)) throw forbidden('REVERSAL_NOT_SUPPORTED');
    const reqRow = await withTransaction((tx) =>
      startApproval(tx, {
        workflowCode: 'TXN_REVERSAL',
        entityType: 'TRANSACTION_REVERSAL',
        entityId: id,
        summary: `Reverse ${t.txn_type} ${t.txn_no} (${t.amount.toFixed(2)}) - ${req.body.reason}`,
        amount: t.amount,
        makerUserId: req.auth!.userId,
      }),
    );
    await auditReq(req, 'REVERSAL_REQUESTED', 'TRANSACTION', id, { reason: req.body.reason });
    ok(res, reqRow, 201);
  }),
);

registerHandler({
  entityType: 'TRANSACTION_REVERSAL',
  async onStatus() {
    /* the original transaction stays POSTED until the reversal is actually posted */
  },
  async onRejected() {},
  async onReturned() {},
  async fulfil(txnId, ctx) {
    await postReversal(txnId, ctx.actorUserId, ctx.actorUserId);
  },
  async describe(id) {
    const t = await prisma.transactions.findUnique({ where: { id }, include: { account: { select: { account_no: true } } } });
    return t ? { txnNo: t.txn_no, type: t.txn_type, status: t.status, amount: t.amount.toFixed(2), accountNo: t.account?.account_no, link: `/transactions/${t.id}` } : null;
  },
});
