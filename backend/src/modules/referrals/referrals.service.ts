import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma, type Tx } from '../../database/prisma';
import { badRequest, conflict, notFound, unprocessable } from '../../shared/errors';
import { D, r2, ZERO } from '../../shared/money';
import { businessDate } from '../../shared/dates';
import { getBoolSetting, getSetting } from '../../shared/settings';
import { createAndPost, hashRequest, idempotentPosting } from '../transactions/txn.service';
import { notifyUser } from '../notifications/notification.service';

/**
 * Customer referral commission (documented assumptions, for accountant review):
 *  - A customer is linked to ONE referrer, once, by staff, using the referrer's code,
 *    before the new customer has paid any chit installment.
 *  - For every calendar month, the referrer earns `referral.chit_commission_percent` % of the
 *    chit installments the referred customer actually PAID in that month (paid amount less
 *    late fees; dividend adjustments are not cash and are not counted). Payments made before
 *    the referral was linked never count.
 *  - The commission is an expense of the institution, credited to the referrer's oldest active
 *    savings account:  Dr Referral commission expense (5400)  Cr Savings deposits [referrer].
 *    Cash basis: nothing is accrued until it is credited. If the referrer has no active savings
 *    account the commission waits as PENDING_ACCOUNT and is credited on a later run.
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const periodOf = (d: Date) => d.toISOString().slice(0, 7);
export const currentPeriod = () => periodOf(businessDate());
export function previousPeriod(period = currentPeriod()) {
  const [y, m] = period.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
export function assertPeriod(period: string) {
  if (!PERIOD_RE.test(period)) throw badRequest('INVALID_PERIOD', 'Period must be YYYY-MM');
}
function periodBounds(period: string) {
  const [y, m] = period.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
}

/** "Asha Rao Patil" -> "Asha R. P." — enough for the referrer to recognise, no more. */
export function maskName(name: string) {
  const [first, ...rest] = name.trim().split(/\s+/);
  return [first, ...rest.map((w) => `${w[0]}.`)].join(' ');
}

/** Returns the customer's referral code, creating a random unique one on first use. */
export async function ensureReferralCode(customerId: number, db: Tx | typeof prisma = prisma): Promise<string> {
  const c = await db.customers.findUnique({ where: { id: customerId }, select: { referral_code: true } });
  if (!c) throw notFound('CUSTOMER_NOT_FOUND');
  if (c.referral_code) return c.referral_code;
  for (let i = 0; i < 8; i++) {
    const code = Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
    try {
      const r = await db.customers.updateMany({ where: { id: customerId, referral_code: null }, data: { referral_code: code } });
      if (r.count === 1) return code;
      const again = await db.customers.findUniqueOrThrow({ where: { id: customerId }, select: { referral_code: true } });
      if (again.referral_code) return again.referral_code;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
  }
  throw conflict('REFERRAL_CODE_GENERATION_FAILED');
}

/**
 * Links `customerId` to the owner of `referralCode`. Allowed once, only for a customer who has
 * not yet paid any chit installment (a referral is for NEW chit investment).
 */
export async function linkReferrer(db: Tx, customerId: number, referralCode: string) {
  const code = referralCode.trim().toUpperCase();
  const referrer = await db.customers.findFirst({ where: { referral_code: code, deleted_at: null } });
  if (!referrer) throw unprocessable('REFERRAL_CODE_INVALID', 'No customer has this referral code');
  if (referrer.id === customerId) throw unprocessable('REFERRAL_SELF', 'A customer cannot refer themselves');
  if (referrer.status !== 'ACTIVE') throw unprocessable('REFERRER_NOT_ACTIVE', 'The referring customer is not active');
  if (referrer.referred_by_customer_id === customerId) throw unprocessable('REFERRAL_CIRCULAR', 'This customer referred the referrer');
  const me = await db.customers.findUnique({ where: { id: customerId }, select: { referred_by_customer_id: true } });
  if (!me) throw notFound('CUSTOMER_NOT_FOUND');
  if (me.referred_by_customer_id) throw conflict('REFERRER_ALREADY_SET', 'This customer already has a referrer');
  const paid = await db.chit_installments.count({ where: { status: 'PAID', member: { customer_id: customerId } } });
  if (paid) throw unprocessable('REFERRAL_TOO_LATE', 'The customer has already paid chit installments');
  await db.customers.update({ where: { id: customerId }, data: { referred_by_customer_id: referrer.id, referred_at: new Date() } });
  return referrer;
}

/**
 * Calculates the commission for every referred customer for a completed month, then credits
 * everything still pending. Idempotent: (referred customer, period) is unique, and each credit
 * uses an idempotency key, so re-running a month never pays twice.
 */
export async function runMonthlyCommissions(period: string, systemUserId: number) {
  assertPeriod(period);
  if (period >= currentPeriod()) throw unprocessable('PERIOD_NOT_CLOSED', 'Commission is calculated only for completed months');
  if (!(await getBoolSetting('referral.enabled', true))) return { period, created: 0, credited: 0, skipped: 'DISABLED' };
  let rate = ZERO;
  try {
    rate = D(await getSetting('referral.chit_commission_percent', '0')).toDecimalPlaces(4);
  } catch {
    return { period, created: 0, credited: 0, skipped: 'INVALID_RATE' };
  }
  if (!rate.greaterThan(0) || rate.greaterThan(100)) return { period, created: 0, credited: 0, skipped: 'NO_RATE' };

  const { from, to } = periodBounds(period);
  const referred = await prisma.customers.findMany({ where: { referred_by_customer_id: { not: null }, referred_at: { lt: to } }, select: { id: true, referred_by_customer_id: true, referred_at: true } });
  let created = 0;
  for (const c of referred) {
    const since = c.referred_at! > from ? new Date(Date.UTC(c.referred_at!.getUTCFullYear(), c.referred_at!.getUTCMonth(), c.referred_at!.getUTCDate())) : from;
    const paid = await prisma.chit_installments.findMany({
      where: { status: 'PAID', paid_on: { gte: since, lt: to }, member: { customer_id: c.id } },
      select: { paid_amount: true, late_fee: true },
    });
    const base = r2(paid.reduce((s, p) => s.plus(D(p.paid_amount).minus(D(p.late_fee))), ZERO));
    if (!base.greaterThan(0)) continue;
    const amount = r2(base.mul(rate).div(100));
    if (!amount.greaterThan(0)) continue;
    try {
      await prisma.referral_commissions.create({
        data: { referrer_customer_id: c.referred_by_customer_id!, referred_customer_id: c.id, period, base_amount: base, rate_percent: rate, amount },
      });
      created++;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // already calculated
    }
  }
  const credited = await creditPendingCommissions(systemUserId);
  return { period, created, credited };
}

/** Credits every PENDING_ACCOUNT commission whose referrer now has an active savings account. */
export async function creditPendingCommissions(systemUserId: number) {
  const pending = await prisma.referral_commissions.findMany({ where: { status: 'PENDING_ACCOUNT' }, orderBy: { id: 'asc' } });
  let credited = 0;
  for (const rc of pending) {
    const savings = await prisma.accounts.findFirst({
      where: { customer_id: rc.referrer_customer_id, status: 'ACTIVE', account_type: { category: 'SAVINGS' } },
      orderBy: { id: 'asc' },
    });
    if (!savings) continue;
    const key = `REFERRAL_COMMISSION:${rc.id}`;
    const requestHash = hashRequest({ op: 'REFERRAL_COMMISSION', id: rc.id });
    const r = await idempotentPosting(key, requestHash, async (tx) => {
      await tx.$queryRaw`SELECT id FROM referral_commissions WHERE id = ${rc.id} FOR UPDATE`;
      const row = await tx.referral_commissions.findUniqueOrThrow({ where: { id: rc.id } });
      if (row.status !== 'PENDING_ACCOUNT') throw conflict('COMMISSION_ALREADY_CREDITED');
      const txn = await createAndPost(tx, {
        txnType: 'REFERRAL_COMMISSION', channel: 'SYSTEM', amount: row.amount, accountId: savings.id,
        narration: `Referral commission ${row.period}`, initiatedBy: systemUserId, idempotencyKey: key, requestHash,
        reference: `REFERRAL:${row.id}`, receipt: true,
        lines: [
          { mappingKey: 'REFERRAL_COMMISSION_EXPENSE', debit: row.amount, narration: `Referral commission ${row.period}` },
          { mappingKey: 'SAVINGS_DEPOSITS', accountId: savings.id, credit: row.amount },
        ],
      });
      await tx.referral_commissions.update({ where: { id: row.id }, data: { status: 'CREDITED', credited_account_id: savings.id, transaction_id: txn.id, credited_at: new Date() } });
      return txn;
    }).catch((e) => {
      if (e?.code === 'COMMISSION_ALREADY_CREDITED') return null;
      throw e;
    });
    if (r && !r.replayed) {
      credited++;
      const referrer = await prisma.customers.findUnique({ where: { id: rc.referrer_customer_id }, select: { user_id: true } });
      await notifyUser(referrer?.user_id, 'REFERRAL_COMMISSION_CREDITED', { amount: rc.amount.toFixed(2), period: rc.period, accountNo: savings.account_no });
    }
  }
  return credited;
}

/** Customer-facing summary for the REFERRER only. Never includes anything about who referred them. */
export async function referralSummaryFor(customerId: number) {
  const [code, enabled, rate, referrals, commissions, totals] = await Promise.all([
    ensureReferralCode(customerId),
    getBoolSetting('referral.enabled', true),
    getSetting('referral.chit_commission_percent', '0'),
    prisma.customers.findMany({ where: { referred_by_customer_id: customerId }, select: { id: true, full_name: true, referred_at: true }, orderBy: { referred_at: 'desc' } }),
    prisma.referral_commissions.findMany({ where: { referrer_customer_id: customerId }, include: { referred: { select: { full_name: true } }, credited_account: { select: { account_no: true } } }, orderBy: [{ period: 'desc' }, { id: 'desc' }], take: 60 }),
    prisma.referral_commissions.groupBy({ by: ['status'], where: { referrer_customer_id: customerId }, _sum: { amount: true } }),
  ]);
  const sumOf = (s: 'CREDITED' | 'PENDING_ACCOUNT') => D(totals.find((x) => x.status === s)?._sum.amount ?? 0);
  const last = previousPeriod();
  return {
    referralCode: code,
    enabled,
    ratePercent: D(rate).toFixed(2),
    totals: {
      earned: sumOf('CREDITED').plus(sumOf('PENDING_ACCOUNT')).toFixed(2),
      credited: sumOf('CREDITED').toFixed(2),
      pending: sumOf('PENDING_ACCOUNT').toFixed(2),
      lastMonth: commissions.filter((c) => c.period === last).reduce((s, c) => s.plus(c.amount), ZERO).toFixed(2),
      lastMonthPeriod: last,
      referredCustomers: referrals.length,
    },
    referrals: referrals.map((r) => ({ name: maskName(r.full_name), since: r.referred_at })),
    commissions: commissions.map((c) => ({
      id: c.id, period: c.period, referredName: maskName(c.referred.full_name), baseAmount: c.base_amount.toFixed(2), ratePercent: c.rate_percent.toFixed(2),
      amount: c.amount.toFixed(2), status: c.status, creditedAt: c.credited_at, accountNo: c.credited_account?.account_no ?? null,
    })),
  };
}
