import express, { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { env, isProd } from '../../config/env';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate, webhookLimiter } from '../../middleware/common';
import { ah, idempotencyKey, idParam, moneyString, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { forbidden, notFound } from '../../shared/errors';
import { D } from '../../shared/money';
import { randomToken } from '../../shared/crypto';
import { auditReq, audit } from '../audit/audit.service';
import { SandboxProvider } from './providers';
import * as svc from './payments.service';

export const paymentsRouter = Router();

/** Provider webhooks: raw body is required for signature verification. Public, rate limited. */
export const webhookRouter = Router();
webhookRouter.post(
  '/:provider',
  webhookLimiter,
  express.raw({ type: '*/*', limit: '256kb' }),
  ah(async (req, res) => {
    const result = await svc.handleWebhook(String(req.params.provider), req.body as Buffer, req.headers);
    await audit({ action: 'PAYMENT_WEBHOOK', entityType: 'PAYMENT', details: result, ip: req.ctx.ip, requestId: req.ctx.requestId });
    ok(res, result);
  }),
);

// ------------------------------------------------------------------ development sandbox checkout (disabled in production)
const sandbox = Router();
sandbox.use((_req, _res, next) => (isProd ? next(forbidden('SANDBOX_DISABLED')) : next()));
sandbox.get(
  '/checkout/:orderId',
  ah(async (req, res) => {
    const r = await prisma.payment_requests.findUnique({ where: { provider_order_id: String(req.params.orderId) } });
    if (!r) throw notFound();
    const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'");
    res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sandbox checkout</title></head>
<body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:16px">
<div style="background:#fef3c7;border:1px solid #f59e0b;padding:8px;border-radius:6px;font-size:13px">DEVELOPMENT SANDBOX - no real money moves. A real gateway replaces this page.</div>
<h2>Pay &#8377;${esc(r.amount.toFixed(2))}</h2><p>Request ${esc(r.request_no)} &middot; status ${esc(r.status)}</p>
<form method="post" action="${esc(req.params.orderId)}/complete"><input type="hidden" name="result" value="success"><button style="padding:10px 16px">Simulate successful payment</button></form><br>
<form method="post" action="${esc(req.params.orderId)}/complete"><input type="hidden" name="result" value="failure"><button style="padding:10px 16px">Simulate failed payment</button></form>
<p><a href="${esc(env.CUSTOMER_PORTAL_URL)}/payments">Back to portal</a></p></body></html>`);
  }),
);
sandbox.post(
  '/checkout/:orderId/complete',
  express.urlencoded({ extended: false }),
  ah(async (req, res) => {
    const r = await prisma.payment_requests.findUnique({ where: { provider_order_id: String(req.params.orderId) } });
    if (!r) throw notFound();
    // Build and sign the webhook exactly as a gateway would, then deliver it to the normal webhook handler.
    const body = Buffer.from(
      JSON.stringify({ event_id: `sbx_evt_${randomToken(10)}`, event: 'payment.updated', order_id: r.provider_order_id, payment_id: `sbx_pay_${randomToken(10)}`, status: req.body.result === 'success' ? 'captured' : 'failed', amount: r.amount.toFixed(2) }),
    );
    const sig = new SandboxProvider().sign(body);
    await svc.handleWebhook('sandbox', body, { 'x-sandbox-signature': sig });
    res.redirect(`${env.CUSTOMER_PORTAL_URL}/payments?ref=${encodeURIComponent(r.request_no)}`);
  }),
);
paymentsRouter.use('/sandbox', sandbox);

// ------------------------------------------------------------------ staff
paymentsRouter.get(
  '/',
  ...staff,
  requirePermission('payments.read'),
  validate(paginationQuery.extend({ direction: z.enum(['DEPOSIT', 'WITHDRAWAL']).optional(), status: z.string().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.payment_requestsWhereInput = {
      ...(q.direction ? { direction: q.direction } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ request_no: { contains: q.search } }, { customer: { full_name: { contains: q.search } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.payment_requests.findMany({ where, include: { account: { select: { account_no: true } }, customer: { select: { customer_no: true, full_name: true } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.payment_requests.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

paymentsRouter.get('/:id', ...staff, requirePermission('payments.read'), validate(idParam, 'params'), ah(async (req, res) => {
  const r = await prisma.payment_requests.findUnique({ where: { id: Number(req.params.id) }, include: { account: { select: { account_no: true } }, customer: { select: { customer_no: true, full_name: true } }, gateway_events: { orderBy: { id: 'desc' } }, refunds: true, transaction: { select: { txn_no: true, status: true } } } });
  if (!r) throw notFound('PAYMENT_REQUEST_NOT_FOUND');
  ok(res, r);
}));

paymentsRouter.post('/:id/payout-complete', ...staff, requirePermission('payments.manage'), validate(idParam, 'params'), validate(z.object({ payoutReference: z.string().trim().min(4).max(80) })), ah(async (req, res) => {
  const r = await svc.markPayoutComplete(Number(req.params.id), req.auth!.userId, req.body.payoutReference);
  await auditReq(req, 'PAYOUT_COMPLETED', 'PAYMENT', req.params.id, req.body);
  ok(res, r.txn);
}));

paymentsRouter.post('/:id/refund', ...staff, requirePermission('payments.manage'), validate(idParam, 'params'), validate(z.object({ reason: z.string().trim().min(5).max(255) })), ah(async (req, res) => {
  const r = await svc.refundDeposit(Number(req.params.id), req.auth!.userId, req.body.reason);
  await auditReq(req, 'PAYMENT_REFUNDED', 'PAYMENT', req.params.id, req.body);
  ok(res, r);
}));

paymentsRouter.post('/settlements', ...staff, requirePermission('payments.manage'), validate(z.object({ amount: moneyString, reference: z.string().trim().min(4).max(60), idempotencyKey })), ah(async (req, res) => {
  const r = await svc.recordSettlement(req.auth!.userId, D(req.body.amount), req.body.reference, req.body.idempotencyKey);
  await auditReq(req, 'GATEWAY_SETTLEMENT', 'PAYMENT', undefined, req.body);
  ok(res, r.txn, 201);
}));

paymentsRouter.post('/reconcile', ...staff, requirePermission('payments.manage'), ah(async (req, res) => {
  const r = await svc.reconcilePayments(req.auth!.userId);
  await auditReq(req, 'PAYMENT_RECONCILIATION', 'RECONCILIATION', r.id, r.details);
  ok(res, r);
}));

