import { z } from 'zod';
import { prisma, withTransaction, type Tx } from '../../database/prisma';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D, min, r2, ZERO, type Dec } from '../../shared/money';
import { addMonths, businessDate, daysBetween } from '../../shared/dates';
import { nextAccountNumber, yearlyNumber } from '../../shared/sequences';
import { moneyString } from '../../shared/http';
import { emiAmount, loanSchedule, penalInterest } from '../../services/calculators';
import { cancelApproval, registerHandler, startApproval, timelineFor } from '../approvals/approval.engine';
import { createAndPost, hashRequest, idempotentPosting } from '../transactions/txn.service';
import { balanceOf, incomingLeg, outgoingLeg, type SettlementMode } from '../transactions/settlement';
import { notifyUser } from '../notifications/notification.service';
import { recordAppStatus } from '../accounts/application.status';

export const loanApplicationBody = z.object({
  customerId: z.coerce.number().int().positive(),
  schemeId: z.coerce.number().int().positive(),
  amount: moneyString,
  tenureMonths: z.coerce.number().int().positive().max(360),
  purpose: z.string().trim().min(3).max(255),
  monthlyIncome: moneyString.optional(),
  disbursementAccountId: z.coerce.number().int().positive().optional(),
  guarantors: z
    .array(z.object({ fullName: z.string().trim().min(2).max(120), mobile: z.string().regex(/^\d{10}$/), relationship: z.string().max(40).optional(), address: z.string().max(255).optional(), monthlyIncome: moneyString.optional(), customerId: z.coerce.number().int().positive().optional() }))
    .max(5)
    .default([]),
});
export type LoanApplicationInput = z.infer<typeof loanApplicationBody>;

async function activeScheme(db: Tx | typeof prisma, schemeId: number) {
  const today = businessDate();
  const s = await db.loan_schemes.findFirst({ where: { id: schemeId, is_active: true, effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] } });
  if (!s) throw unprocessable('SCHEME_NOT_AVAILABLE');
  return s;
}

function checkTerms(s: Awaited<ReturnType<typeof activeScheme>>, amount: Dec, tenure: number) {
  if (amount.lessThan(s.min_amount) || amount.greaterThan(s.max_amount)) throw unprocessable('AMOUNT_OUTSIDE_SCHEME_LIMITS');
  if (tenure < s.min_tenure_months || tenure > s.max_tenure_months) throw unprocessable('TENURE_OUTSIDE_SCHEME_LIMITS');
}

export async function createLoanApplication(input: LoanApplicationInput, makerUserId: number, channel: 'BRANCH' | 'ONLINE') {
  const customer = await prisma.customers.findFirst({ where: { id: input.customerId, deleted_at: null } });
  if (!customer || customer.status === 'BLOCKED') throw unprocessable('CUSTOMER_NOT_ELIGIBLE');
  const s = await activeScheme(prisma, input.schemeId);
  checkTerms(s, D(input.amount), input.tenureMonths);
  if (input.disbursementAccountId) {
    const acc = await prisma.accounts.findFirst({ where: { id: input.disbursementAccountId, customer_id: customer.id, status: 'ACTIVE', account_type: { category: 'SAVINGS' } } });
    if (!acc) throw unprocessable('SAVINGS_ACCOUNT_INVALID');
  }
  return withTransaction(async (tx) => {
    const a = await tx.loan_applications.create({
      data: {
        application_no: await yearlyNumber(tx, 'LN'),
        customer_id: customer.id,
        scheme_id: s.id,
        channel,
        amount_requested: input.amount,
        tenure_months: input.tenureMonths,
        purpose: input.purpose,
        monthly_income: input.monthlyIncome,
        disbursement_account_id: input.disbursementAccountId,
        created_by: makerUserId,
        guarantors: {
          create: input.guarantors.map((g) => ({ full_name: g.fullName, mobile: g.mobile, relationship: g.relationship, address: g.address, monthly_income: g.monthlyIncome, customer_id: g.customerId })),
        },
      },
    });
    await recordAppStatus(tx, 'LOAN', a.id, null, 'DRAFT', makerUserId);
    return a;
  });
}

export async function submitLoanApplication(id: number, makerUserId: number) {
  const app = await prisma.loan_applications.findUnique({ where: { id }, include: { scheme: true, customer: true, guarantors: true } });
  if (!app) throw notFound('LOAN_APPLICATION_NOT_FOUND');
  if (!['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(app.status)) throw conflict('APPLICATION_NOT_SUBMITTABLE');
  if (app.customer.kyc_status !== 'VERIFIED') throw unprocessable('KYC_NOT_VERIFIED');
  if (app.guarantors.length < app.scheme.guarantors_required) throw unprocessable('GUARANTORS_REQUIRED', `${app.scheme.guarantors_required} guarantor(s) required`);
  const type = await prisma.account_types.findUniqueOrThrow({ where: { code: 'LOAN' } });
  await withTransaction(async (tx) => {
    await tx.loan_applications.update({ where: { id }, data: { status: 'SUBMITTED', submitted_at: new Date(), rejection_reason: null } });
    await recordAppStatus(tx, 'LOAN', id, app.status, 'SUBMITTED', makerUserId);
    const req = await startApproval(tx, {
      workflowCode: type.opening_workflow_code,
      entityType: 'LOAN_APPLICATION',
      entityId: id,
      summary: `${app.scheme.name_en} ${D(app.amount_requested).toFixed(2)} for ${app.customer.full_name} (${app.customer.customer_no})`,
      amount: app.amount_requested,
      makerUserId,
    });
    await tx.loan_applications.update({ where: { id }, data: { approval_request_id: req.id } });
  });
}

export async function cancelLoanApplication(id: number, actorUserId: number) {
  const app = await prisma.loan_applications.findUnique({ where: { id } });
  if (!app) throw notFound('LOAN_APPLICATION_NOT_FOUND');
  const draftLike = ['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(app.status);
  const pendingMakerCancel = ['UNDER_VERIFICATION', 'VERIFIED', 'CEO_PENDING'].includes(app.status) && app.created_by === actorUserId;
  if (!draftLike && !pendingMakerCancel) throw conflict('APPLICATION_NOT_CANCELLABLE');
  return withTransaction(async (tx) => {
    if (app.approval_request_id) await cancelApproval(tx, app.approval_request_id, actorUserId, 'Cancelled by maker');
    await recordAppStatus(tx, 'LOAN', id, app.status, 'CANCELLED', actorUserId);
    return tx.loan_applications.update({ where: { id }, data: { status: 'CANCELLED' } });
  });
}

/** Manager records verification notes and proposed sanction terms while verification is pending. */
export async function setSanctionTerms(id: number, input: { amount: string; tenureMonths: number; rate?: string; notes: string }) {
  const app = await prisma.loan_applications.findUnique({ where: { id }, include: { scheme: true } });
  if (!app) throw notFound('LOAN_APPLICATION_NOT_FOUND');
  if (app.status !== 'UNDER_VERIFICATION') throw conflict('TERMS_EDITABLE_ONLY_DURING_VERIFICATION');
  const s = await activeScheme(prisma, app.scheme_id);
  checkTerms(s, D(input.amount), input.tenureMonths);
  if (D(input.amount).greaterThan(app.amount_requested)) throw unprocessable('SANCTION_ABOVE_REQUEST');
  return prisma.loan_applications.update({
    where: { id },
    data: { sanctioned_amount: input.amount, sanctioned_tenure: input.tenureMonths, sanctioned_rate: input.rate ?? s.interest_rate, verification_notes: input.notes },
  });
}

export async function loanApplicationDetail(id: number) {
  const app = await prisma.loan_applications.findUnique({
    where: { id },
    include: { scheme: true, guarantors: true, customer: { select: { id: true, customer_no: true, full_name: true, mobile: true, kyc_status: true, annual_income: true } }, loan: { include: { account: { select: { account_no: true } } } } },
  });
  if (!app) throw notFound('LOAN_APPLICATION_NOT_FOUND');
  const amount = D(app.sanctioned_amount ?? app.amount_requested);
  const rate = D(app.sanctioned_rate ?? app.scheme.interest_rate);
  const tenure = app.sanctioned_tenure ?? app.tenure_months;
  const [history, approvals] = await Promise.all([
    prisma.application_status_history.findMany({ where: { application_type: 'LOAN', application_id: id }, orderBy: { id: 'asc' } }),
    timelineFor('LOAN_APPLICATION', id),
  ]);
  return { ...app, indicativeEmi: emiAmount(amount, rate, tenure, app.scheme.interest_method).toFixed(2), history, approvals };
}

// ------------------------------------------------------------------ disbursement

export async function disburse(applicationId: number, userId: number, input: { mode: SettlementMode; disbursementAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'LOAN_DISBURSE', applicationId, mode: input.mode, d: input.disbursementAccountId });
  const res = await idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM loan_applications WHERE id = ${applicationId} FOR UPDATE`;
    const app = await tx.loan_applications.findUnique({ where: { id: applicationId }, include: { scheme: true, customer: true } });
    if (!app) throw notFound('LOAN_APPLICATION_NOT_FOUND');
    if (app.status !== 'SANCTIONED') throw conflict('LOAN_NOT_SANCTIONED');
    const principal = r2(app.sanctioned_amount ?? app.amount_requested);
    const rate = D(app.sanctioned_rate ?? app.scheme.interest_rate);
    const tenure = app.sanctioned_tenure ?? app.tenure_months;
    const fee = r2(principal.mul(app.scheme.processing_fee_rate).div(100));
    const net = principal.minus(fee);
    const today = businessDate();
    const branch = await tx.branches.findUniqueOrThrow({ where: { id: app.customer.branch_id } });
    const type = await tx.account_types.findUniqueOrThrow({ where: { code: 'LOAN' } });
    const account = await tx.accounts.create({
      data: {
        account_no: await nextAccountNumber(tx, branch.code, type.number_code),
        account_type_id: type.id, customer_id: app.customer_id, branch_id: branch.id, opened_on: today,
        holders: { create: { customer_id: app.customer_id, holder_type: 'PRIMARY' } },
        status_history: { create: { to_status: 'ACTIVE', reason: `Disbursement of ${app.application_no}`, changed_by: userId } },
      },
    });
    await tx.account_balances.create({ data: { account_id: account.id } });
    const firstEmi = addMonths(today, 1);
    const schedule = loanSchedule(principal, rate, tenure, app.scheme.interest_method, firstEmi);
    const loan = await tx.loans.create({
      data: {
        account_id: account.id, application_id: app.id, scheme_id: app.scheme_id, principal, interest_rate: rate, interest_method: app.scheme.interest_method,
        tenure_months: tenure, emi_amount: schedule[0].emi, processing_fee: fee, disbursed_on: today, first_emi_date: firstEmi,
        disbursement_account_id: input.mode === 'SAVINGS_TRANSFER' ? input.disbursementAccountId ?? app.disbursement_account_id : null,
      },
    });
    await tx.loan_repayment_schedules.createMany({
      data: schedule.map((r) => ({
        loan_id: loan.id, installment_no: r.installmentNo, due_date: r.dueDate, opening_principal: r.openingPrincipal, emi_amount: r.emi,
        principal_component: r.principal, interest_component: r.interest, closing_principal: r.closingPrincipal,
      })),
    });
    const leg = await outgoingLeg(tx, input.mode, userId, app.customer_id, net, input.disbursementAccountId ?? app.disbursement_account_id ?? undefined);
    const txn = await createAndPost(tx, {
      txnType: 'LOAN_DISBURSEMENT', channel: leg.channel, amount: principal, accountId: account.id, counterAccountId: leg.counterAccountId,
      narration: `Loan disbursement ${account.account_no} (${app.application_no})`, initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash,
      cashSessionId: leg.cashSessionId, reference: `LOAN:${loan.id}`, receipt: true,
      lines: [
        { mappingKey: 'LOANS_RECEIVABLE', accountId: account.id, debit: principal },
        leg.line,
        ...(fee.greaterThan(0) ? [{ mappingKey: 'PROCESSING_FEE_INCOME', credit: fee, narration: 'Processing fee' }] : []),
      ],
    });
    await tx.loan_applications.update({ where: { id: app.id }, data: { status: 'DISBURSED' } });
    await recordAppStatus(tx, 'LOAN', app.id, 'SANCTIONED', 'DISBURSED', userId, `Loan ${account.account_no}`);
    return txn;
  });
  if (!res.replayed) {
    const loan = await prisma.loans.findFirst({ where: { application_id: applicationId }, include: { account: { include: { customer: true } } } });
    await notifyUser(loan?.account.customer.user_id, 'LOAN_DISBURSED', { accountNo: loan?.account.account_no, amount: loan?.principal.toFixed(2), emi: loan?.emi_amount.toFixed(2) });
  }
  return res;
}

// ------------------------------------------------------------------ servicing

export async function loadLoan(db: Tx | typeof prisma, loanId: number) {
  const loan = await db.loans.findUnique({
    where: { id: loanId },
    include: { scheme: true, account: { include: { customer: true } }, schedule: { orderBy: { installment_no: 'asc' } }, repayments: { orderBy: { id: 'desc' } } },
  });
  if (!loan) throw notFound('LOAN_NOT_FOUND');
  return loan;
}

/** Live position of each installment: unpaid interest / principal and penal interest as of `on`. */
export function loanPosition(loan: Awaited<ReturnType<typeof loadLoan>>, on = businessDate()) {
  let overdueAmount = ZERO;
  let penaltyDue = ZERO;
  let interestDue = ZERO;
  let principalDue = ZERO;
  const rows = loan.schedule.map((s) => {
    const unpaidInterest = D(s.interest_component).minus(s.paid_interest);
    const unpaidPrincipal = D(s.principal_component).minus(s.paid_principal);
    const unpaid = unpaidInterest.plus(unpaidPrincipal);
    const daysOverdue = Math.max(0, daysBetween(s.due_date, on));
    const penalty = s.status === 'PAID' ? ZERO : penalInterest(unpaid, loan.scheme.penal_rate, daysOverdue).minus(s.paid_penalty);
    const isDue = s.due_date <= on && s.status !== 'PAID' && s.status !== 'WAIVED';
    if (isDue) {
      interestDue = interestDue.plus(unpaidInterest);
      principalDue = principalDue.plus(unpaidPrincipal);
      if (daysOverdue > 0) overdueAmount = overdueAmount.plus(unpaid);
    }
    if (penalty.greaterThan(0)) penaltyDue = penaltyDue.plus(penalty);
    return { ...s, unpaidInterest: unpaidInterest.toFixed(2), unpaidPrincipal: unpaidPrincipal.toFixed(2), penalty: (penalty.greaterThan(0) ? penalty : ZERO).toFixed(2), daysOverdue: isDue ? daysOverdue : 0 };
  });
  const outstandingPrincipal = loan.schedule.reduce((a, s) => a.plus(D(s.principal_component).minus(s.paid_principal)), ZERO);
  const totalRemaining = loan.schedule.reduce((a, s) => a.plus(D(s.emi_amount).minus(s.paid_principal).minus(s.paid_interest)), ZERO);
  return {
    rows,
    outstandingPrincipal: outstandingPrincipal.toFixed(2),
    principalDue: principalDue.toFixed(2),
    interestDue: interestDue.toFixed(2),
    penaltyDue: penaltyDue.toFixed(2),
    overdueAmount: overdueAmount.toFixed(2),
    totalDueNow: principalDue.plus(interestDue).plus(penaltyDue).toFixed(2),
    maxPayable: totalRemaining.plus(penaltyDue).toFixed(2),
    nextDue: loan.schedule.find((s) => s.status !== 'PAID' && s.status !== 'WAIVED') ?? null,
  };
}

/**
 * Repayment allocation, installment by installment in due order:
 * penal interest -> interest -> principal. Advance EMIs may be paid; amounts
 * beyond all remaining EMIs are rejected (use foreclosure instead).
 */
export async function repay(loanId: number, userId: number, input: { amount: Dec; mode: SettlementMode; savingsAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'LOAN_REPAY', loanId, amt: input.amount.toFixed(2), mode: input.mode, s: input.savingsAccountId });
  return idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${loanId} FOR UPDATE`;
    const loan = await loadLoan(tx, loanId);
    if (loan.status !== 'ACTIVE') throw conflict('LOAN_NOT_ACTIVE');
    const pos = loanPosition(loan);
    if (input.amount.greaterThan(pos.maxPayable)) throw unprocessable('AMOUNT_EXCEEDS_OUTSTANDING', `Maximum payable ${pos.maxPayable}; use foreclosure to close early`);
    let remaining = r2(input.amount);
    let penaltyTotal = ZERO;
    let interestTotal = ZERO;
    let principalTotal = ZERO;
    const updates: { id: number; penalty: Dec; interest: Dec; principal: Dec; paid: boolean }[] = [];
    for (const row of pos.rows) {
      if (remaining.isZero()) break;
      if (row.status === 'PAID' || row.status === 'WAIVED') continue;
      const p = min(remaining, D(row.penalty));
      remaining = remaining.minus(p);
      const i = min(remaining, D(row.unpaidInterest));
      remaining = remaining.minus(i);
      const pr = min(remaining, D(row.unpaidPrincipal));
      remaining = remaining.minus(pr);
      penaltyTotal = penaltyTotal.plus(p);
      interestTotal = interestTotal.plus(i);
      principalTotal = principalTotal.plus(pr);
      const paid = i.equals(D(row.unpaidInterest)) && pr.equals(D(row.unpaidPrincipal));
      updates.push({ id: row.id, penalty: p, interest: i, principal: pr, paid });
    }
    if (remaining.greaterThan(0)) throw unprocessable('AMOUNT_EXCEEDS_OUTSTANDING');
    const leg = await incomingLeg(tx, input.mode, userId, loan.account.customer_id, input.amount, input.savingsAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'LOAN_REPAYMENT', channel: leg.channel, amount: input.amount, accountId: loan.account_id, counterAccountId: leg.counterAccountId,
      narration: `Loan repayment ${loan.account.account_no}`, initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash,
      cashSessionId: leg.cashSessionId, reference: `LOAN:${loan.id}`, receipt: true,
      lines: [
        leg.line,
        ...(penaltyTotal.greaterThan(0) ? [{ mappingKey: 'PENAL_INCOME', credit: penaltyTotal, narration: 'Penal interest' }] : []),
        ...(interestTotal.greaterThan(0) ? [{ mappingKey: 'LOAN_INTEREST_INCOME', credit: interestTotal, narration: 'Loan interest' }] : []),
        ...(principalTotal.greaterThan(0) ? [{ mappingKey: 'LOANS_RECEIVABLE', accountId: loan.account_id, credit: principalTotal, narration: 'Principal' }] : []),
      ],
    });
    const today = businessDate();
    for (const u of updates) {
      await tx.loan_repayment_schedules.update({
        where: { id: u.id },
        data: { paid_penalty: { increment: u.penalty }, paid_interest: { increment: u.interest }, paid_principal: { increment: u.principal }, status: u.paid ? 'PAID' : 'PARTIAL', paid_on: u.paid ? today : undefined },
      });
    }
    await tx.loan_repayments.create({
      data: { loan_id: loan.id, transaction_id: txn.id, paid_on: today, amount: input.amount, principal_component: principalTotal, interest_component: interestTotal, penalty_component: penaltyTotal },
    });
    if ((await balanceOf(tx, loan.account_id)).isZero()) await closeLoanRecords(tx, loan.id, loan.account_id, 'CLOSED', userId);
    return txn;
  });
}

async function closeLoanRecords(tx: Tx, loanId: number, accountId: number, status: 'CLOSED' | 'FORECLOSED', userId: number) {
  const today = businessDate();
  await tx.loan_repayment_schedules.updateMany({ where: { loan_id: loanId, status: { in: ['DUE', 'PARTIAL', 'OVERDUE'] } }, data: { status: 'WAIVED' } });
  await tx.loans.update({ where: { id: loanId }, data: { status, closed_on: today } });
  await tx.accounts.update({ where: { id: accountId }, data: { status: 'CLOSED', closed_on: today, status_history: { create: { from_status: 'ACTIVE', to_status: 'CLOSED', reason: `Loan ${status.toLowerCase()}`, changed_by: userId } } } });
}

export function foreclosureQuote(loan: Awaited<ReturnType<typeof loadLoan>>, on = businessDate()) {
  const pos = loanPosition(loan, on);
  const outstanding = D(pos.outstandingPrincipal);
  // interest accrued on outstanding principal since the last due date already passed (or disbursement)
  const lastDue = [...loan.schedule].reverse().find((s) => s.due_date <= on)?.due_date ?? loan.disbursed_on;
  const notYetBilled = D(outstanding).minus(pos.principalDue);
  const accrued = loan.interest_method === 'REDUCING_BALANCE' ? r2(notYetBilled.mul(loan.interest_rate).div(100).mul(Math.max(0, daysBetween(lastDue, on))).div(365)) : ZERO;
  const charge = r2(outstanding.mul(loan.scheme.foreclosure_charge_rate).div(100));
  const interest = D(pos.interestDue).plus(accrued);
  const total = outstanding.plus(interest).plus(pos.penaltyDue).plus(charge);
  return { outstandingPrincipal: outstanding.toFixed(2), interestDue: pos.interestDue, accruedInterest: accrued.toFixed(2), penalty: pos.penaltyDue, foreclosureCharge: charge.toFixed(2), total: r2(total).toFixed(2) };
}

export async function foreclose(loanId: number, userId: number, input: { mode: SettlementMode; savingsAccountId?: number; idempotencyKey: string }) {
  const requestHash = hashRequest({ op: 'LOAN_FORECLOSE', loanId, mode: input.mode, s: input.savingsAccountId });
  return idempotentPosting(input.idempotencyKey, requestHash, async (tx) => {
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${loanId} FOR UPDATE`;
    const loan = await loadLoan(tx, loanId);
    if (loan.status !== 'ACTIVE') throw conflict('LOAN_NOT_ACTIVE');
    const q = foreclosureQuote(loan);
    const total = D(q.total);
    const principal = await balanceOf(tx, loan.account_id);
    if (!principal.equals(D(q.outstandingPrincipal))) throw unprocessable('LOAN_BALANCE_MISMATCH');
    const interest = D(q.interestDue).plus(q.accruedInterest);
    const leg = await incomingLeg(tx, input.mode, userId, loan.account.customer_id, total, input.savingsAccountId);
    const txn = await createAndPost(tx, {
      txnType: 'LOAN_FORECLOSURE', channel: leg.channel, amount: total, accountId: loan.account_id, counterAccountId: leg.counterAccountId,
      narration: `Loan foreclosure ${loan.account.account_no}`, initiatedBy: userId, idempotencyKey: input.idempotencyKey, requestHash,
      cashSessionId: leg.cashSessionId, reference: `LOAN:${loan.id}`, receipt: true,
      lines: [
        leg.line,
        ...(D(q.penalty).greaterThan(0) ? [{ mappingKey: 'PENAL_INCOME', credit: q.penalty }] : []),
        ...(interest.greaterThan(0) ? [{ mappingKey: 'LOAN_INTEREST_INCOME', credit: interest }] : []),
        ...(D(q.foreclosureCharge).greaterThan(0) ? [{ mappingKey: 'PREMATURE_CHARGES_INCOME', credit: q.foreclosureCharge }] : []),
        ...(principal.greaterThan(0) ? [{ mappingKey: 'LOANS_RECEIVABLE', accountId: loan.account_id, credit: principal }] : []),
      ],
    });
    await tx.loan_repayments.create({
      data: { loan_id: loan.id, transaction_id: txn.id, paid_on: businessDate(), amount: total, principal_component: principal, interest_component: interest, penalty_component: D(q.penalty), charges_component: D(q.foreclosureCharge) },
    });
    await closeLoanRecords(tx, loan.id, loan.account_id, 'FORECLOSED', userId);
    return txn;
  });
}

// ------------------------------------------------------------------ approval handler

registerHandler({
  entityType: 'LOAN_APPLICATION',
  async onStatus(tx, id, status, ctx) {
    const app = await tx.loan_applications.findUniqueOrThrow({ where: { id }, include: { scheme: true } });
    const data: Record<string, unknown> = { status };
    if (status === 'VERIFIED' && !app.sanctioned_amount) {
      data.sanctioned_amount = app.amount_requested;
      data.sanctioned_tenure = app.tenure_months;
      data.sanctioned_rate = app.scheme.interest_rate;
    }
    await tx.loan_applications.update({ where: { id }, data: data as any });
    await recordAppStatus(tx, 'LOAN', id, app.status, status, ctx.actorUserId, ctx.comments);
  },
  async onRejected(tx, id, ctx) {
    const app = await tx.loan_applications.update({ where: { id }, data: { status: 'REJECTED', rejection_reason: ctx.comments?.slice(0, 500) }, include: { customer: true } });
    await recordAppStatus(tx, 'LOAN', id, null, 'REJECTED', ctx.actorUserId, ctx.comments);
    setImmediate(() => notifyUser(app.customer.user_id, 'APPLICATION_REJECTED', { applicationNo: app.application_no, reason: ctx.comments }));
  },
  async onReturned(tx, id, ctx) {
    await tx.loan_applications.update({ where: { id }, data: { status: 'RETURNED_FOR_CORRECTION', rejection_reason: ctx.comments?.slice(0, 500) } });
    await recordAppStatus(tx, 'LOAN', id, null, 'RETURNED_FOR_CORRECTION', ctx.actorUserId, ctx.comments);
  },
  async fulfil(id) {
    // Sanction creates no money movement; disbursement is a separate, explicit posting step.
    const app = await prisma.loan_applications.findUniqueOrThrow({ where: { id }, include: { customer: true } });
    await notifyUser(app.customer.user_id, 'LOAN_SANCTIONED', { applicationNo: app.application_no, amount: D(app.sanctioned_amount ?? app.amount_requested).toFixed(2) });
  },
  async describe(id) {
    const a = await prisma.loan_applications.findUnique({ where: { id }, include: { customer: { select: { id: true, customer_no: true, full_name: true, kyc_status: true } }, scheme: { select: { code: true, name_en: true } } } });
    return a
      ? { applicationNo: a.application_no, status: a.status, customer: a.customer, product: a.scheme, amount: a.amount_requested.toFixed(2), sanctionedAmount: a.sanctioned_amount?.toFixed(2), tenureMonths: a.sanctioned_tenure ?? a.tenure_months, notes: a.verification_notes, link: `/loans/applications/${a.id}` }
      : null;
  },
});
