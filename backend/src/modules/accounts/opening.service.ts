import type { Prisma } from '@prisma/client';
import { prisma, withTransaction, type Tx } from '../../database/prisma';
import { badRequest, conflict, notFound, unprocessable } from '../../shared/errors';
import { addMonths, ageOn, businessDate } from '../../shared/dates';
import { D, r2 } from '../../shared/money';
import { nextAccountNumber } from '../../shared/sequences';
import { getNumberSetting, getSetting } from '../../shared/settings';
import { fdMaturity, rdMaturity } from '../../services/calculators';
import { lockBalances, available } from '../ledger/ledger.service';
import { createAndPost, hashRequest } from '../transactions/txn.service';
import { encryptString } from '../../shared/crypto';
import { ensureCustomerPortalUser } from '../auth/auth.service';
import { notifyUser } from '../notifications/notification.service';
import { registerHandler, type ActionCtx } from '../approvals/approval.engine';
import { recordAppStatus } from './application.status';

export interface ProductParams {
  payoutAccountId?: number;
  autoRenew?: boolean;
  agentEmployeeId?: number;
  groupId?: number;
}

export const parseParams = (s: string | null | undefined): ProductParams => (s ? JSON.parse(s) : {});

/** Scheme lookup + validation shared by application creation and fulfilment (scheme rules are re-checked at opening). */
export async function validateProduct(
  db: Tx | typeof prisma,
  category: string,
  a: { schemeId?: number | null; amount?: Prisma.Decimal | null; tenureMonths?: number | null; params: ProductParams; customerId: number },
) {
  const today = businessDate();
  const activeWindow = { is_active: true, effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] };
  switch (category) {
    case 'SAVINGS':
    case 'CURRENT':
      return {};
    case 'FIXED_DEPOSIT': {
      const s = await db.fd_schemes.findFirst({ where: { id: a.schemeId ?? 0, ...activeWindow } });
      if (!s) throw unprocessable('SCHEME_NOT_AVAILABLE');
      if (!a.amount || a.amount.lessThan(s.min_amount) || (s.max_amount && a.amount.greaterThan(s.max_amount))) throw unprocessable('AMOUNT_OUTSIDE_SCHEME_LIMITS');
      if (!a.tenureMonths || a.tenureMonths < s.min_tenure_months || a.tenureMonths > s.max_tenure_months) throw unprocessable('TENURE_OUTSIDE_SCHEME_LIMITS');
      return { fd: s };
    }
    case 'RECURRING_DEPOSIT': {
      const s = await db.rd_schemes.findFirst({ where: { id: a.schemeId ?? 0, ...activeWindow } });
      if (!s) throw unprocessable('SCHEME_NOT_AVAILABLE');
      if (!a.amount || a.amount.lessThan(s.min_installment) || !a.amount.mod(s.installment_multiple).isZero()) throw unprocessable('AMOUNT_OUTSIDE_SCHEME_LIMITS');
      if (!a.tenureMonths || a.tenureMonths < s.min_tenure_months || a.tenureMonths > s.max_tenure_months) throw unprocessable('TENURE_OUTSIDE_SCHEME_LIMITS');
      return { rd: s };
    }
    case 'DAILY_DEPOSIT': {
      const s = await db.daily_deposit_schemes.findFirst({ where: { id: a.schemeId ?? 0, ...activeWindow } });
      if (!s) throw unprocessable('SCHEME_NOT_AVAILABLE');
      if (!a.amount || a.amount.lessThan(s.min_daily_amount)) throw unprocessable('AMOUNT_OUTSIDE_SCHEME_LIMITS');
      if (a.params.agentEmployeeId) {
        const agent = await db.employees.findFirst({ where: { id: a.params.agentEmployeeId, status: 'ACTIVE' } });
        if (!agent) throw unprocessable('AGENT_NOT_FOUND');
      }
      return { dd: s };
    }
    case 'CHIT_FUND': {
      const g = await db.chit_groups.findFirst({ where: { id: a.params.groupId ?? 0 }, include: { scheme: true, _count: { select: { members: true } } } });
      if (!g || g.status !== 'FORMING') throw unprocessable('CHIT_GROUP_NOT_OPEN');
      if (g._count.members >= g.scheme.member_count) throw unprocessable('CHIT_GROUP_FULL');
      return { chit: g };
    }
    default:
      throw badRequest('PRODUCT_NOT_OPENABLE_HERE');
  }
}

/**
 * Fulfilment of a fully approved account application. Idempotent: if the
 * account already exists it returns it. All writes happen in ONE database
 * transaction, including any funding transfer, so a failure leaves nothing
 * half-created and the request can simply be retried.
 */
export async function fulfilAccountApplication(applicationId: number, ctx: ActionCtx) {
  const result = await withTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM account_applications WHERE id = ${applicationId} FOR UPDATE`;
    const app = await tx.account_applications.findUnique({ where: { id: applicationId }, include: { account_type: true, customer: true, nominees: true } });
    if (!app) throw notFound('APPLICATION_NOT_FOUND');
    if (app.account_id) return tx.accounts.findUniqueOrThrow({ where: { id: app.account_id } });
    if (app.status !== 'CEO_APPROVED') throw conflict('APPLICATION_NOT_APPROVED');

    // Backend validation at the moment of opening (never trust the earlier state).
    if (app.customer.kyc_status !== 'VERIFIED') throw unprocessable('KYC_NOT_VERIFIED');
    if (app.customer.status === 'BLOCKED' || app.customer.deleted_at) throw unprocessable('CUSTOMER_BLOCKED');
    const params = parseParams(app.product_params);
    const category = app.account_type.category;
    const product = await validateProduct(tx, category, {
      schemeId: app.scheme_id,
      amount: app.requested_amount,
      tenureMonths: app.tenure_months,
      params,
      customerId: app.customer_id,
    });

    const today = businessDate();
    const branch = await tx.branches.findUniqueOrThrow({ where: { id: app.customer.branch_id } });
    const needsFunding = category === 'FIXED_DEPOSIT';
    const transferFunding = needsFunding && app.funding_source === 'SAVINGS_TRANSFER';
    const minBal = category === 'SAVINGS' ? D(await getSetting('accounts.savings_min_balance', '0')) : D(0);

    const account = await tx.accounts.create({
      data: {
        account_no: await nextAccountNumber(tx, branch.code, app.account_type.number_code),
        account_type_id: app.account_type_id,
        customer_id: app.customer_id,
        branch_id: branch.id,
        status: needsFunding && !transferFunding ? 'PENDING_FUNDING' : 'ACTIVE',
        opened_on: today,
        minimum_balance: minBal,
        holders: { create: { customer_id: app.customer_id, holder_type: 'PRIMARY' } },
        status_history: { create: { to_status: needsFunding && !transferFunding ? 'PENDING_FUNDING' : 'ACTIVE', reason: `Opened from ${app.application_no}`, changed_by: ctx.actorUserId } },
      },
    });
    await tx.account_balances.create({ data: { account_id: account.id } });
    if (app.nominees.length) await tx.nominees.updateMany({ where: { application_id: app.id }, data: { account_id: account.id } });

    if (product.fd) {
      const s = product.fd;
      const seniorAge = await getNumberSetting('deposits.senior_citizen_age', 60);
      const rate = ageOn(app.customer.date_of_birth, today) >= seniorAge ? D(s.interest_rate).plus(s.senior_citizen_bonus) : D(s.interest_rate);
      const principal = r2(app.requested_amount!);
      const fd = await tx.fd_accounts.create({
        data: {
          account_id: account.id,
          scheme_id: s.id,
          principal,
          interest_rate: rate,
          compounding: s.compounding,
          tenure_months: app.tenure_months!,
          payout_account_id: params.payoutAccountId ?? app.funding_account_id ?? null,
          auto_renew: !!params.autoRenew,
          sourced_by_employee_id: app.sourced_by_employee_id,
          status: 'PENDING_FUNDING',
        },
      });
      if (transferFunding) {
        await fundFdFromSavings(tx, fd.id, app.funding_account_id!, ctx.actorUserId, `FD_FUNDING:APP:${app.id}`);
      }
    } else if (product.rd) {
      const s = product.rd;
      const inst = r2(app.requested_amount!);
      const m = rdMaturity(inst, s.interest_rate, app.tenure_months!, s.compounding);
      const rd = await tx.rd_accounts.create({
        data: {
          account_id: account.id,
          scheme_id: s.id,
          installment_amount: inst,
          interest_rate: s.interest_rate,
          compounding: s.compounding,
          tenure_months: app.tenure_months!,
          start_date: today,
          maturity_date: addMonths(today, app.tenure_months!),
          expected_maturity: m.maturityAmount,
        },
      });
      await tx.rd_installments.createMany({
        data: Array.from({ length: app.tenure_months! }, (_, i) => ({ rd_account_id: rd.id, installment_no: i + 1, due_date: addMonths(today, i), amount: inst })),
      });
    } else if (product.dd) {
      const s = product.dd;
      await tx.daily_deposit_accounts.create({
        data: {
          account_id: account.id,
          scheme_id: s.id,
          daily_amount: r2(app.requested_amount!),
          interest_rate: s.interest_rate,
          agent_employee_id: params.agentEmployeeId ?? null,
          start_date: today,
          maturity_date: addMonths(today, s.tenure_months),
        },
      });
    } else if (product.chit) {
      const g = product.chit;
      const used = await tx.chit_members.findMany({ where: { group_id: g.id }, select: { ticket_no: true } });
      let ticket = 1;
      while (used.some((u) => u.ticket_no === ticket)) ticket++;
      await tx.chit_members.create({ data: { group_id: g.id, ticket_no: ticket, customer_id: app.customer_id, account_id: account.id, joined_on: today } });
    }

    const portal = await ensureCustomerPortalUser(tx, app.customer_id);
    const updatedParams: Record<string, unknown> = { ...(app.product_params ? JSON.parse(app.product_params) : {}) };
    if (portal.tempPassword) {
      updatedParams.portalTempPasswordEnc = encryptString(portal.tempPassword);
    }
    await tx.customers.update({ where: { id: app.customer_id }, data: { status: 'ACTIVE' } });
    await tx.account_applications.update({
      where: { id: app.id },
      data: {
        account_id: account.id,
        status: 'ACCOUNT_CREATED',
        fulfilment_status: 'DONE',
        fulfilment_error: null,
        product_params: JSON.stringify(updatedParams),
      },
    });
    await recordAppStatus(tx, 'ACCOUNT', app.id, 'CEO_APPROVED', 'ACCOUNT_CREATED', ctx.actorUserId, `Account ${account.account_no}`);
    return account;
  });

  // Post-commit notification.
  const c = await prisma.customers.findUniqueOrThrow({ where: { id: result.customer_id }, include: { accounts: { where: { id: result.id }, include: { account_type: true } } } });
  await notifyUser(c.user_id, 'ACCOUNT_ACTIVATED', { accountNo: result.account_no, product: c.accounts[0]?.account_type.name_en });
  return result;
}

/** Transfer savings -> FD (FD_FUNDING) and activate the FD. Used at opening and for later funding. */
export async function fundFdFromSavings(tx: Tx, fdId: number, savingsAccountId: number, actorUserId: number, idemKey: string) {
  const fd = await tx.fd_accounts.findUniqueOrThrow({ where: { id: fdId }, include: { account: true } });
  if (fd.status !== 'PENDING_FUNDING') throw conflict('FD_ALREADY_FUNDED');
  const savings = await tx.accounts.findFirst({ where: { id: savingsAccountId, customer_id: fd.account.customer_id, status: 'ACTIVE' }, include: { account_type: true } });
  if (!savings || savings.account_type.category !== 'SAVINGS') throw unprocessable('FUNDING_ACCOUNT_INVALID');
  const bal = (await lockBalances(tx, [savings.id])).get(savings.id)!;
  if (available(bal, savings.minimum_balance).lessThan(fd.principal)) throw unprocessable('INSUFFICIENT_BALANCE');
  await createAndPost(tx, {
    txnType: 'FD_FUNDING',
    channel: 'TRANSFER',
    amount: fd.principal,
    accountId: fd.account_id,
    counterAccountId: savings.id,
    narration: `FD funding ${fd.account.account_no} from ${savings.account_no}`,
    initiatedBy: actorUserId,
    idempotencyKey: idemKey,
    requestHash: hashRequest({ fdId, savingsAccountId }),
    reference: `FD:${fd.id}`,
    receipt: true,
    lines: [
      { mappingKey: 'SAVINGS_DEPOSITS', accountId: savings.id, debit: fd.principal },
      { mappingKey: 'FD_DEPOSITS', accountId: fd.account_id, credit: fd.principal },
    ],
  });
  await activateFd(tx, fd.id, actorUserId);
}

export async function activateFd(tx: Tx, fdId: number, actorUserId: number) {
  const fd = await tx.fd_accounts.findUniqueOrThrow({ where: { id: fdId } });
  const start = businessDate();
  const m = fdMaturity(fd.principal, fd.interest_rate, fd.tenure_months, fd.compounding);
  await tx.fd_accounts.update({
    where: { id: fd.id },
    data: { status: 'ACTIVE', start_date: start, maturity_date: addMonths(start, fd.tenure_months), maturity_amount: m.maturityAmount },
  });
  await tx.accounts.update({ where: { id: fd.account_id }, data: { status: 'ACTIVE' } });
  await tx.account_status_history.create({ data: { account_id: fd.account_id, from_status: 'PENDING_FUNDING', to_status: 'ACTIVE', reason: 'FD funded', changed_by: actorUserId } });
}

// ------------------------------------------------------------------ approval handler

registerHandler({
  entityType: 'ACCOUNT_APPLICATION',
  async onStatus(tx, id, status, ctx) {
    const app = await tx.account_applications.findUniqueOrThrow({ where: { id }, include: { account_type: true, customer: true } });
    // When Manager approves a Savings/Current application whose customer uploaded KYC docs,
    // verify any PENDING KYC records and flip customer KYC status to VERIFIED so CEO approval can open the account.
    if (status === 'MANAGER_APPROVED' && ['SAVINGS', 'CURRENT'].includes(app.account_type.category)) {
      await tx.customer_kyc.updateMany({
        where: { customer_id: app.customer_id, status: 'PENDING' },
        data: { status: 'VERIFIED', verified_by: ctx.actorUserId, verified_at: new Date(), remarks: ctx.comments?.slice(0, 255) || 'Verified during application review' },
      });
      if (app.customer.kyc_status !== 'VERIFIED') {
        await tx.customers.update({
          where: { id: app.customer_id },
          data: {
            kyc_status: 'VERIFIED',
            status: app.customer.status === 'REGISTERED' || app.customer.status === 'KYC_PENDING' ? 'ACTIVE' : app.customer.status,
          },
        });
      }
    }
    await tx.account_applications.update({ where: { id }, data: { status: status as any } });
    await recordAppStatus(tx, 'ACCOUNT', id, app.status, status, ctx.actorUserId, ctx.comments);
  },
  async onRejected(tx, id, ctx) {
    const app = await tx.account_applications.update({ where: { id }, data: { status: 'REJECTED', rejection_reason: ctx.comments?.slice(0, 500) }, include: { customer: true } });
    await recordAppStatus(tx, 'ACCOUNT', id, null, 'REJECTED', ctx.actorUserId, ctx.comments);
    setImmediate(() => notifyUser(app.customer.user_id, 'APPLICATION_REJECTED', { applicationNo: app.application_no, reason: ctx.comments }));
  },
  async onReturned(tx, id, ctx) {
    const app = await tx.account_applications.update({ where: { id }, data: { status: 'RETURNED_FOR_CORRECTION', rejection_reason: ctx.comments?.slice(0, 500) }, include: { customer: true } });
    await recordAppStatus(tx, 'ACCOUNT', id, null, 'RETURNED_FOR_CORRECTION', ctx.actorUserId, ctx.comments);
    setImmediate(() => notifyUser(app.customer.user_id, 'APPLICATION_RETURNED', { applicationNo: app.application_no, reason: ctx.comments }));
  },
  async fulfil(id, ctx) {
    await prisma.account_applications.update({ where: { id }, data: { fulfilment_status: 'PENDING' } });
    try {
      await fulfilAccountApplication(id, ctx);
    } catch (e: any) {
      await prisma.account_applications.update({ where: { id }, data: { fulfilment_status: 'FAILED', fulfilment_error: String(e?.code ?? e?.message).slice(0, 500) } });
      throw e;
    }
  },
  async describe(id) {
    const a = await prisma.account_applications.findUnique({
      where: { id },
      include: {
        customer: {
          select: {
            id: true,
            customer_no: true,
            full_name: true,
            mobile: true,
            email: true,
            kyc_status: true,
            addresses: { where: { is_primary: true }, take: 1 },
            kyc_records: { select: { id: true, id_type: true, id_number_last4: true, status: true, remarks: true } },
            documents: { where: { deleted_at: null }, select: { id: true, doc_type: true, original_name: true, size_bytes: true, created_at: true } },
          },
        },
        account_type: { select: { code: true, name_en: true, name_mr: true } },
      },
    });
    return a
      ? {
          applicationNo: a.application_no,
          status: a.status,
          channel: a.channel,
          customer: a.customer,
          product: a.account_type,
          amount: a.requested_amount?.toFixed(2) ?? null,
          tenureMonths: a.tenure_months,
          link: `/applications/${a.id}`,
        }
      : null;
  },
});
