import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma, type Tx } from '../../database/prisma';
import { badRequest, conflict, notFound, unprocessable } from '../../shared/errors';
import { D, r2, ZERO } from '../../shared/money';
import { addMonths, businessDate, dateOnly } from '../../shared/dates';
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
 * not yet paid any chit installment or funded an FD (a referral is for NEW investments).
 */
export async function linkReferrer(db: Tx, customerId: number, referralCode: string) {
  const code = referralCode.trim().toUpperCase();
  const referrer = await db.customers.findFirst({ where: { referral_code: code, deleted_at: null } });
  if (!referrer) throw unprocessable('REFERRAL_CODE_INVALID', 'No customer has this referral code');
  if (referrer.id === customerId) throw unprocessable('REFERRAL_SELF', 'A customer cannot refer themselves');
  if (['INACTIVE', 'BLOCKED'].includes(referrer.status)) throw unprocessable('REFERRER_NOT_ACTIVE', 'The referring customer is not active');
  if (referrer.referred_by_customer_id === customerId) throw unprocessable('REFERRAL_CIRCULAR', 'This customer referred the referrer');
  const me = await db.customers.findUnique({ where: { id: customerId }, select: { referred_by_customer_id: true } });
  if (!me) throw notFound('CUSTOMER_NOT_FOUND');
  if (me.referred_by_customer_id) throw conflict('REFERRER_ALREADY_SET', 'This customer already has a referrer');
  const [paidChits, fundedFds] = await Promise.all([
    db.chit_installments.count({ where: { status: 'PAID', member: { customer_id: customerId } } }),
    db.fd_accounts.count({ where: { status: { not: 'PENDING_FUNDING' }, account: { customer_id: customerId } } }),
  ]);
  if (paidChits || fundedFds) throw unprocessable('REFERRAL_TOO_LATE', 'The customer already has active investments');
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
        data: { referrer_customer_id: c.referred_by_customer_id!, referred_customer_id: c.id, source_type: 'CHIT', dedupe_key: `CHIT:${c.id}:${period}`, period, base_amount: base, rate_percent: rate, amount },
      });
      created++;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // already calculated
    }
  }
  const credited = await creditPendingCommissions(systemUserId);
  return { period, created, credited };
}

/**
 * Calculates yearly referral commissions on referred customers' Fixed Deposits:
 *  - 0.50% p.a. (configurable) if the referrer also holds at least one ACTIVE FD;
 *  - 0.30% p.a. (configurable) if the referrer holds no active FD (referral-only).
 * Paid once per completed 12-month anniversary of each FD; idempotent via FD:<fdId>:Y<year>.
 */
export async function runFdReferralCommissions(asOfDate = businessDate(), systemUserId: number) {
  const asOfStr = asOfDate.toISOString().slice(0, 10);
  if (!(await getBoolSetting('referral.enabled', true))) return { asOfDate: asOfStr, created: 0, credited: 0, skipped: 'DISABLED' };
  let existingRate = ZERO;
  let onlyRate = ZERO;
  try {
    existingRate = D(await getSetting('referral.fd_existing_percent', '0.50')).toDecimalPlaces(4);
    onlyRate = D(await getSetting('referral.fd_only_percent', '0.30')).toDecimalPlaces(4);
  } catch {
    return { asOfDate: asOfStr, created: 0, credited: 0, skipped: 'INVALID_RATE' };
  }

  const fds = await prisma.fd_accounts.findMany({
    where: {
      start_date: { not: null },
      status: { in: ['ACTIVE', 'MATURED', 'PREMATURE_CLOSED', 'CLOSED'] },
      account: { customer: { referred_by_customer_id: { not: null }, referred_at: { not: null }, deleted_at: null } },
    },
    include: { account: { select: { customer: { select: { id: true, referred_by_customer_id: true, referred_at: true } } } } },
  });

  const referrerFdCache = new Map<number, boolean>();
  const hasActiveFd = async (referrerId: number) => {
    if (!referrerFdCache.has(referrerId)) {
      const count = await prisma.fd_accounts.count({ where: { status: 'ACTIVE', account: { customer_id: referrerId } } });
      referrerFdCache.set(referrerId, count > 0);
    }
    return referrerFdCache.get(referrerId)!;
  };

  let created = 0;
  for (const fd of fds) {
    const cust = fd.account.customer;
    const referrerId = cust.referred_by_customer_id!;
    const refDate = dateOnly(cust.referred_at!.toISOString().slice(0, 10));
    const maxYears = Math.floor(fd.tenure_months / 12);
    for (let yearNo = 1; yearNo <= maxYears; yearNo++) {
      const anniversary = addMonths(fd.start_date!, yearNo * 12);
      if (anniversary > asOfDate) break;
      if (fd.closed_on && fd.closed_on < anniversary) break;
      if (refDate > anniversary) continue;

      const rate = (await hasActiveFd(referrerId)) ? existingRate : onlyRate;
      if (!rate.greaterThan(0) || rate.greaterThan(100)) continue;
      const amount = r2(D(fd.principal).mul(rate).div(100));
      if (!amount.greaterThan(0)) continue;

      const period = periodOf(anniversary);
      const dedupeKey = `FD:${fd.id}:Y${yearNo}`;
      try {
        await prisma.referral_commissions.create({
          data: {
            referrer_customer_id: referrerId,
            referred_customer_id: cust.id,
            source_type: 'FD',
            fd_account_id: fd.id,
            fd_year: yearNo,
            dedupe_key: dedupeKey,
            period,
            base_amount: fd.principal,
            rate_percent: rate,
            amount,
          },
        });
        created++;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
  }
  const credited = await creditPendingCommissions(systemUserId);
  return { asOfDate: asOfStr, created, credited };
}

export const STAFF_FD_COMMISSION_ROLES = [
  'TELECALLER',
  'SALES_EXECUTIVE',
  'SALES_TEAM_LEADER',
  'CASHIER',
  'MANAGER',
  'SUPER_ADMIN',
] as const;

export function resolveStaffFdRole(roleCodes: string[]): string | null {
  if (roleCodes.includes('CASHIER')) return 'CASHIER';
  if (roleCodes.includes('TELECALLER')) return 'TELECALLER';
  if (roleCodes.includes('SALES_EXECUTIVE')) return 'SALES_EXECUTIVE';
  if (roleCodes.includes('SALES_TEAM_LEADER')) return 'SALES_TEAM_LEADER';
  if (roleCodes.includes('MANAGER')) return 'MANAGER';
  if (roleCodes.includes('SUPER_ADMIN')) return 'SUPER_ADMIN';
  return null;
}

/**
 * Calculates yearly FD sourcing commissions on completed 12-month anniversaries for FDs
 * attributed to a staff member (`sourced_by_employee_id`):
 *  - TELECALLER: 0.30% p.a.
 *  - SALES_EXECUTIVE / SALES_TEAM_LEADER: 0.30% p.a.
 *  - CASHIER: 1.50% p.a.
 *  - MANAGER / SUPER_ADMIN: 0.20% p.a.
 * Idempotent via dedupe_key = SFD:<fd_account_id>:Y<year>.
 */
export async function runStaffFdCommissions(asOfDate = businessDate()) {
  const asOfDay = dateOnly(asOfDate.toISOString().slice(0, 10));
  const asOfStr = asOfDay.toISOString().slice(0, 10);
  const parseRate = async (key: string, def: string) => {
    try {
      const r = D(await getSetting(key, def)).toDecimalPlaces(4);
      return r.greaterThan(0) && r.lte(100) ? r : ZERO;
    } catch {
      return ZERO;
    }
  };
  const [telecallerRate, salesRate, cashierRate, managementRate] = await Promise.all([
    parseRate('staff_commission.fd_telecaller_percent', '0.30'),
    parseRate('staff_commission.fd_sales_percent', '0.30'),
    parseRate('staff_commission.fd_cashier_percent', '1.50'),
    parseRate('staff_commission.fd_management_percent', '0.20'),
  ]);
  const rateForRole = (roleCode: string | null) => {
    if (roleCode === 'CASHIER') return cashierRate;
    if (roleCode === 'TELECALLER') return telecallerRate;
    if (roleCode === 'SALES_EXECUTIVE' || roleCode === 'SALES_TEAM_LEADER') return salesRate;
    if (roleCode === 'MANAGER' || roleCode === 'SUPER_ADMIN') return managementRate;
    return ZERO;
  };

  const fds = await prisma.fd_accounts.findMany({
    where: {
      start_date: { not: null },
      sourced_by_employee_id: { not: null },
      status: { in: ['ACTIVE', 'MATURED', 'PREMATURE_CLOSED', 'CLOSED'] },
    },
    include: {
      sourced_by: { select: { id: true, user: { select: { user_roles: { select: { role: { select: { code: true } } } } } } } },
    },
  });

  let created = 0;
  for (const fd of fds) {
    if (!fd.sourced_by) continue;
    const roleCode = resolveStaffFdRole(fd.sourced_by.user.user_roles.map((r) => r.role.code));
    const rate = rateForRole(roleCode);
    if (!roleCode || !rate.greaterThan(0)) continue;
    const maxYears = Math.floor(fd.tenure_months / 12);
    for (let yearNo = 1; yearNo <= maxYears; yearNo++) {
      const anniversary = addMonths(fd.start_date!, yearNo * 12);
      if (anniversary > asOfDay) break;
      if (fd.closed_on && fd.closed_on < anniversary) break;
      const amount = r2(D(fd.principal).mul(rate).div(100));
      if (!amount.greaterThan(0)) continue;
      const period = periodOf(anniversary);
      const dedupeKey = `SFD:${fd.id}:Y${yearNo}`;
      try {
        await prisma.staff_fd_commissions.create({
          data: {
            employee_id: fd.sourced_by.id,
            role_code: roleCode,
            fd_account_id: fd.id,
            fd_year: yearNo,
            dedupe_key: dedupeKey,
            period,
            principal: fd.principal,
            rate_percent: rate,
            amount,
          },
        });
        created++;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
  }
  return { asOfDate: asOfStr, created };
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
      const narration = row.source_type === 'FD' ? `FD referral commission Y${row.fd_year} (${row.period})` : `Referral commission ${row.period}`;
      const txn = await createAndPost(tx, {
        txnType: 'REFERRAL_COMMISSION', channel: 'SYSTEM', amount: row.amount, accountId: savings.id,
        narration, initiatedBy: systemUserId, idempotencyKey: key, requestHash,
        reference: `REFERRAL:${row.id}`, receipt: true,
        lines: [
          { mappingKey: 'REFERRAL_COMMISSION_EXPENSE', debit: row.amount, narration },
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
  const [code, enabled, rate, fdExistingRate, fdOnlyRate, activeFdCount, referrals, commissions, totals] = await Promise.all([
    ensureReferralCode(customerId),
    getBoolSetting('referral.enabled', true),
    getSetting('referral.chit_commission_percent', '0'),
    getSetting('referral.fd_existing_percent', '0.50'),
    getSetting('referral.fd_only_percent', '0.30'),
    prisma.fd_accounts.count({ where: { status: 'ACTIVE', account: { customer_id: customerId } } }),
    prisma.customers.findMany({ where: { referred_by_customer_id: customerId }, select: { id: true, full_name: true, referred_at: true }, orderBy: { referred_at: 'desc' } }),
    prisma.referral_commissions.findMany({
      where: { referrer_customer_id: customerId },
      include: { referred: { select: { full_name: true } }, credited_account: { select: { account_no: true } }, fd_account: { select: { account: { select: { account_no: true } } } } },
      orderBy: [{ period: 'desc' }, { id: 'desc' }],
      take: 60,
    }),
    prisma.referral_commissions.groupBy({ by: ['status'], where: { referrer_customer_id: customerId }, _sum: { amount: true } }),
  ]);
  const sumOf = (s: 'CREDITED' | 'PENDING_ACCOUNT') => D(totals.find((x) => x.status === s)?._sum.amount ?? 0);
  const last = previousPeriod();
  return {
    referralCode: code,
    enabled,
    ratePercent: D(rate).toFixed(2),
    fdExistingRatePercent: D(fdExistingRate).toFixed(2),
    fdOnlyRatePercent: D(fdOnlyRate).toFixed(2),
    hasActiveFd: activeFdCount > 0,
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
      id: c.id, sourceType: c.source_type, fdYear: c.fd_year, fdAccountNo: c.fd_account?.account?.account_no ?? null,
      period: c.period, referredName: maskName(c.referred.full_name), baseAmount: c.base_amount.toFixed(2), ratePercent: c.rate_percent.toFixed(2),
      amount: c.amount.toFixed(2), status: c.status, creditedAt: c.credited_at, accountNo: c.credited_account?.account_no ?? null,
    })),
  };
}
