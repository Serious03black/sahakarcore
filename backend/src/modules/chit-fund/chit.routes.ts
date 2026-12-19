import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idempotencyKey, idParam, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { notFound } from '../../shared/errors';
import { auditReq } from '../audit/audit.service';
import { assertModeAllowed, settlementMode } from '../transactions/settlement';
import * as svc from './chit.service';

export const chitRouter = Router();
chitRouter.use(...staff);

chitRouter.get('/schemes', requirePermission('deposits.read'), ah(async (_req, res) => ok(res, await prisma.chit_schemes.findMany({ orderBy: [{ code: 'asc' }, { version: 'desc' }] }))));

chitRouter.get(
  '/groups',
  requirePermission('deposits.read'),
  validate(paginationQuery.extend({ status: z.string().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where = q.status ? { status: q.status } : {};
    const [items, total] = await Promise.all([
      prisma.chit_groups.findMany({ where, include: { scheme: true, _count: { select: { members: true } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.chit_groups.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

chitRouter.post(
  '/groups',
  requirePermission('chit.operate'),
  validate(z.object({ schemeId: z.coerce.number().int().positive(), groupCode: z.string().regex(/^[A-Z0-9-]{3,20}$/), startDate: dateString, auctionDay: z.coerce.number().int().min(1).max(28).default(10) })),
  ah(async (req, res) => {
    const g = await svc.createGroup(req.body);
    await auditReq(req, 'CHIT_GROUP_CREATED', 'CHIT_GROUP', g.id, req.body);
    ok(res, g, 201);
  }),
);

chitRouter.get(
  '/groups/:id',
  requirePermission('deposits.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const g = await prisma.chit_groups.findUnique({
      where: { id: Number(req.params.id) },
      include: {
        scheme: true,
        members: { include: { customer: { select: { customer_no: true, full_name: true } }, account: { select: { account_no: true } }, installments: { orderBy: { month_no: 'asc' } } }, orderBy: { ticket_no: 'asc' } },
        auctions: { orderBy: { month_no: 'asc' }, include: { winner: { select: { ticket_no: true, customer: { select: { full_name: true } } } }, bids: true } },
      },
    });
    if (!g) throw notFound('CHIT_GROUP_NOT_FOUND');
    ok(res, g);
  }),
);

chitRouter.post('/groups/:id/activate', requirePermission('chit.operate'), validate(idParam, 'params'), ah(async (req, res) => {
  const g = await svc.activateGroup(Number(req.params.id));
  await auditReq(req, 'CHIT_GROUP_ACTIVATED', 'CHIT_GROUP', g.id);
  ok(res, g);
}));

chitRouter.post(
  '/groups/:id/auctions',
  requirePermission('chit.operate'),
  validate(idParam, 'params'),
  validate(z.object({ monthNo: z.coerce.number().int().positive(), bids: z.array(z.object({ memberId: z.coerce.number().int().positive(), discountAmount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/) })).max(200).default([]), idempotencyKey })),
  ah(async (req, res) => {
    const r = await svc.conductAuction(Number(req.params.id), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'CHIT_AUCTION_CONDUCTED', 'CHIT_GROUP', req.params.id, { monthNo: req.body.monthNo, bids: req.body.bids.length });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

chitRouter.post(
  '/installments/:id/pay',
  requireAnyPermission('chit.operate', 'cash.deposit'),
  validate(idParam, 'params'),
  validate(z.object({ mode: settlementMode, savingsAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'IN');
    const r = await svc.payInstallment(Number(req.params.id), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'CHIT_INSTALLMENT_PAID', 'CHIT_INSTALLMENT', req.params.id, { amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

chitRouter.get('/defaulters', requirePermission('deposits.read'), ah(async (req, res) => ok(res, await svc.defaulters(req.query.groupId ? Number(req.query.groupId) : undefined))));
