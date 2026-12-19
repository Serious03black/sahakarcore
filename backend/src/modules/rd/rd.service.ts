import { prisma, type Tx } from '../../database/prisma';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D, r2, ZERO } from '../../shared/money';
import { businessDate, daysBetween } from '../../shared/dates';
import { rdInterestOnPaid, rdPenalty } from '../../services/calculators';
import { createAndPost, hashRequest, idempotentPosting } from '../transactions/txn.service';
import { balanceOf, incomingLeg, outgoingLeg, type SettlementMode } from '../transactions/settlement';
import { notifyUser } from '../notifications/notification.service';

export async function loadRd(db: Tx | typeof prisma, accountId: number) {
  const rd = await db.rd_accounts.findUnique({
    where: { account_id: accountId },
    include: { scheme: true, account: { include: { customer: true } }, installments: { orderBy: { installment_no: 'asc' } } },
  });
  if (!rd) throw notFound('RD_NOT_FOUND');
  return rd;
}

/** Installment view with live penalty and overdue flags (today). */
export function rdDues(rd: Awaited<ReturnType<typeof loadRd>>, today = businessDate()) {
  const rows = rd.installments.map((i) => {
    const unpaid = i.status !== 'PAID' && i.status !== 'WAIVED';
    const penalty = unpaid ? rdPenalty(i.amount, i.due_date, today, rd.scheme.penalty_per_hundred, rd.scheme.grace_days) : i.penalty_amount;
    const overdue = unpaid && daysBetween(i.due_date, today) > rd.scheme.grace_days;
    return { ...i, livePenalty: penalty.toFixed(2), overdue };
  });
  const missed = rows.filter((r) => r.overdue).length;
  const paidCount = rows.filter((r) => r.status === 'PAID').length;
  return { installments: rows, missedInstallments: missed, paidInstallments: paidCount, exceedsMissLimit: missed > rd.scheme.max_missed_installments };
}

export async function payInstallments(accountId: number, userId: number, input: { count: number; mode: SettlementMode; savingsAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'RD_PAY', accountId, ...input, idempotencyKey: undefined });
  const res = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM rd_accounts WHERE account_id = ${accountId} FOR UPDATE`;
    const rd = await loadRd(tx, accountId);
    if (rd.status !== 'ACTIVE' || rd.account.status !== 'ACTIVE') throw conflict('RD_NOT_ACTIVE');
    const today = businessDate();
    const unpaid = rd.installments.filter((i) => i.status !== 'PAID' && i.status !== 'WAIVED').slice(0, input.count);
    if (!unpaid.length) throw unprocessable('NO_INSTALLMENTS_DUE');
    if (unpaid.length < input.count) throw unprocessable('TOO_MANY_INSTALLMENTS');
    const principal = unpaid.reduce((a, i) => a.plus(i.amount), ZERO);
    const penalties = unpaid.map((i) => rdPenalty(i.amount, i.due_date, today, rd.scheme.penalty_per_hundred, rd.scheme.grace_days));
    const penaltyTotal = penalties.reduce((a, p) => a.plus(p), ZERO);
    const total = r2(principal.plus(penaltyTotal));
    const leg = await incomingLeg(tx, input.mode, userId, rd.account.customer_id, total, input.savingsAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'RD_INSTALLMENT', channel: leg.channel, amount: total, accountId, counterAccountId: leg.counterAccountId,
      narration: `RD ${rd.account.account_no} installment(s) ${unpaid.map((i) => i.installment_no).join(',')}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, cashSessionId: leg.cashSessionId, reference: `RD:${rd.id}`, receipt: true,
      lines: [
        leg.line,
        { mappingKey: 'RD_DEPOSITS', accountId, credit: principal },
        ...(penaltyTotal.greaterThan(0) ? [{ mappingKey: 'PENAL_INCOME', credit: penaltyTotal, narration: 'RD late payment penalty' }] : []),
      ],
    });
    for (const [idx, inst] of unpaid.entries()) {
      await tx.rd_installments.update({ where: { id: inst.id }, data: { status: 'PAID', paid_amount: inst.amount, penalty_amount: penalties[idx], paid_on: today, transaction_id: txn.id } });
    }
    return txn;
  });
  return res;
}

export async function closureQuote(rd: Awaited<ReturnType<typeof loadRd>>, on = businessDate()) {
  const paid = rd.installments.filter((i) => i.status === 'PAID').map((i) => ({ amount: i.amount, dueDate: i.due_date }));
  const deposited = paid.reduce((a, p) => a.plus(p.amount), ZERO);
  const matured = on >= rd.maturity_date;
  const rate = matured ? D(rd.interest_rate) : D(rd.interest_rate).minus(rd.scheme.premature_penalty_rate);
  const effective = rate.isNegative() ? ZERO : rate;
  const interest = rdInterestOnPaid(paid, effective, matured ? rd.maturity_date : on, rd.compounding);
  return { type: matured ? 'MATURITY' : 'PREMATURE', deposited: deposited.toFixed(2), interest: interest.toFixed(2), payout: deposited.plus(interest).toFixed(2), effectiveRate: effective.toFixed(4) };
}

export async function closeRd(accountId: number, userId: number, input: { mode: SettlementMode; payoutAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'RD_CLOSE', accountId, mode: input.mode, p: input.payoutAccountId });
  const res = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM rd_accounts WHERE account_id = ${accountId} FOR UPDATE`;
    const rd = await loadRd(tx, accountId);
    if (!['ACTIVE', 'MATURED'].includes(rd.status)) throw conflict('RD_NOT_ACTIVE');
    const q = await closureQuote(rd);
    const balance = await balanceOf(tx, accountId);
    if (!balance.equals(D(q.deposited))) throw unprocessable('RD_BALANCE_MISMATCH');
    if (balance.isZero()) throw unprocessable('NOTHING_TO_PAY');
    const interest = D(q.interest);
    const payout = D(q.payout);
    const leg = await outgoingLeg(tx, input.mode, userId, rd.account.customer_id, payout, input.payoutAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'RD_CLOSURE', channel: leg.channel, amount: payout, accountId, counterAccountId: leg.counterAccountId,
      narration: `RD ${q.type === 'MATURITY' ? 'maturity' : 'premature closure'} ${rd.account.account_no}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, cashSessionId: leg.cashSessionId, reference: `RD:${rd.id}`, receipt: true,
      lines: [...(interest.greaterThan(0) ? [{ mappingKey: 'DEPOSIT_INTEREST_EXPENSE', debit: interest }] : []), { mappingKey: 'RD_DEPOSITS', accountId, debit: balance }, leg.line],
    });
    const today = businessDate();
    await tx.rd_accounts.update({ where: { id: rd.id }, data: { status: q.type === 'MATURITY' ? 'CLOSED' : 'PREMATURE_CLOSED', closed_on: today, interest_paid: interest, closure_amount: payout } });
    await tx.accounts.update({ where: { id: accountId }, data: { status: 'CLOSED', closed_on: today, status_history: { create: { from_status: rd.account.status, to_status: 'CLOSED', reason: `RD ${q.type.toLowerCase()} closure`, changed_by: userId } } } });
    return txn;
  });
  if (!res.replayed) {
    const acc = await prisma.accounts.findUnique({ where: { id: accountId }, include: { customer: true } });
    await notifyUser(acc?.customer.user_id, 'DEPOSIT_MATURED', { accountNo: acc?.account_no, amount: res.txn.amount.toFixed(2) });
  }
  return res;
}

/** Daily job: flag overdue installments. */
export async function markOverdueRdInstallments() {
  const schemes = await prisma.rd_schemes.findMany();
  let updated = 0;
  for (const s of schemes) {
    const cutoff = new Date(businessDate().getTime() - s.grace_days * 86_400_000);
    const r = await prisma.rd_installments.updateMany({ where: { status: 'DUE', due_date: { lt: cutoff }, rd_account: { scheme_id: s.id, status: 'ACTIVE' } }, data: { status: 'OVERDUE' } });
    updated += r.count;
  }
  return updated;
}
