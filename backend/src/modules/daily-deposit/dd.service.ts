import { prisma, type Tx } from '../../database/prisma';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D, r2, ZERO, type Dec } from '../../shared/money';
import { addDays, businessDate, dateOnly, fmtDate, monthsBetween } from '../../shared/dates';
import { ddInterest } from '../../services/calculators';
import { createAndPost, hashRequest, idempotentPosting, requireOpenCashSession } from '../transactions/txn.service';
import { balanceOf, outgoingLeg, type SettlementMode } from '../transactions/settlement';

export async function loadDd(db: Tx | typeof prisma, accountId: number) {
  const dd = await db.daily_deposit_accounts.findUnique({
    where: { account_id: accountId },
    include: { scheme: true, agent: { select: { id: true, full_name: true, employee_code: true } }, account: { include: { customer: true } } },
  });
  if (!dd) throw notFound('DD_NOT_FOUND');
  return dd;
}

/** Expected collection days (Mon-Sat for WORKING_DAYS) between start and `until` that have no collection. */
export async function missedCollections(dd: Awaited<ReturnType<typeof loadDd>>, until = businessDate(), lookbackDays = 60) {
  const from = new Date(Math.max(dd.start_date.getTime(), addDays(until, -lookbackDays).getTime()));
  const entries = await prisma.deposit_collection_entries.findMany({ where: { dd_account_id: dd.id, status: 'COLLECTED', collection_date: { gte: from, lte: until } }, select: { collection_date: true } });
  const collected = new Set(entries.map((e) => fmtDate(e.collection_date)));
  const missed: string[] = [];
  for (let d = from; d < until; d = addDays(d, 1)) {
    if (dd.collection_days === 'WORKING_DAYS' && d.getUTCDay() === 0) continue;
    if (!collected.has(fmtDate(d))) missed.push(fmtDate(d)!);
  }
  return missed;
}

/** Agent records a collection: Dr Collections-in-transit, Cr Daily deposit liability. */
export async function collect(accountId: number, userId: number, employeeId: number, input: { amount: Dec; idempotencyKey: string; collectionDate?: string }) {
  const requestHash = hashRequest({ op: 'DD_COLLECT', accountId, amt: input.amount.toFixed(2), d: input.collectionDate });
  return idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    const dd = await loadDd(tx, accountId);
    if (dd.status !== 'ACTIVE' || dd.account.status !== 'ACTIVE') throw conflict('DD_NOT_ACTIVE');
    const date = input.collectionDate ? dateOnly(input.collectionDate) : businessDate();
    if (date > businessDate() || date < addDays(businessDate(), -7)) throw unprocessable('COLLECTION_DATE_OUT_OF_RANGE');
    if (date > dd.maturity_date) throw unprocessable('DD_MATURED');
    // Partial collections are allowed but never below the scheme minimum.
    if (input.amount.lessThan(dd.scheme.min_daily_amount)) throw unprocessable('AMOUNT_BELOW_MINIMUM');
    const txn = await createAndPost(tx, {
      txnType: 'DD_COLLECTION', channel: 'CASH', amount: input.amount, accountId,
      narration: `Daily deposit collection ${dd.account.account_no} for ${fmtDate(date)}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, reference: `DD:${dd.id}`, receipt: true,
      lines: [
        { mappingKey: 'DD_COLLECTION_IN_TRANSIT', debit: input.amount, narration: `Agent ${employeeId} collection` },
        { mappingKey: 'DD_DEPOSITS', accountId, credit: input.amount },
      ],
    });
    await tx.deposit_collection_entries.create({ data: { dd_account_id: dd.id, collection_date: date, amount: r2(input.amount), agent_employee_id: employeeId, transaction_id: txn.id } });
    return txn;
  });
}

/** Outstanding cash an agent holds = collections posted - remittances received. */
export async function agentOutstanding(employeeId: number) {
  const collected = await prisma.deposit_collection_entries.aggregate({ where: { agent_employee_id: employeeId, status: 'COLLECTED' }, _sum: { amount: true } });
  const remitted = await prisma.transactions.aggregate({ where: { reference: `DD_REMIT:${employeeId}`, status: 'POSTED' }, _sum: { amount: true } });
  return D(collected._sum.amount ?? 0).minus(remitted._sum.amount ?? 0);
}

/** Cashier receives an agent's collected cash: Dr Cash, Cr Collections-in-transit. */
export async function remit(cashierUserId: number, agentEmployeeId: number, amount: Dec, idempotencyKey: string) {
  const requestHash = hashRequest({ op: 'DD_REMIT', agentEmployeeId, amt: amount.toFixed(2) });
  return idempotentPosting(idempotencyKey, requestHash, async (tx) => {
    const session = await requireOpenCashSession(tx, cashierUserId);
    const outstanding = await agentOutstanding(agentEmployeeId);
    if (amount.greaterThan(outstanding)) throw unprocessable('REMITTANCE_EXCEEDS_OUTSTANDING', `Agent holds ${outstanding.toFixed(2)}`);
    const agent = await tx.employees.findUniqueOrThrow({ where: { id: agentEmployeeId } });
    return createAndPost(tx, {
      txnType: 'CASH_DEPOSIT', channel: 'CASH', amount, narration: `Daily deposit remittance from agent ${agent.employee_code}`,
      initiatedBy: cashierUserId, idempotencyKey, requestHash, cashSessionId: session.id, reference: `DD_REMIT:${agentEmployeeId}`, receipt: true,
      lines: [{ ledgerAccountId: session.cash_register.ledger_account_id, debit: amount }, { mappingKey: 'DD_COLLECTION_IN_TRANSIT', credit: amount }],
    });
  });
}

export async function closureQuote(dd: Awaited<ReturnType<typeof loadDd>>, on = businessDate()) {
  const entries = await prisma.deposit_collection_entries.findMany({ where: { dd_account_id: dd.id, status: 'COLLECTED' } });
  const deposited = entries.reduce((a, e) => a.plus(e.amount), ZERO);
  const matured = on >= dd.maturity_date;
  const months = monthsBetween(dd.start_date, on);
  let rate = D(dd.interest_rate);
  if (!matured) rate = months < dd.scheme.min_lock_in_months ? ZERO : rate.minus(dd.scheme.premature_penalty_rate);
  if (rate.isNegative()) rate = ZERO;
  const interest = ddInterest(entries.map((e) => ({ amount: e.amount, date: e.collection_date })), rate, matured ? dd.maturity_date : on);
  return { type: matured ? 'MATURITY' : 'PREMATURE', deposited: deposited.toFixed(2), interest: interest.toFixed(2), payout: deposited.plus(interest).toFixed(2), effectiveRate: rate.toFixed(4), collections: entries.length };
}

export async function closeDd(accountId: number, userId: number, input: { mode: SettlementMode; payoutAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'DD_CLOSE', accountId, mode: input.mode, p: input.payoutAccountId });
  return idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM daily_deposit_accounts WHERE account_id = ${accountId} FOR UPDATE`;
    const dd = await loadDd(tx, accountId);
    if (!['ACTIVE', 'MATURED'].includes(dd.status)) throw conflict('DD_NOT_ACTIVE');
    const q = await closureQuote(dd);
    const balance = await balanceOf(tx, accountId);
    if (!balance.equals(D(q.deposited))) throw unprocessable('DD_BALANCE_MISMATCH');
    if (balance.isZero()) throw unprocessable('NOTHING_TO_PAY');
    const interest = D(q.interest);
    const payout = D(q.payout);
    const leg = await outgoingLeg(tx, input.mode, userId, dd.account.customer_id, payout, input.payoutAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'DD_CLOSURE', channel: leg.channel, amount: payout, accountId, counterAccountId: leg.counterAccountId,
      narration: `Daily deposit ${q.type === 'MATURITY' ? 'maturity' : 'premature closure'} ${dd.account.account_no}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, cashSessionId: leg.cashSessionId, reference: `DD:${dd.id}`, receipt: true,
      lines: [...(interest.greaterThan(0) ? [{ mappingKey: 'DEPOSIT_INTEREST_EXPENSE', debit: interest }] : []), { mappingKey: 'DD_DEPOSITS', accountId, debit: balance }, leg.line],
    });
    const today = businessDate();
    await tx.daily_deposit_accounts.update({ where: { id: dd.id }, data: { status: q.type === 'MATURITY' ? 'CLOSED' : 'PREMATURE_CLOSED', closed_on: today, interest_paid: interest, closure_amount: payout } });
    await tx.accounts.update({ where: { id: accountId }, data: { status: 'CLOSED', closed_on: today, status_history: { create: { from_status: dd.account.status, to_status: 'CLOSED', reason: 'Daily deposit closure', changed_by: userId } } } });
    return txn;
  });
}
