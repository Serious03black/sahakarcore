import { prisma, withTransaction } from '../../database/prisma';
import { logger } from '../../config/logger';
import { conflict, notFound, unauthorized, unprocessable } from '../../shared/errors';
import { D, r2, type Dec } from '../../shared/money';
import { businessDate } from '../../shared/dates';
import { dailyNumber } from '../../shared/sequences';
import { getNumberSetting } from '../../shared/settings';
import { maskAccount, uuid } from '../../shared/crypto';
import { available, lockBalances } from '../ledger/ledger.service';
import { createAndPost, hashRequest, idempotentPosting, postReversal } from '../transactions/txn.service';
import { evaluateLimits } from '../cashier/limits.service';
import { registerHandler, startApproval } from '../approvals/approval.engine';
import { releaseHold } from '../accounts/accounts.routes';
import { notifyUser } from '../notifications/notification.service';
import { provider } from './providers';

async function ownSavings(customerId: number, accountId: number) {
  const acc = await prisma.accounts.findFirst({ where: { id: accountId, customer_id: customerId }, include: { account_type: true } });
  if (!acc || acc.account_type.category !== 'SAVINGS') throw notFound('ACCOUNT_NOT_FOUND');
  if (acc.status !== 'ACTIVE') throw unprocessable('ACCOUNT_NOT_ACTIVE');
  return acc;
}

/** Customer starts an online deposit: creates a gateway order; NOTHING is posted yet. */
export async function createDepositRequest(customerId: number, input: { accountId: number; amount: Dec; idempotencyKey: string }) {
  const existing = await prisma.payment_requests.findUnique({ where: { idempotency_key: input.idempotencyKey } });
  if (existing) {
    if (existing.customer_id !== customerId || !D(existing.amount).equals(input.amount)) throw conflict('IDEMPOTENCY_KEY_REUSED');
    return existing;
  }
  const acc = await ownSavings(customerId, input.accountId);
  await withTransaction((tx) => evaluateLimits(tx, 'ONLINE_DEPOSIT', 'ONLINE', acc.id, input.amount));
  const p = provider();
  const expiryMin = await getNumberSetting('payments.request_expiry_minutes', 30);
  const req = await withTransaction(async (tx) =>
    tx.payment_requests.create({
      data: {
        request_no: await dailyNumber(tx, 'PAY'),
        customer_id: customerId,
        account_id: acc.id,
        direction: 'DEPOSIT',
        amount: r2(input.amount),
        status: 'INITIATED',
        provider: p.name,
        idempotency_key: input.idempotencyKey,
        expires_at: new Date(Date.now() + expiryMin * 60_000),
      },
    }),
  );
  const order = await p.createOrder({ requestNo: req.request_no, amount: req.amount.toFixed(2), customerRef: String(customerId) });
  return prisma.payment_requests.update({ where: { id: req.id }, data: { provider_order_id: order.providerOrderId, status: 'PENDING' } }).then((r) => ({ ...r, checkoutUrl: order.checkoutUrl }));
}

/**
 * Webhook entry point. Stores every event (deduplicated by provider event id),
 * verifies the signature and the amount, then posts the credit exactly once.
 */
export async function handleWebhook(providerName: string, rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
  const p = provider(providerName);
  const verified = p.verifySignature(rawBody, headers);
  let event;
  try {
    event = p.parseEvent(rawBody);
  } catch {
    throw unprocessable('WEBHOOK_PAYLOAD_INVALID');
  }
  const request = await prisma.payment_requests.findUnique({ where: { provider_order_id: event.orderId } });
  const stored = await prisma.payment_gateway_transactions
    .create({
      data: {
        payment_request_id: request?.id,
        provider: p.name,
        // Only a verified event may occupy the (provider, event id) dedupe slot; otherwise a
        // forged call could pre-register a real event id and make the genuine webhook a "duplicate".
        // The claimed id of an unverified call stays visible in the stored payload.
        provider_event_id: verified ? event.eventId : `UNVERIFIED:${uuid()}`,
        provider_txn_id: event.providerTxnId,
        event_type: event.eventType,
        status: event.status,
        amount: /^\d+(\.\d{1,2})?$/.test(event.amount) ? event.amount : null,
        signature_verified: verified,
        payload: rawBody.toString('utf8').slice(0, 4000),
      },
    })
    .catch((e) => {
      if (e?.code === 'P2002') return null; // duplicate delivery: already processed
      throw e;
    });
  if (!verified) throw unauthorized('WEBHOOK_SIGNATURE_INVALID');
  if (!stored) return { duplicate: true };
  if (!request) {
    logger.warn({ orderId: event.orderId }, 'webhook for unknown order');
    return { ignored: true };
  }
  if (request.direction !== 'DEPOSIT') return { ignored: true };
  if (!D(event.amount).equals(request.amount)) {
    await prisma.payment_requests.update({ where: { id: request.id }, data: { status: 'FAILED', failure_reason: 'AMOUNT_MISMATCH' } });
    logger.error({ requestId: request.id }, 'payment amount mismatch');
    return { mismatch: true };
  }
  if (event.status === 'FAILED') {
    if (['INITIATED', 'PENDING'].includes(request.status)) {
      await prisma.payment_requests.update({ where: { id: request.id }, data: { status: 'FAILED', failure_reason: 'GATEWAY_FAILED' } });
      const c = await prisma.customers.findUnique({ where: { id: request.customer_id } });
      await notifyUser(c?.user_id, 'PAYMENT_FAILED', { requestNo: request.request_no });
    }
    await prisma.payment_gateway_transactions.update({ where: { id: stored.id }, data: { processed: true } });
    return { status: 'FAILED' };
  }
  const txn = await postOnlineDeposit(request.id, event.providerTxnId);
  await prisma.payment_gateway_transactions.update({ where: { id: stored.id }, data: { processed: true } });
  return { status: 'SUCCESS', txnNo: txn?.txn_no };
}

/** Idempotent credit of a verified online deposit: Dr Gateway clearing, Cr Savings. */
export async function postOnlineDeposit(requestId: number, providerTxnId?: string) {
  const request = await prisma.payment_requests.findUniqueOrThrow({ where: { id: requestId } });
  if (request.transaction_id) return prisma.transactions.findUnique({ where: { id: request.transaction_id } });
  const system = await systemUserId();
  const key = `PAYMENT:${request.id}`;
  const { txn, replayed } = await idempotentPosting(key, hashRequest({ payment: request.id }), async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_requests WHERE id = ${request.id} FOR UPDATE`;
    const acc = await tx.accounts.findUniqueOrThrow({ where: { id: request.account_id }, include: { account_type: true } });
    const t = await createAndPost(tx, {
      txnType: 'ONLINE_DEPOSIT', channel: 'ONLINE', amount: request.amount, accountId: acc.id,
      narration: `Online deposit ${request.request_no}${providerTxnId ? ` (${providerTxnId})` : ''}`,
      initiatedBy: system, idempotencyKey: key, requestHash: hashRequest({ payment: request.id }), reference: `PAYMENT:${request.id}`, receipt: true,
      lines: [{ mappingKey: 'PAYMENT_GATEWAY_CLEARING', debit: request.amount }, { mappingKey: acc.account_type.control_mapping_key, accountId: acc.id, credit: request.amount }],
    });
    await tx.payment_requests.update({ where: { id: request.id }, data: { status: 'SUCCESS', transaction_id: t.id } });
    return t;
  });
  if (!replayed) {
    const c = await prisma.customers.findUnique({ where: { id: request.customer_id } });
    await notifyUser(c?.user_id, 'PAYMENT_SUCCESS', { requestNo: request.request_no, amount: request.amount.toFixed(2) });
  }
  return txn;
}

let cachedSystemUser: number | null = null;
/** Technical actor used for gateway / scheduled postings (created by the seed). */
export async function systemUserId() {
  if (cachedSystemUser) return cachedSystemUser;
  const u = await prisma.users.findUnique({ where: { username: 'system' } });
  if (!u) throw new Error('System user missing - run the seed');
  cachedSystemUser = u.id;
  return u.id;
}

/** Customer withdrawal request: funds held immediately, approval required per policy, payout by operations. */
export async function createWithdrawalRequest(customerId: number, makerUserId: number, input: { accountId: number; amount: Dec; idempotencyKey: string; beneficiaryName: string; beneficiaryAccount: string; beneficiaryIfsc: string }) {
  const existing = await prisma.payment_requests.findUnique({ where: { idempotency_key: input.idempotencyKey } });
  if (existing) {
    if (existing.customer_id !== customerId || !D(existing.amount).equals(input.amount)) throw conflict('IDEMPOTENCY_KEY_REUSED');
    return existing;
  }
  const acc = await ownSavings(customerId, input.accountId);
  return withTransaction(async (tx) => {
    const bal = (await lockBalances(tx, [acc.id])).get(acc.id)!;
    if (available(bal, acc.minimum_balance).lessThan(input.amount)) throw unprocessable('INSUFFICIENT_BALANCE');
    const policy = await evaluateLimits(tx, 'ONLINE_WITHDRAWAL', 'ONLINE', acc.id, input.amount);
    const req = await tx.payment_requests.create({
      data: {
        request_no: await dailyNumber(tx, 'PAY'),
        customer_id: customerId,
        account_id: acc.id,
        direction: 'WITHDRAWAL',
        amount: r2(input.amount),
        status: 'PENDING_APPROVAL',
        provider: 'bank_payout',
        idempotency_key: input.idempotencyKey,
        beneficiary_name: input.beneficiaryName,
        beneficiary_account: input.beneficiaryAccount,
        beneficiary_ifsc: input.beneficiaryIfsc.toUpperCase(),
      },
    });
    await tx.account_balances.update({ where: { account_id: acc.id }, data: { hold_amount: { increment: r2(input.amount) } } });
    await tx.account_holds.create({ data: { account_id: acc.id, hold_type: 'HOLD', amount: r2(input.amount), reason: `Online withdrawal ${req.request_no}`, reference: `PAYMENT:${req.id}`, created_by: makerUserId } });
    const ar = await startApproval(tx, {
      workflowCode: policy.workflowCode ?? 'ONLINE_WITHDRAWAL',
      entityType: 'PAYMENT_REQUEST',
      entityId: req.id,
      summary: `Online withdrawal ${input.amount.toFixed(2)} from ${acc.account_no} to ${maskAccount(input.beneficiaryAccount)}`,
      amount: input.amount,
      makerUserId,
    });
    return tx.payment_requests.update({ where: { id: req.id }, data: { approval_request_id: ar.id } });
  });
}

/** After approval: Dr Savings, Cr Online withdrawal payable (funds leave the customer's account). */
async function postApprovedWithdrawal(requestId: number, actorUserId: number) {
  const request = await prisma.payment_requests.findUniqueOrThrow({ where: { id: requestId } });
  if (request.transaction_id) return;
  const key = `PAYOUT:${request.id}`;
  await idempotentPosting(key, hashRequest({ payout: request.id }), async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_requests WHERE id = ${request.id} FOR UPDATE`;
    const hold = await tx.account_holds.findFirst({ where: { reference: `PAYMENT:${request.id}`, status: 'ACTIVE' } });
    if (hold) await releaseHold(tx, hold.id, actorUserId);
    const acc = await tx.accounts.findUniqueOrThrow({ where: { id: request.account_id }, include: { account_type: true } });
    const bal = (await lockBalances(tx, [acc.id])).get(acc.id)!;
    if (available(bal, acc.minimum_balance).lessThan(request.amount)) throw unprocessable('INSUFFICIENT_BALANCE');
    const t = await createAndPost(tx, {
      txnType: 'ONLINE_WITHDRAWAL', channel: 'ONLINE', amount: request.amount, accountId: acc.id,
      narration: `Online withdrawal ${request.request_no} to ${maskAccount(request.beneficiary_account)}`,
      initiatedBy: actorUserId, approvedBy: actorUserId, idempotencyKey: key, requestHash: hashRequest({ payout: request.id }), reference: `PAYMENT:${request.id}`, receipt: true,
      lines: [{ mappingKey: acc.account_type.control_mapping_key, accountId: acc.id, debit: request.amount }, { mappingKey: 'ONLINE_WITHDRAWAL_PAYABLE', credit: request.amount }],
    });
    await tx.payment_requests.update({ where: { id: request.id }, data: { status: 'APPROVED', transaction_id: t.id } });
    return t;
  });
  const c = await prisma.customers.findUnique({ where: { id: request.customer_id } });
  await notifyUser(c?.user_id, 'WITHDRAWAL_APPROVED', { requestNo: request.request_no, amount: request.amount.toFixed(2) });
}

/** Operations confirms the bank payout was executed: Dr Online withdrawal payable, Cr Bank. */
export async function markPayoutComplete(requestId: number, userId: number, payoutReference: string) {
  const key = `PAYOUT_DONE:${requestId}`;
  return idempotentPosting(key, hashRequest({ payoutDone: requestId }), async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_requests WHERE id = ${requestId} FOR UPDATE`;
    const r = await tx.payment_requests.findUnique({ where: { id: requestId } });
    if (!r || r.direction !== 'WITHDRAWAL') throw notFound('PAYMENT_REQUEST_NOT_FOUND');
    if (r.status !== 'APPROVED') throw conflict('PAYOUT_NOT_READY');
    const t = await createAndPost(tx, {
      txnType: 'TRANSFER', channel: 'SYSTEM', amount: r.amount, narration: `Bank payout ${r.request_no} ref ${payoutReference}`,
      initiatedBy: userId, idempotencyKey: key, requestHash: hashRequest({ payoutDone: requestId }), reference: `PAYMENT:${r.id}`,
      lines: [{ mappingKey: 'ONLINE_WITHDRAWAL_PAYABLE', debit: r.amount }, { mappingKey: 'BANK_SETTLEMENT', credit: r.amount }],
    });
    await tx.payment_requests.update({ where: { id: r.id }, data: { status: 'PROCESSED', payout_reference: payoutReference.slice(0, 80) } });
    return t;
  });
}

/** Records a gateway settlement into the bank: Dr Bank, Cr Gateway clearing. */
export async function recordSettlement(userId: number, amount: Dec, reference: string, idempotencyKey: string) {
  return idempotentPosting(idempotencyKey, hashRequest({ settlement: reference, amount: amount.toFixed(2) }), async (tx) => {
    const clearingLedger = await tx.ledger_mappings.findUniqueOrThrow({ where: { mapping_key: 'PAYMENT_GATEWAY_CLEARING' } });
    const agg = await tx.journal_lines.aggregate({ where: { ledger_account_id: clearingLedger.ledger_account_id }, _sum: { debit: true, credit: true } });
    const clearing = D(agg._sum.debit ?? 0).minus(agg._sum.credit ?? 0);
    if (amount.greaterThan(clearing)) throw unprocessable('SETTLEMENT_EXCEEDS_CLEARING', `Clearing balance ${clearing.toFixed(2)}`);
    return createAndPost(tx, {
      txnType: 'TRANSFER', channel: 'SYSTEM', amount, narration: `Gateway settlement ${reference}`, initiatedBy: userId, idempotencyKey,
      requestHash: hashRequest({ settlement: reference, amount: amount.toFixed(2) }), reference: `SETTLEMENT:${reference.slice(0, 40)}`,
      lines: [{ mappingKey: 'BANK_SETTLEMENT', debit: amount }, { mappingKey: 'PAYMENT_GATEWAY_CLEARING', credit: amount }],
    });
  });
}

/** Payment reconciliation: expire stale requests, detect verified successes not yet posted (and post them). */
export async function reconcilePayments(runBy: number | null) {
  const expired = await prisma.payment_requests.updateMany({ where: { direction: 'DEPOSIT', status: { in: ['INITIATED', 'PENDING'] }, expires_at: { lt: new Date() } }, data: { status: 'EXPIRED' } });
  const verifiedUnposted = await prisma.payment_gateway_transactions.findMany({ where: { signature_verified: true, status: 'SUCCESS', payment_request: { direction: 'DEPOSIT', transaction_id: null } }, include: { payment_request: true } });
  const repaired: string[] = [];
  for (const ev of verifiedUnposted) {
    if (ev.payment_request && D(ev.amount ?? 0).equals(ev.payment_request.amount)) {
      await postOnlineDeposit(ev.payment_request.id, ev.provider_txn_id ?? undefined);
      repaired.push(ev.payment_request.request_no);
    }
  }
  const successWithoutEvent = await prisma.payment_requests.count({ where: { direction: 'DEPOSIT', status: 'SUCCESS', gateway_events: { none: { signature_verified: true, status: 'SUCCESS' } } } });
  const details = { expired: expired.count, repaired, successWithoutVerifiedEvent: successWithoutEvent };
  const run = await prisma.reconciliation_runs.create({
    data: { run_type: 'PAYMENTS', business_date: businessDate(), status: successWithoutEvent ? 'MISMATCH' : 'OK', checked_count: verifiedUnposted.length, mismatch_count: successWithoutEvent, details: JSON.stringify(details), run_by: runBy },
  });
  return { ...run, details };
}

/** Refund of a successful online deposit: provider refund + ledger reversal of the credit. */
export async function refundDeposit(requestId: number, userId: number, reason: string) {
  const r = await prisma.payment_requests.findUnique({ where: { id: requestId }, include: { gateway_events: { where: { signature_verified: true, status: 'SUCCESS' } } } });
  if (!r || r.direction !== 'DEPOSIT') throw notFound('PAYMENT_REQUEST_NOT_FOUND');
  if (r.status !== 'SUCCESS' || !r.transaction_id) throw conflict('REFUND_NOT_ALLOWED');
  const providerTxnId = r.gateway_events[0]?.provider_txn_id;
  if (!providerTxnId) throw conflict('REFUND_NOT_ALLOWED');
  // Reverse the ledger credit first (fails cleanly if the customer already spent the money).
  await postReversal(r.transaction_id, userId, userId);
  const result = await provider(r.provider).refund({ providerTxnId, amount: r.amount.toFixed(2) });
  await prisma.payment_refunds.create({ data: { payment_request_id: r.id, amount: r.amount, status: result.status, provider_refund_id: result.providerRefundId, reason, created_by: userId } });
  return prisma.payment_requests.update({ where: { id: r.id }, data: { status: result.status === 'SUCCESS' ? 'REFUNDED' : 'REFUND_PENDING' } });
}

registerHandler({
  entityType: 'PAYMENT_REQUEST',
  async onStatus() {
    /* status moves to APPROVED only when the debit is actually posted (fulfil) */
  },
  async onRejected(tx, id, ctx) {
    const r = await tx.payment_requests.update({ where: { id }, data: { status: 'REJECTED', failure_reason: ctx.comments?.slice(0, 255) } });
    const hold = await tx.account_holds.findFirst({ where: { reference: `PAYMENT:${id}`, status: 'ACTIVE' } });
    if (hold) await releaseHold(tx, hold.id, ctx.actorUserId);
    const c = await tx.customers.findUnique({ where: { id: r.customer_id } });
    setImmediate(() => notifyUser(c?.user_id, 'WITHDRAWAL_REJECTED', { requestNo: r.request_no }));
  },
  async onReturned(tx, id, ctx) {
    await this.onRejected(tx, id, ctx);
  },
  async fulfil(id, ctx) {
    await postApprovedWithdrawal(id, ctx.actorUserId);
  },
  async describe(id) {
    const r = await prisma.payment_requests.findUnique({ where: { id }, include: { account: { select: { account_no: true } }, customer: { select: { customer_no: true, full_name: true } } } });
    return r ? { requestNo: r.request_no, status: r.status, amount: r.amount.toFixed(2), accountNo: r.account.account_no, customer: r.customer, beneficiary: `${r.beneficiary_name} / ${maskAccount(r.beneficiary_account)} / ${r.beneficiary_ifsc}`, link: `/payments/${r.id}` } : null;
  },
});
