import { prisma, type Tx } from '../../database/prisma';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { addMonths, businessDate, monthsBetween } from '../../shared/dates';
import { nextAccountNumber } from '../../shared/sequences';
import { fdMaturity, fdPrematureClosure } from '../../services/calculators';
import { createAndPost, hashRequest, idempotentPosting } from '../transactions/txn.service';
import { incomingLeg, outgoingLeg, balanceOf, type SettlementMode } from '../transactions/settlement';
import { activateFd } from '../accounts/opening.service';
import { notifyUser } from '../notifications/notification.service';

export async function loadFd(tx: Tx | typeof prisma, accountId: number) {
  const fd = await tx.fd_accounts.findUnique({ where: { account_id: accountId }, include: { account: { include: { customer: true } }, scheme: true } });
  if (!fd) throw notFound('FD_NOT_FOUND');
  return fd;
}

/** Fund a PENDING_FUNDING FD by cash at the counter or by transfer. */
export async function fundFd(accountId: number, userId: number, mode: SettlementMode, idempotencyKey: string, savingsAccountId?: number) {
  const requestHash = hashRequest({ op: 'FD_FUND', accountId, mode, savingsAccountId });
  return idempotentPosting(idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM fd_accounts WHERE account_id = ${accountId} FOR UPDATE`;
    const fd = await loadFd(tx, accountId);
    if (fd.status !== 'PENDING_FUNDING') throw conflict('FD_ALREADY_FUNDED');
    const leg = await incomingLeg(tx, mode, userId, fd.account.customer_id, fd.principal, savingsAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'FD_FUNDING',
      channel: leg.channel,
      amount: fd.principal,
      accountId,
      counterAccountId: leg.counterAccountId,
      narration: `FD funding ${fd.account.account_no}`,
      initiatedBy: userId,
      idempotencyKey,
      requestHash,
      cashSessionId: leg.cashSessionId,
      reference: `FD:${fd.id}`,
      receipt: true,
      lines: [leg.line, { mappingKey: 'FD_DEPOSITS', accountId, credit: fd.principal }],
    });
    await activateFd(tx, fd.id, userId);
    return txn;
  });
}

export function closureQuote(fd: Awaited<ReturnType<typeof loadFd>>, on = businessDate()) {
  if (!['ACTIVE', 'MATURED'].includes(fd.status) || !fd.start_date || !fd.maturity_date) throw conflict('FD_NOT_ACTIVE');
  const matured = on >= fd.maturity_date;
  if (matured) {
    return { type: 'MATURITY' as const, principal: fd.principal.toFixed(2), interest: D(fd.maturity_amount!).minus(fd.principal).toFixed(2), payout: D(fd.maturity_amount!).toFixed(2), effectiveRate: fd.interest_rate.toFixed(4), monthsCompleted: fd.tenure_months };
  }
  const months = monthsBetween(fd.start_date, on);
  const q = fdPrematureClosure(fd.principal, fd.interest_rate, fd.scheme.premature_penalty_rate, months, fd.scheme.min_lock_in_months, fd.compounding);
  return { type: 'PREMATURE' as const, principal: fd.principal.toFixed(2), interest: q.interest.toFixed(2), payout: q.payout.toFixed(2), effectiveRate: q.effectiveRate.toFixed(4), monthsCompleted: months };
}

/**
 * Close an FD (maturity or premature) paying out to savings or cash, or renew it.
 * Journal: Dr Interest on deposits (interest) + Dr FD liability (principal)
 *          Cr Savings / Cash (payout)   [or Cr new FD on renewal]
 */
export async function closeFd(accountId: number, userId: number, input: { mode: SettlementMode | 'RENEW'; payoutAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'FD_CLOSE', accountId, mode: input.mode, payout: input.payoutAccountId });
  const res = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM fd_accounts WHERE account_id = ${accountId} FOR UPDATE`;
    const fd = await loadFd(tx, accountId);
    const quote = closureQuote(fd);
    const balance = await balanceOf(tx, accountId);
    if (!balance.equals(fd.principal)) throw unprocessable('FD_BALANCE_MISMATCH');
    const interest = D(quote.interest);
    const payout = D(quote.payout);
    const today = businessDate();
    let creditLine;
    let cashSessionId: number | null = null;
    let counterAccountId: number | null = null;
    let channel: 'CASH' | 'TRANSFER' = 'TRANSFER';
    let newFdAccountId: number | null = null;

    if (input.mode === 'RENEW') {
      if (quote.type !== 'MATURITY') throw unprocessable('RENEWAL_ONLY_AT_MATURITY');
      const branch = await tx.branches.findUniqueOrThrow({ where: { id: fd.account.branch_id } });
      const type = await tx.account_types.findUniqueOrThrow({ where: { code: 'FD' } });
      const scheme = await tx.fd_schemes.findFirst({ where: { code: fd.scheme.code, is_active: true }, orderBy: { version: 'desc' } });
      if (!scheme) throw unprocessable('SCHEME_NOT_AVAILABLE');
      const tenure = Math.min(Math.max(fd.tenure_months, scheme.min_tenure_months), scheme.max_tenure_months);
      const newAcc = await tx.accounts.create({
        data: {
          account_no: await nextAccountNumber(tx, branch.code, type.number_code),
          account_type_id: type.id,
          customer_id: fd.account.customer_id,
          branch_id: branch.id,
          opened_on: today,
          holders: { create: { customer_id: fd.account.customer_id, holder_type: 'PRIMARY' } },
          status_history: { create: { to_status: 'ACTIVE', reason: `Renewal of ${fd.account.account_no}`, changed_by: userId } },
        },
      });
      await tx.account_balances.create({ data: { account_id: newAcc.id } });
      const m = fdMaturity(payout, scheme.interest_rate, tenure, scheme.compounding);
      await tx.fd_accounts.create({
        data: {
          account_id: newAcc.id, scheme_id: scheme.id, principal: payout, interest_rate: scheme.interest_rate, compounding: scheme.compounding,
          start_date: today, tenure_months: tenure, maturity_date: addMonths(today, tenure), maturity_amount: m.maturityAmount,
          payout_account_id: fd.payout_account_id, auto_renew: fd.auto_renew, status: 'ACTIVE', renewed_from_id: fd.id,
        },
      });
      newFdAccountId = newAcc.id;
      counterAccountId = newAcc.id;
      creditLine = { mappingKey: 'FD_DEPOSITS', accountId: newAcc.id, credit: payout };
    } else {
      const leg = await outgoingLeg(tx, input.mode, userId, fd.account.customer_id, payout, input.payoutAccountId ?? fd.payout_account_id ?? undefined);
      creditLine = leg.line;
      cashSessionId = leg.cashSessionId;
      counterAccountId = leg.counterAccountId;
      channel = leg.channel;
    }

    const lines = [
      ...(interest.greaterThan(0) ? [{ mappingKey: 'DEPOSIT_INTEREST_EXPENSE', debit: interest }] : []),
      { mappingKey: 'FD_DEPOSITS', accountId, debit: fd.principal },
      creditLine,
    ];
    const txn = await createAndPost(tx, {
      txnType: 'FD_CLOSURE', channel, amount: payout, accountId, counterAccountId,
      narration: `FD ${quote.type === 'MATURITY' ? 'maturity' : 'premature closure'} ${fd.account.account_no}${newFdAccountId ? ' (renewed)' : ''}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, cashSessionId, reference: `FD:${fd.id}`, receipt: true, lines,
    });
    await tx.fd_accounts.update({
      where: { id: fd.id },
      data: {
        status: newFdAccountId ? 'RENEWED' : quote.type === 'MATURITY' ? 'CLOSED' : 'PREMATURE_CLOSED',
        closed_on: today, interest_paid: interest, closure_amount: payout,
      },
    });
    await tx.accounts.update({
      where: { id: accountId },
      data: { status: 'CLOSED', closed_on: today, status_history: { create: { from_status: fd.account.status, to_status: 'CLOSED', reason: `FD ${quote.type.toLowerCase()} closure`, changed_by: userId } } },
    });
    return txn;
  });
  if (!res.replayed) {
    const acc = await prisma.accounts.findUnique({ where: { id: accountId }, include: { customer: true } });
    await notifyUser(acc?.customer.user_id, 'DEPOSIT_MATURED', { accountNo: acc?.account_no, amount: res.txn.amount.toFixed(2) });
  }
  return res;
}

/** Daily job: process matured FDs (auto-renew, auto-payout to savings, else mark MATURED). */
export async function processFdMaturities(systemUserId: number) {
  const due = await prisma.fd_accounts.findMany({ where: { status: 'ACTIVE', maturity_date: { lte: businessDate() } } });
  const results: { accountId: number; outcome: string }[] = [];
  for (const fd of due) {
    try {
      if (fd.auto_renew) {
        await closeFd(fd.account_id, systemUserId, { mode: 'RENEW', idempotencyKey: `AUTO_FD_RENEW:${fd.id}` });
        results.push({ accountId: fd.account_id, outcome: 'RENEWED' });
      } else if (fd.payout_account_id) {
        await closeFd(fd.account_id, systemUserId, { mode: 'SAVINGS_TRANSFER', payoutAccountId: fd.payout_account_id, idempotencyKey: `AUTO_FD_PAYOUT:${fd.id}` });
        results.push({ accountId: fd.account_id, outcome: 'PAID_TO_SAVINGS' });
      } else {
        await prisma.accounts.update({ where: { id: fd.account_id }, data: { status: 'MATURED' } });
        await prisma.fd_accounts.update({ where: { id: fd.id }, data: { status: 'MATURED' } });
        results.push({ accountId: fd.account_id, outcome: 'MARKED_MATURED' });
      }
    } catch (e: any) {
      results.push({ accountId: fd.account_id, outcome: `FAILED:${e?.code ?? e?.message}` });
    }
  }
  return results;
}

