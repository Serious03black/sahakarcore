import type { Compounding, InterestMethod } from '@prisma/client';
import { D, Decimal, r2, ZERO, type Dec } from '../shared/money';
import { addMonths, daysBetween } from '../shared/dates';

/**
 * Pure financial calculators. Every input/output amount is a Decimal; rates
 * are percent per annum. Rounding to paise happens only on final amounts.
 * Methods are documented in docs/FINANCIAL_ACCOUNTING.md and must be
 * confirmed against the institution's approved scheme rules.
 */

const PERIODS: Record<Compounding, number> = { SIMPLE: 0, MONTHLY: 12, QUARTERLY: 4, HALF_YEARLY: 2, YEARLY: 1 };

/** Value of `principal` after `months` at `ratePct` with the given compounding (fractional period = simple). */
export function growth(principal: Dec, ratePct: Dec, months: number, compounding: Compounding): Dec {
  const r = D(ratePct).div(100);
  if (months <= 0) return D(principal);
  if (compounding === 'SIMPLE') return D(principal).mul(D(1).plus(r.mul(months).div(12)));
  const n = PERIODS[compounding];
  const monthsPerPeriod = 12 / n;
  const fullPeriods = Math.floor(months / monthsPerPeriod);
  const remMonths = months - fullPeriods * monthsPerPeriod;
  const compounded = D(principal).mul(D(1).plus(r.div(n)).pow(fullPeriods));
  return compounded.mul(D(1).plus(r.mul(remMonths).div(12)));
}

export function fdMaturity(principal: Dec, ratePct: Dec, months: number, compounding: Compounding) {
  const maturity = r2(growth(principal, ratePct, months, compounding));
  return { maturityAmount: maturity, interest: maturity.minus(r2(principal)) };
}

/** Effective FD rate on premature closure: (rate - penalty) for completed months; zero inside lock-in. */
export function fdPrematureClosure(principal: Dec, ratePct: Dec, penaltyPct: Dec, monthsCompleted: number, lockInMonths: number, compounding: Compounding) {
  if (monthsCompleted < lockInMonths) return { payout: r2(principal), interest: ZERO, effectiveRate: ZERO };
  const eff = D(ratePct).minus(penaltyPct);
  const effectiveRate = eff.isNegative() ? ZERO : eff;
  const payout = r2(growth(principal, effectiveRate, monthsCompleted, compounding));
  return { payout, interest: payout.minus(r2(principal)), effectiveRate };
}

/**
 * RD maturity: each installment i (1-based) earns interest for the months it
 * remains deposited (tenure - i + 1), compounded per scheme (Indian bank method).
 */
export function rdMaturity(installment: Dec, ratePct: Dec, tenureMonths: number, compounding: Compounding) {
  let total = ZERO;
  for (let i = 1; i <= tenureMonths; i++) {
    total = total.plus(growthFractional(installment, ratePct, tenureMonths - i + 1, compounding));
  }
  const maturity = r2(total);
  const deposited = r2(D(installment).mul(tenureMonths));
  return { maturityAmount: maturity, totalDeposited: deposited, interest: maturity.minus(deposited) };
}

/** Same as growth() but with a fractional compounding exponent (standard RD tables). */
export function growthFractional(principal: Dec, ratePct: Dec, months: number, compounding: Compounding): Dec {
  const r = D(ratePct).div(100);
  if (compounding === 'SIMPLE') return D(principal).mul(D(1).plus(r.mul(months).div(12)));
  const n = PERIODS[compounding];
  return D(principal).mul(D(1).plus(r.div(n)).pow(D(n).mul(months).div(12)));
}

/** Interest on RD installments actually paid, each held until `closeDate`. */
export function rdInterestOnPaid(paid: { amount: Dec; dueDate: Date }[], ratePct: Dec, closeDate: Date, compounding: Compounding) {
  let interest = ZERO;
  for (const p of paid) {
    const months = Math.max(0, Math.round(daysBetween(p.dueDate, closeDate) / 30.4375));
    interest = interest.plus(growthFractional(p.amount, ratePct, months, compounding).minus(p.amount));
  }
  return r2(interest);
}

/** RD late penalty: `perHundred` rupees per 100 of installment for each started month of delay after grace. */
export function rdPenalty(amount: Dec, dueDate: Date, paidOn: Date, perHundred: Dec, graceDays: number): Dec {
  const late = daysBetween(dueDate, paidOn) - graceDays;
  if (late <= 0) return ZERO;
  const months = Math.ceil(late / 30);
  return r2(D(amount).div(100).mul(perHundred).mul(months));
}

/** Daily deposit: simple interest on each collection for the days it was held. */
export function ddInterest(collections: { amount: Dec; date: Date }[], ratePct: Dec, until: Date): Dec {
  const r = D(ratePct).div(100);
  let interest = ZERO;
  for (const c of collections) {
    const days = Math.max(0, daysBetween(c.date, until));
    interest = interest.plus(D(c.amount).mul(r).mul(days).div(365));
  }
  return r2(interest);
}

export interface ScheduleRow {
  installmentNo: number;
  dueDate: Date;
  openingPrincipal: Dec;
  emi: Dec;
  principal: Dec;
  interest: Dec;
  closingPrincipal: Dec;
}

export function emiAmount(principal: Dec, ratePct: Dec, months: number, method: InterestMethod): Dec {
  const P = D(principal);
  if (method === 'FLAT') {
    const totalInterest = P.mul(ratePct).div(100).mul(months).div(12);
    return r2(P.plus(totalInterest).div(months));
  }
  const r = D(ratePct).div(1200);
  if (r.isZero()) return r2(P.div(months));
  const f = D(1).plus(r).pow(months);
  return r2(P.mul(r).mul(f).div(f.minus(1)));
}

/** Full amortisation schedule; the last installment absorbs rounding so principal closes at exactly zero. */
export function loanSchedule(principal: Dec, ratePct: Dec, months: number, method: InterestMethod, firstDueDate: Date): ScheduleRow[] {
  const P = r2(principal);
  const emi = emiAmount(P, ratePct, months, method);
  const rows: ScheduleRow[] = [];
  let open = P;
  const flatInterestTotal = r2(P.mul(ratePct).div(100).mul(months).div(12));
  const flatInterestEach = r2(flatInterestTotal.div(months));
  const flatPrincipalEach = r2(P.div(months));
  for (let i = 1; i <= months; i++) {
    const last = i === months;
    let interest: Dec;
    let princ: Dec;
    if (method === 'FLAT') {
      interest = last ? flatInterestTotal.minus(flatInterestEach.mul(months - 1)) : flatInterestEach;
      princ = last ? open : flatPrincipalEach;
    } else {
      interest = r2(open.mul(ratePct).div(1200));
      princ = last ? open : emi.minus(interest);
      if (princ.greaterThan(open)) princ = open;
    }
    const close = open.minus(princ);
    rows.push({
      installmentNo: i,
      dueDate: addMonths(firstDueDate, i - 1),
      openingPrincipal: open,
      emi: princ.plus(interest),
      principal: princ,
      interest,
      closingPrincipal: close,
    });
    open = close;
  }
  return rows;
}

/** Penal interest on an overdue unpaid amount. */
export function penalInterest(overdueAmount: Dec, penalRatePct: Dec, daysOverdue: number): Dec {
  if (daysOverdue <= 0 || D(overdueAmount).lessThanOrEqualTo(0)) return ZERO;
  return r2(D(overdueAmount).mul(penalRatePct).div(100).mul(daysOverdue).div(365));
}

/**
 * Chit auction settlement. The highest discount wins (capped by the scheme).
 * Foreman commission is a % of chit value; the remaining discount is shared
 * equally by all members as a dividend against the next installment.
 */
export function chitAuction(chitValue: Dec, discount: Dec, commissionPct: Dec, maxDiscountPct: Dec, memberCount: number) {
  const maxDiscount = r2(D(chitValue).mul(maxDiscountPct).div(100));
  if (D(discount).greaterThan(maxDiscount)) throw new Error('DISCOUNT_ABOVE_MAXIMUM');
  const commission = r2(D(chitValue).mul(commissionPct).div(100));
  if (D(discount).lessThan(commission)) throw new Error('DISCOUNT_BELOW_COMMISSION');
  const dividendTotal = r2(D(discount).minus(commission));
  const dividendPerMember = D(dividendTotal).div(memberCount).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const prize = r2(D(chitValue).minus(discount));
  // Rounding remainder of the dividend stays with the foreman commission (documented assumption).
  const remainder = dividendTotal.minus(dividendPerMember.mul(memberCount));
  return { prize, commission: commission.plus(remainder), dividendTotal: dividendPerMember.mul(memberCount), dividendPerMember };
}
