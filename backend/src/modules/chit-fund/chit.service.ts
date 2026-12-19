import { prisma, withTransaction } from '../../database/prisma';
import { badRequest, conflict, notFound, unprocessable } from '../../shared/errors';
import { D, r2, ZERO, type Dec } from '../../shared/money';
import { addMonths, businessDate, dateOnly, daysBetween } from '../../shared/dates';
import { chitAuction } from '../../services/calculators';
import { createAndPost, hashRequest, idempotentPosting } from '../transactions/txn.service';
import { incomingLeg, type SettlementMode } from '../transactions/settlement';
import { notifyUser } from '../notifications/notification.service';

/**
 * Chit accounting (documented assumption, for accountant review):
 *  installment : Dr Cash/Savings (net) + Dr Dividend payable (member's dividend)  Cr Chit subscriptions [member] (gross)
 *  auction     : Dr Chit subscriptions [pool] (chit value)
 *                Cr Winner's savings (prize) + Cr Foreman commission income + Cr Dividend payable
 */

export async function createGroup(input: { schemeId: number; groupCode: string; startDate: string; auctionDay: number }) {
  const scheme = await prisma.chit_schemes.findUnique({ where: { id: input.schemeId } });
  if (!scheme || !scheme.is_active) throw unprocessable('SCHEME_NOT_AVAILABLE');
  if (input.auctionDay < 1 || input.auctionDay > 28) throw badRequest('INVALID_AUCTION_DAY');
  return prisma.chit_groups.create({ data: { scheme_id: scheme.id, group_code: input.groupCode, start_date: dateOnly(input.startDate), auction_day: input.auctionDay } });
}

/** Activate a full group: generates every member's installment schedule. */
export async function activateGroup(groupId: number) {
  return withTransaction(async (tx) => {
    const g = await tx.chit_groups.findUnique({ where: { id: groupId }, include: { scheme: true, members: true } });
    if (!g) throw notFound('CHIT_GROUP_NOT_FOUND');
    if (g.status !== 'FORMING') throw conflict('CHIT_GROUP_NOT_FORMING');
    if (g.members.length !== g.scheme.member_count) throw unprocessable('CHIT_GROUP_NOT_FULL', `${g.members.length}/${g.scheme.member_count} members`);
    const first = new Date(Date.UTC(g.start_date.getUTCFullYear(), g.start_date.getUTCMonth(), g.auction_day));
    for (const m of g.members) {
      await tx.chit_installments.createMany({
        data: Array.from({ length: g.scheme.duration_months }, (_, i) => ({
          member_id: m.id, month_no: i + 1, due_date: addMonths(first, i), gross_amount: g.scheme.installment_amount, net_amount: g.scheme.installment_amount,
        })),
      });
    }
    await tx.chit_auctions.createMany({ data: Array.from({ length: g.scheme.duration_months }, (_, i) => ({ group_id: g.id, month_no: i + 1, auction_date: addMonths(first, i) })) });
    return tx.chit_groups.update({ where: { id: g.id }, data: { status: 'ACTIVE' } });
  });
}

export async function payInstallment(installmentId: number, userId: number, input: { mode: SettlementMode; savingsAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'CHIT_PAY', installmentId, mode: input.mode, s: input.savingsAccountId });
  return idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM chit_installments WHERE id = ${installmentId} FOR UPDATE`;
    const inst = await tx.chit_installments.findUnique({ where: { id: installmentId }, include: { member: { include: { account: true, group: { include: { scheme: true } } } } } });
    if (!inst) throw notFound('INSTALLMENT_NOT_FOUND');
    if (inst.status === 'PAID') throw conflict('INSTALLMENT_ALREADY_PAID');
    const earlier = await tx.chit_installments.count({ where: { member_id: inst.member_id, month_no: { lt: inst.month_no }, status: { notIn: ['PAID', 'WAIVED'] } } });
    if (earlier) throw unprocessable('EARLIER_INSTALLMENTS_UNPAID');
    const today = businessDate();
    const lateFee = daysBetween(inst.due_date, today) > 0 ? D(inst.member.group.scheme.late_fee_per_installment) : ZERO;
    const cashPart = r2(D(inst.net_amount).plus(lateFee));
    const leg = await incomingLeg(tx, input.mode, userId, inst.member.customer_id, cashPart, input.savingsAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'CHIT_INSTALLMENT', channel: leg.channel, amount: cashPart, accountId: inst.member.account_id, counterAccountId: leg.counterAccountId,
      narration: `Chit ${inst.member.group.group_code} ticket ${inst.member.ticket_no} month ${inst.month_no}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, cashSessionId: leg.cashSessionId, reference: `CHIT_INST:${inst.id}`, receipt: true,
      lines: [
        leg.line,
        ...(D(inst.dividend_amount).greaterThan(0) ? [{ mappingKey: 'CHIT_DIVIDEND_PAYABLE', debit: inst.dividend_amount, narration: 'Dividend adjusted' }] : []),
        { mappingKey: 'CHIT_SUBSCRIPTIONS', accountId: inst.member.account_id, credit: inst.gross_amount },
        ...(lateFee.greaterThan(0) ? [{ mappingKey: 'PENAL_INCOME', credit: lateFee, narration: 'Chit late fee' }] : []),
      ],
    });
    await tx.chit_installments.update({ where: { id: inst.id }, data: { status: 'PAID', paid_amount: cashPart, late_fee: lateFee, paid_on: today, transaction_id: txn.id } });
    return txn;
  });
}

/**
 * Conduct the auction for the next month: highest discount wins (ties -> lowest ticket).
 * Prize is paid into the winner's active savings account. In the final month there is
 * no competition: the last eligible member takes the chit at the commission-only discount.
 */
export async function conductAuction(groupId: number, userId: number, input: { monthNo: number; bids: { memberId: number; discountAmount: string }[]; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'CHIT_AUCTION', groupId, ...input, idempotencyKey: undefined });
  const res = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM chit_groups WHERE id = ${groupId} FOR UPDATE`;
    const g = await tx.chit_groups.findUnique({ where: { id: groupId }, include: { scheme: true, members: { include: { customer: true } }, auctions: { orderBy: { month_no: 'asc' } } } });
    if (!g) throw notFound('CHIT_GROUP_NOT_FOUND');
    if (g.status !== 'ACTIVE') throw conflict('CHIT_GROUP_NOT_ACTIVE');
    const auction = g.auctions.find((a) => a.month_no === input.monthNo);
    const nextScheduled = g.auctions.find((a) => a.status === 'SCHEDULED');
    if (!auction || auction.id !== nextScheduled?.id) throw unprocessable('AUCTION_OUT_OF_SEQUENCE');
    if (auction.auction_date > businessDate()) throw unprocessable('AUCTION_DATE_NOT_REACHED');

    const eligible = g.members.filter((m) => m.status === 'ACTIVE');
    if (!eligible.length) throw unprocessable('NO_ELIGIBLE_MEMBERS');
    const isLast = input.monthNo === g.scheme.duration_months || eligible.length === 1;
    const commission = r2(D(g.scheme.chit_value).mul(g.scheme.foreman_commission_rate).div(100));
    let winner = eligible[0];
    let discount: Dec = commission;
    if (!isLast) {
      if (!input.bids.length) throw unprocessable('BIDS_REQUIRED');
      const valid = input.bids.map((b) => {
        const m = eligible.find((e) => e.id === b.memberId);
        if (!m) throw unprocessable('BIDDER_NOT_ELIGIBLE', `member ${b.memberId}`);
        return { member: m, discount: r2(b.discountAmount) };
      });
      valid.sort((a, b) => b.discount.comparedTo(a.discount) || a.member.ticket_no - b.member.ticket_no);
      winner = valid[0].member;
      discount = valid[0].discount;
      for (const b of valid) await tx.chit_bids.create({ data: { auction_id: auction.id, member_id: b.member.id, discount_amount: b.discount, recorded_by: userId } });
    }
    let settle;
    try {
      settle = chitAuction(g.scheme.chit_value, discount, g.scheme.foreman_commission_rate, g.scheme.max_discount_rate, g.scheme.member_count);
    } catch (e: any) {
      throw unprocessable(e.message);
    }
    const payout = await tx.accounts.findFirst({ where: { customer_id: winner.customer_id, status: 'ACTIVE', account_type: { category: 'SAVINGS' } }, orderBy: { id: 'asc' } });
    if (!payout) throw unprocessable('WINNER_SAVINGS_ACCOUNT_REQUIRED');

    const txn = await createAndPost(tx, {
      txnType: 'CHIT_PRIZE_PAYOUT', channel: 'TRANSFER', amount: settle.prize, accountId: winner.account_id, counterAccountId: payout.id,
      narration: `Chit ${g.group_code} month ${input.monthNo} prize to ticket ${winner.ticket_no}`,
      initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash, reference: `CHIT_AUCTION:${auction.id}`, receipt: true,
      lines: [
        { mappingKey: 'CHIT_SUBSCRIPTIONS', debit: g.scheme.chit_value, narration: 'Chit pool released' },
        { mappingKey: 'SAVINGS_DEPOSITS', accountId: payout.id, credit: settle.prize },
        { mappingKey: 'CHIT_COMMISSION_INCOME', credit: settle.commission },
        ...(settle.dividendTotal.greaterThan(0) ? [{ mappingKey: 'CHIT_DIVIDEND_PAYABLE', credit: settle.dividendTotal }] : []),
      ],
    });
    await tx.chit_auctions.update({
      where: { id: auction.id },
      data: {
        status: 'COMPLETED', winning_member_id: winner.id, winning_discount: discount, foreman_commission: settle.commission,
        dividend_total: settle.dividendTotal, dividend_per_member: settle.dividendPerMember, prize_amount: settle.prize, payout_transaction_id: txn.id, conducted_by: userId,
      },
    });
    await tx.chit_members.update({ where: { id: winner.id }, data: { status: 'PRIZED', prized_month: input.monthNo } });
    // Dividend reduces every member's next installment.
    if (!isLast && settle.dividendPerMember.greaterThan(0)) {
      const nextMonth = input.monthNo + 1;
      const next = await tx.chit_installments.findMany({ where: { month_no: nextMonth, member: { group_id: g.id } } });
      for (const n of next) {
        await tx.chit_installments.update({ where: { id: n.id }, data: { dividend_amount: settle.dividendPerMember, net_amount: D(n.gross_amount).minus(settle.dividendPerMember) } });
      }
    }
    if (input.monthNo === g.scheme.duration_months) await tx.chit_groups.update({ where: { id: g.id }, data: { status: 'COMPLETED' } });
    return txn;
  });
  if (!res.replayed) {
    const a = await prisma.chit_auctions.findFirst({ where: { payout_transaction_id: res.txn.id }, include: { winner: { include: { customer: true } } } });
    await notifyUser(a?.winner?.customer.user_id, 'TXN_CREDIT', { accountNo: '', amount: res.txn.amount.toFixed(2), txnNo: res.txn.txn_no, txnType: 'CHIT_PRIZE_PAYOUT' });
  }
  return res;
}

/** Members with 2+ overdue installments are flagged as defaulters. */
export async function defaulters(groupId?: number) {
  const overdue = await prisma.chit_installments.groupBy({
    by: ['member_id'],
    where: { status: { in: ['DUE', 'PARTIAL', 'OVERDUE'] }, due_date: { lt: businessDate() }, ...(groupId ? { member: { group_id: groupId } } : {}) },
    _count: true,
    _sum: { net_amount: true },
  });
  const ids = overdue.filter((o) => o._count >= 2).map((o) => o.member_id);
  const members = await prisma.chit_members.findMany({ where: { id: { in: ids } }, include: { customer: { select: { customer_no: true, full_name: true, mobile: true } }, group: { select: { group_code: true } } } });
  return members.map((m) => ({ ...m, overdueCount: overdue.find((o) => o.member_id === m.id)?._count, overdueAmount: overdue.find((o) => o.member_id === m.id)?._sum.net_amount?.toFixed(2) }));
}
