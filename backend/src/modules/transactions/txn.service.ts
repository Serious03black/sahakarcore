import type { TxnChannel, TxnStatus, TxnType, transactions } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { prisma, withTransaction, type Tx } from '../../database/prisma';
import { conflict, forbidden, notFound, unprocessable } from '../../shared/errors';
import { businessDate } from '../../shared/dates';
import { sha256 } from '../../shared/crypto';
import { D, r2, type Dec } from '../../shared/money';
import { dailyNumber } from '../../shared/sequences';
import { postJournal, reversalLines, type PostLine } from '../ledger/ledger.service';

export interface CreateTxnInput {
  txnType: TxnType;
  channel: TxnChannel;
  amount: Dec;
  accountId?: number | null;
  counterAccountId?: number | null;
  narration: string;
  initiatedBy: number;
  approvedBy?: number | null;
  idempotencyKey: string;
  requestHash: string;
  cashSessionId?: number | null;
  reference?: string;
  lines: PostLine[];
  receipt?: boolean;
  reversalOfId?: number;
  reversalOfEntryId?: number;
  allowHoldBreach?: boolean;
}

export const hashRequest = (payload: unknown) => sha256(JSON.stringify(payload));

/**
 * Idempotency guard. Returns the existing transaction for a replayed key with
 * the same payload; rejects a reused key carrying a different payload.
 */
export async function findIdempotent(db: Tx | typeof prisma, key: string, requestHash: string): Promise<transactions | null> {
  const existing = await db.transactions.findUnique({ where: { idempotency_key: key } });
  if (!existing) return null;
  if (existing.request_hash !== requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Idempotency key was used for a different request');
  return existing;
}

/** Creates a POSTED transaction and its balanced journal entry in one DB transaction. */
export async function createAndPost(tx: Tx, input: CreateTxnInput): Promise<transactions> {
  const bd = businessDate();
  const txn = await tx.transactions.create({
    data: {
      txn_no: await dailyNumber(tx, 'TXN'),
      idempotency_key: input.idempotencyKey,
      request_hash: input.requestHash,
      txn_type: input.txnType,
      channel: input.channel,
      status: 'POSTED',
      amount: r2(input.amount),
      account_id: input.accountId ?? null,
      counter_account_id: input.counterAccountId ?? null,
      narration: input.narration.slice(0, 255),
      business_date: bd,
      initiated_by: input.initiatedBy,
      approved_by: input.approvedBy ?? null,
      posted_at: new Date(),
      receipt_no: input.receipt ? await dailyNumber(tx, 'RCT') : null,
      reversal_of_id: input.reversalOfId ?? null,
      cash_session_id: input.cashSessionId ?? null,
      reference: input.reference,
    },
  });
  await postJournal(tx, {
    transactionId: txn.id,
    businessDate: bd,
    narration: `${input.txnType} ${txn.txn_no}: ${input.narration}`,
    lines: input.lines,
    postedBy: input.initiatedBy,
    reversalOfEntryId: input.reversalOfEntryId,
    allowHoldBreach: input.allowHoldBreach,
  });
  if (input.cashSessionId) await recordCashMovement(tx, input.cashSessionId, txn.id, input.lines);
  return txn;
}

/** Derive the cash movement (IN / OUT) from the lines that touch the session's cash ledger. */
async function recordCashMovement(tx: Tx, sessionId: number, txnId: number, lines: PostLine[]) {
  const session = await tx.cash_sessions.findUniqueOrThrow({ where: { id: sessionId }, include: { cash_register: true } });
  const cashLedger = session.cash_register.ledger_account_id;
  let net = D(0);
  for (const l of lines) {
    if (l.ledgerAccountId === cashLedger) net = net.plus(D(l.debit ?? 0)).minus(D(l.credit ?? 0));
  }
  if (net.isZero()) return;
  await tx.cash_movements.create({
    data: { cash_session_id: sessionId, transaction_id: txnId, direction: net.greaterThan(0) ? 'IN' : 'OUT', amount: net.abs() },
  });
}

/**
 * Runs `fn` in a financial DB transaction with idempotency: a duplicate
 * request (same key) returns the original transaction and never posts twice,
 * including when two identical requests race each other.
 */
export async function idempotentPosting(key: string, requestHash: string, fn: (tx: Tx) => Promise<transactions>): Promise<{ txn: transactions; replayed: boolean }> {
  const prior = await findIdempotent(prisma, key, requestHash);
  if (prior) return { txn: prior, replayed: true };
  try {
    const txn = await withTransaction(fn);
    return { txn, replayed: false };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target ?? '').includes('idempotency')) {
      const winner = await findIdempotent(prisma, key, requestHash);
      if (winner) return { txn: winner, replayed: true };
    }
    throw e;
  }
}

/** Returns the caller's OPEN cash session for today, or throws. */
export async function requireOpenCashSession(tx: Tx | typeof prisma, userId: number) {
  const session = await tx.cash_sessions.findFirst({
    where: { cashier_user_id: userId, business_date: businessDate(), status: 'OPEN' },
    include: { cash_register: true },
  });
  if (!session) throw unprocessable('CASH_SESSION_NOT_OPEN', 'Open a cash session first');
  return session;
}

/** Lock a transaction row for a status transition. */
export async function lockTxn(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT id FROM transactions WHERE id = ${id} FOR UPDATE`;
  const t = await tx.transactions.findUnique({ where: { id }, include: { journal_entry: true } });
  if (!t) throw notFound('TRANSACTION_NOT_FOUND');
  return t;
}

export async function setStatus(tx: Tx, id: number, from: TxnStatus[], to: TxnStatus, data: Prisma.transactionsUpdateInput = {}) {
  const r = await tx.transactions.updateMany({ where: { id, status: { in: from } }, data: { ...(data as any), status: to } });
  if (r.count !== 1) throw conflict('INVALID_STATUS_TRANSITION');
}

/** Transaction types that may be reversed generically (no product side-effects). */
export const REVERSIBLE: TxnType[] = ['CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'TRANSFER', 'DD_COLLECTION', 'ONLINE_DEPOSIT'];

/** Posts the reversal of a POSTED transaction (called after approval). Idempotent per original. */
export async function postReversal(originalId: number, actorUserId: number, approvedBy: number | null) {
  return withTransaction(async (tx) => {
    const orig = await lockTxn(tx, originalId);
    if (orig.status === 'REVERSED') {
      const existing = await tx.transactions.findUnique({ where: { reversal_of_id: orig.id } });
      if (existing) return existing;
    }
    if (orig.status !== 'POSTED' || !orig.journal_entry) throw conflict('INVALID_STATUS_TRANSITION');
    if (!REVERSIBLE.includes(orig.txn_type)) throw forbidden('REVERSAL_NOT_SUPPORTED');
    // Cash reversals must happen while the original cash session is still open so the
    // drawer's expected balance stays correct; after close, use a new counter transaction.
    let cashSessionId: number | null = null;
    if (orig.cash_session_id) {
      const s = await tx.cash_sessions.findUniqueOrThrow({ where: { id: orig.cash_session_id } });
      if (s.status !== 'OPEN') throw unprocessable('CASH_SESSION_CLOSED_FOR_REVERSAL');
      cashSessionId = s.id;
    }
    const lines = await reversalLines(tx, orig.journal_entry.id);
    const rev = await createAndPost(tx, {
      txnType: 'REVERSAL',
      channel: 'SYSTEM',
      amount: orig.amount,
      accountId: orig.account_id,
      counterAccountId: orig.counter_account_id,
      narration: `Reversal of ${orig.txn_no}`,
      initiatedBy: actorUserId,
      approvedBy,
      idempotencyKey: `REVERSAL:${orig.id}`,
      requestHash: hashRequest({ reversal: orig.id }),
      reference: `REVERSAL_OF:${orig.txn_no}`,
      cashSessionId,
      lines,
      reversalOfId: orig.id,
      reversalOfEntryId: orig.journal_entry.id,
    });
    await setStatus(tx, orig.id, ['POSTED'], 'REVERSED');
    if (orig.txn_type === 'DD_COLLECTION') {
      await tx.deposit_collection_entries.updateMany({ where: { transaction_id: orig.id }, data: { status: 'REVERSED' } });
    }
    return rev;
  });
}
