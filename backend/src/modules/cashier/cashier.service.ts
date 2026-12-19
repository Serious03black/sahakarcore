import { prisma, withTransaction, type Tx } from '../../database/prisma';
import { conflict, forbidden, notFound, unprocessable } from '../../shared/errors';
import { D, r2, ZERO, type Dec } from '../../shared/money';
import { businessDate } from '../../shared/dates';
import { dailyNumber } from '../../shared/sequences';
import { getNumberSetting } from '../../shared/settings';
import { available, lockBalances, postJournal } from '../ledger/ledger.service';
import { createAndPost, hashRequest, idempotentPosting, lockTxn, requireOpenCashSession, setStatus } from '../transactions/txn.service';
import { evaluateLimits } from './limits.service';
import { registerHandler, startApproval } from '../approvals/approval.engine';
import { releaseHold } from '../accounts/accounts.routes';
import { notifyUser } from '../notifications/notification.service';

async function loadAccount(tx: Tx, accountId: number) {
  const acc = await tx.accounts.findUnique({ where: { id: accountId }, include: { account_type: true, customer: true } });
  if (!acc) throw notFound('ACCOUNT_NOT_FOUND');
  return acc;
}

async function notifyTxn(accountId: number, eventCode: 'TXN_CREDIT' | 'TXN_DEBIT', txn: { amount: Dec; txn_no: string; txn_type: string }) {
  const acc = await prisma.accounts.findUnique({ where: { id: accountId }, include: { customer: true } });
  if (acc) await notifyUser(acc.customer.user_id, eventCode, { accountNo: acc.account_no, amount: D(txn.amount).toFixed(2), txnNo: txn.txn_no, txnType: txn.txn_type });
}

// ------------------------------------------------------------------ sessions

export async function openSession(userId: number, registerId: number, openingBalance: Dec) {
  return withTransaction(async (tx) => {
    const reg = await tx.cash_registers.findUnique({ where: { id: registerId } });
    if (!reg || !reg.is_active) throw notFound('CASH_REGISTER_NOT_FOUND');
    const mine = await tx.cash_sessions.findFirst({ where: { cashier_user_id: userId, status: 'OPEN' } });
    if (mine) throw conflict('CASH_SESSION_ALREADY_OPEN');
    const bd = businessDate();
    const existing = await tx.cash_sessions.findUnique({ where: { cash_register_id_business_date: { cash_register_id: registerId, business_date: bd } } });
    if (existing) throw conflict('REGISTER_ALREADY_USED_TODAY');
    const prev = await tx.cash_sessions.findFirst({ where: { cash_register_id: registerId, status: { in: ['CLOSED', 'VERIFIED'] } }, orderBy: { business_date: 'desc' } });
    const session = await tx.cash_sessions.create({ data: { cash_register_id: registerId, cashier_user_id: userId, business_date: bd, opening_balance: r2(openingBalance) } });
    const expectedOpening = prev?.actual_closing ?? ZERO;
    return { session, previousClosing: expectedOpening.toFixed(2), openingDifference: r2(openingBalance).minus(expectedOpening).toFixed(2) };
  });
}

export async function sessionSummary(sessionId: number) {
  const s = await prisma.cash_sessions.findUnique({ where: { id: sessionId }, include: { cash_register: true, cashier: { select: { username: true, employee: { select: { full_name: true } } } } } });
  if (!s) throw notFound('CASH_SESSION_NOT_FOUND');
  const moves = await prisma.cash_movements.groupBy({ by: ['direction'], where: { cash_session_id: sessionId }, _sum: { amount: true }, _count: true });
  const cashIn = D(moves.find((m) => m.direction === 'IN')?._sum.amount ?? 0);
  const cashOut = D(moves.find((m) => m.direction === 'OUT')?._sum.amount ?? 0);
  return {
    ...s,
    cashIn: cashIn.toFixed(2),
    cashOut: cashOut.toFixed(2),
    receipts: moves.find((m) => m.direction === 'IN')?._count ?? 0,
    payments: moves.find((m) => m.direction === 'OUT')?._count ?? 0,
    expectedBalance: D(s.opening_balance).plus(cashIn).minus(cashOut).toFixed(2),
  };
}

const DENOMS = ['2000', '500', '200', '100', '50', '20', '10', '5', '2', '1', 'coins'];

export async function closeSession(userId: number, denominations: Record<string, number>, coinsAmount: string | undefined, remarks?: string) {
  const session = await requireOpenCashSession(prisma, userId);
  let actual = ZERO;
  for (const [k, count] of Object.entries(denominations)) {
    if (!DENOMS.includes(k) || k === 'coins' || !Number.isInteger(count) || count < 0) throw unprocessable('INVALID_DENOMINATION', k);
    actual = actual.plus(D(k).mul(count));
  }
  if (coinsAmount) actual = actual.plus(D(coinsAmount));
  const summary = await sessionSummary(session.id);
  const expected = D(summary.expectedBalance);
  const diff = actual.minus(expected);

  return withTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM cash_sessions WHERE id = ${session.id} FOR UPDATE`;
    const fresh = await tx.cash_sessions.findUniqueOrThrow({ where: { id: session.id } });
    if (fresh.status !== 'OPEN') throw conflict('CASH_SESSION_NOT_OPEN');
    if (!diff.isZero()) {
      const cashLedger = session.cash_register.ledger_account_id;
      const amount = diff.abs();
      await createAndPost(tx, {
        txnType: 'CASH_DIFFERENCE',
        channel: 'CASH',
        amount,
        narration: `Cash ${diff.isNegative() ? 'shortage' : 'excess'} at close of ${session.cash_register.code}`,
        initiatedBy: userId,
        idempotencyKey: `CASHDIFF:${session.id}`,
        requestHash: hashRequest({ session: session.id, diff: diff.toFixed(2) }),
        cashSessionId: session.id,
        reference: `CASH_SESSION:${session.id}`,
        lines: diff.isNegative()
          ? [{ mappingKey: 'CASH_DIFFERENCE', debit: amount }, { ledgerAccountId: cashLedger, credit: amount }]
          : [{ ledgerAccountId: cashLedger, debit: amount }, { mappingKey: 'CASH_DIFFERENCE', credit: amount }],
      });
    }
    return tx.cash_sessions.update({
      where: { id: session.id },
      data: { status: 'CLOSED', closed_at: new Date(), expected_closing: expected, actual_closing: actual, difference: diff, denominations: JSON.stringify({ ...denominations, coins: coinsAmount ?? '0' }), remarks },
    });
  });
}

export async function verifySession(sessionId: number, verifierId: number, remarks?: string) {
  const s = await prisma.cash_sessions.findUnique({ where: { id: sessionId } });
  if (!s) throw notFound('CASH_SESSION_NOT_FOUND');
  if (s.cashier_user_id === verifierId) throw forbidden('SELF_VERIFICATION_NOT_ALLOWED');
  if (s.status !== 'CLOSED') throw conflict('CASH_SESSION_NOT_CLOSED');
  return prisma.cash_sessions.update({ where: { id: sessionId }, data: { status: 'VERIFIED', verified_by: verifierId, verified_at: new Date(), remarks: remarks ?? s.remarks } });
}

export async function differenceNeedsVerification(diff: Dec) {
  const limit = await getNumberSetting('cash.max_difference_without_verification', 0);
  return diff.abs().greaterThan(limit);
}

// ------------------------------------------------------------------ deposits / withdrawals

export async function cashDeposit(userId: number, input: { accountId: number; amount: Dec; idempotencyKey: string; narration?: string; depositorName?: string }) {
  const requestHash = hashRequest({ op: 'CASH_DEPOSIT', a: input.accountId, amt: input.amount.toFixed(2) });
  const result = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    const session = await requireOpenCashSession(tx, userId);
    const acc = await loadAccount(tx, input.accountId);
    if (!acc.account_type.allow_cash_deposit) throw unprocessable('CASH_DEPOSIT_NOT_ALLOWED_FOR_PRODUCT');
    if (acc.status !== 'ACTIVE') throw unprocessable('ACCOUNT_NOT_ACTIVE');
    await evaluateLimits(tx, 'CASH_DEPOSIT', 'CASH', acc.id, input.amount);
    return createAndPost(tx, {
      txnType: 'CASH_DEPOSIT',
      channel: 'CASH',
      amount: input.amount,
      accountId: acc.id,
      narration: input.narration || `Cash deposit${input.depositorName ? ` by ${input.depositorName}` : ''}`,
      initiatedBy: userId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      cashSessionId: session.id,
      receipt: true,
      lines: [
        { ledgerAccountId: session.cash_register.ledger_account_id, debit: input.amount },
        { mappingKey: acc.account_type.control_mapping_key, accountId: acc.id, credit: input.amount },
      ],
    });
  });
  if (!result.replayed) await notifyTxn(input.accountId, 'TXN_CREDIT', result.txn);
  return result;
}

export async function cashWithdrawal(userId: number, input: { accountId: number; amount: Dec; idempotencyKey: string; narration?: string }) {
  const requestHash = hashRequest({ op: 'CASH_WITHDRAWAL', a: input.accountId, amt: input.amount.toFixed(2) });
  const result = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    const session = await requireOpenCashSession(tx, userId);
    const acc = await loadAccount(tx, input.accountId);
    if (!acc.account_type.allow_cash_withdrawal) throw unprocessable('CASH_WITHDRAWAL_NOT_ALLOWED_FOR_PRODUCT');
    if (acc.status !== 'ACTIVE') throw unprocessable('ACCOUNT_NOT_ACTIVE');
    const bal = (await lockBalances(tx, [acc.id])).get(acc.id)!;
    if (available(bal, acc.minimum_balance).lessThan(input.amount)) throw unprocessable('INSUFFICIENT_BALANCE');
    const policy = await evaluateLimits(tx, 'CASH_WITHDRAWAL', 'CASH', acc.id, input.amount);

    if (policy.requiresApproval) {
      // Reserve the funds with a hold and route to the configured approver.
      const txn = await tx.transactions.create({
        data: {
          txn_no: await dailyNumber(tx, 'TXN'),
          idempotency_key: input.idempotencyKey,
          request_hash: requestHash,
          txn_type: 'CASH_WITHDRAWAL',
          channel: 'CASH',
          status: 'PENDING_APPROVAL',
          amount: r2(input.amount),
          account_id: acc.id,
          narration: input.narration || 'Cash withdrawal',
          business_date: businessDate(),
          initiated_by: userId,
          cash_session_id: session.id,
        },
      });
      await tx.account_balances.update({ where: { account_id: acc.id }, data: { hold_amount: { increment: r2(input.amount) } } });
      await tx.account_holds.create({ data: { account_id: acc.id, hold_type: 'HOLD', amount: r2(input.amount), reason: `Pending withdrawal ${txn.txn_no}`, reference: `TXN:${txn.id}`, created_by: userId } });
      const req = await startApproval(tx, {
        workflowCode: policy.workflowCode!,
        entityType: 'TRANSACTION',
        entityId: txn.id,
        summary: `Cash withdrawal ${input.amount.toFixed(2)} from ${acc.account_no} (${acc.customer.full_name})`,
        amount: input.amount,
        makerUserId: userId,
      });
      return tx.transactions.update({ where: { id: txn.id }, data: { approval_request_id: req.id } });
    }
    return postWithdrawal(tx, acc, session, input.amount, userId, input.idempotencyKey, requestHash, input.narration, null);
  });
  if (!result.replayed && result.txn.status === 'POSTED') await notifyTxn(input.accountId, 'TXN_DEBIT', result.txn);
  return result;
}

async function postWithdrawal(
  tx: Tx,
  acc: Awaited<ReturnType<typeof loadAccount>>,
  session: Awaited<ReturnType<typeof requireOpenCashSession>>,
  amount: Dec,
  userId: number,
  key: string,
  requestHash: string,
  narration: string | undefined,
  approvedBy: number | null,
) {
  return createAndPost(tx, {
    txnType: 'CASH_WITHDRAWAL',
    channel: 'CASH',
    amount,
    accountId: acc.id,
    narration: narration || 'Cash withdrawal',
    initiatedBy: userId,
    approvedBy,
    idempotencyKey: key,
    requestHash,
    cashSessionId: session.id,
    receipt: true,
    lines: [
      { mappingKey: acc.account_type.control_mapping_key, accountId: acc.id, debit: amount },
      { ledgerAccountId: session.cash_register.ledger_account_id, credit: amount },
    ],
  });
}

/**
 * Pay out an APPROVED high-value withdrawal. The approval and the posting are
 * separate steps; this is idempotent (a POSTED transaction is returned as-is).
 */
export async function payApprovedWithdrawal(txnId: number, userId: number) {
  const txn = await withTransaction(async (tx) => {
    const t = await lockTxn(tx, txnId);
    if (t.status === 'POSTED') return t;
    if (t.txn_type !== 'CASH_WITHDRAWAL' || t.status !== 'APPROVED') throw conflict('INVALID_STATUS_TRANSITION');
    const session = await requireOpenCashSession(tx, userId);
    const acc = await loadAccount(tx, t.account_id!);
    if (acc.status !== 'ACTIVE') throw unprocessable('ACCOUNT_NOT_ACTIVE');
    const hold = await tx.account_holds.findFirst({ where: { reference: `TXN:${t.id}`, status: 'ACTIVE' } });
    if (hold) await releaseHold(tx, hold.id, userId);
    const bal = (await lockBalances(tx, [acc.id])).get(acc.id)!;
    if (available(bal, acc.minimum_balance).lessThan(t.amount)) throw unprocessable('INSUFFICIENT_BALANCE');
    // Post the journal against the existing transaction row.
    await postJournal(tx, {
      transactionId: t.id,
      businessDate: businessDate(),
      narration: `CASH_WITHDRAWAL ${t.txn_no}: ${t.narration ?? ''}`,
      postedBy: userId,
      lines: [
        { mappingKey: acc.account_type.control_mapping_key, accountId: acc.id, debit: t.amount },
        { ledgerAccountId: session.cash_register.ledger_account_id, credit: t.amount },
      ],
    });
    await tx.cash_movements.create({ data: { cash_session_id: session.id, transaction_id: t.id, direction: 'OUT', amount: t.amount } });
    await setStatus(tx, t.id, ['APPROVED'], 'POSTED', {
      posted_at: new Date(),
      business_date: businessDate(),
      receipt_no: await dailyNumber(tx, 'RCT'),
      cash_session_id: session.id,
    } as any);
    return tx.transactions.findUniqueOrThrow({ where: { id: t.id } });
  });
  await notifyTxn(txn.account_id!, 'TXN_DEBIT', txn);
  return txn;
}

// ------------------------------------------------------------------ approval handlers

registerHandler({
  entityType: 'TRANSACTION',
  async onStatus(tx, id, status, ctx) {
    if (status === 'APPROVED') await setStatus(tx, id, ['PENDING_APPROVAL'], 'APPROVED', { approved_by: ctx.actorUserId } as any);
  },
  async onRejected(tx, id, ctx) {
    await setStatus(tx, id, ['PENDING_APPROVAL'], 'REJECTED', { failure_reason: ctx.comments?.slice(0, 255) } as any);
    const hold = await tx.account_holds.findFirst({ where: { reference: `TXN:${id}`, status: 'ACTIVE' } });
    if (hold) await releaseHold(tx, hold.id, ctx.actorUserId);
  },
  async onReturned(tx, id, ctx) {
    // A returned withdrawal cannot be "corrected"; treat as rejected and release funds.
    await this.onRejected(tx, id, ctx);
  },
  async fulfil() {
    // Cash is handed over physically: the cashier posts via POST /cashier/withdrawals/:id/pay.
  },
  async describe(id) {
    const t = await prisma.transactions.findUnique({ where: { id }, include: { account: { include: { customer: { select: { customer_no: true, full_name: true } } } } } });
    return t ? { txnNo: t.txn_no, type: t.txn_type, status: t.status, amount: t.amount.toFixed(2), accountNo: t.account?.account_no, customer: t.account?.customer, link: `/transactions/${t.id}` } : null;
  },
});
