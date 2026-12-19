import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTransaction } from '../../database/prisma';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { dateOnly } from '../../shared/dates';
import { yearlyNumber } from '../../shared/sequences';
import { getSetting } from '../../shared/settings';
import { moneyString } from '../../shared/http';
import { startApproval, timelineFor } from '../approvals/approval.engine';
import { notifyUser } from '../notifications/notification.service';
import { recordAppStatus } from './application.status';
import { validateProduct } from './opening.service';
import { nomineeSchema } from '../customers/customers.routes';

export const applicationBody = z.object({
  customerId: z.coerce.number().int().positive(),
  accountTypeCode: z.enum(['SAVINGS', 'RD', 'FD', 'DAILY_DEPOSIT', 'CHIT_FUND']),
  schemeId: z.coerce.number().int().positive().optional(),
  amount: moneyString.optional(),
  tenureMonths: z.coerce.number().int().min(1).max(240).optional(),
  fundingSource: z.enum(['NONE', 'CASH', 'SAVINGS_TRANSFER']).default('NONE'),
  fundingAccountId: z.coerce.number().int().positive().optional(),
  params: z
    .object({
      payoutAccountId: z.coerce.number().int().positive().optional(),
      autoRenew: z.boolean().optional(),
      agentEmployeeId: z.coerce.number().int().positive().optional(),
      groupId: z.coerce.number().int().positive().optional(),
    })
    .default({}),
  nominee: nomineeSchema.optional(),
});
export type ApplicationInput = z.infer<typeof applicationBody>;

async function validateInput(input: ApplicationInput) {
  const customer = await prisma.customers.findFirst({ where: { id: input.customerId, deleted_at: null } });
  if (!customer) throw notFound('CUSTOMER_NOT_FOUND');
  if (customer.status === 'BLOCKED') throw unprocessable('CUSTOMER_BLOCKED');
  const type = await prisma.account_types.findUnique({ where: { code: input.accountTypeCode } });
  if (!type || !type.is_active) throw unprocessable('PRODUCT_NOT_AVAILABLE');
  if (type.category === 'FIXED_DEPOSIT' && !['CASH', 'SAVINGS_TRANSFER'].includes(input.fundingSource)) throw unprocessable('FUNDING_SOURCE_REQUIRED');
  if (type.category !== 'FIXED_DEPOSIT' && input.fundingSource !== 'NONE') throw unprocessable('FUNDING_NOT_APPLICABLE');
  for (const accId of [input.fundingAccountId, input.params.payoutAccountId].filter(Boolean) as number[]) {
    const acc = await prisma.accounts.findFirst({ where: { id: accId, customer_id: customer.id, status: 'ACTIVE' }, include: { account_type: true } });
    if (!acc || acc.account_type.category !== 'SAVINGS') throw unprocessable('FUNDING_ACCOUNT_INVALID');
  }
  if (input.fundingSource === 'SAVINGS_TRANSFER' && !input.fundingAccountId) throw unprocessable('FUNDING_ACCOUNT_REQUIRED');
  let amount = input.amount ? D(input.amount) : null;
  if (type.category === 'CHIT_FUND') {
    const g = await prisma.chit_groups.findUnique({ where: { id: input.params.groupId ?? 0 }, include: { scheme: true } });
    if (!g) throw unprocessable('CHIT_GROUP_NOT_OPEN');
    amount = g.scheme.installment_amount;
  }
  await validateProduct(prisma, type.category, { schemeId: input.schemeId, amount, tenureMonths: input.tenureMonths, params: input.params, customerId: customer.id });
  return { customer, type, amount };
}

export async function createApplication(input: ApplicationInput, makerUserId: number, channel: 'BRANCH' | 'ONLINE') {
  const { type, amount } = await validateInput(input);
  const app = await withTransaction(async (tx) => {
    const a = await tx.account_applications.create({
      data: {
        application_no: await yearlyNumber(tx, 'APP'),
        customer_id: input.customerId,
        account_type_id: type.id,
        scheme_id: input.schemeId ?? null,
        channel,
        requested_amount: amount,
        tenure_months: type.category === 'CHIT_FUND' ? null : input.tenureMonths ?? null,
        product_params: JSON.stringify(input.params ?? {}),
        funding_source: input.fundingSource,
        funding_account_id: input.fundingAccountId ?? null,
        created_by: makerUserId,
      },
    });
    if (input.nominee) {
      const n = input.nominee;
      await tx.nominees.create({
        data: { customer_id: input.customerId, application_id: a.id, full_name: n.fullName, relationship: n.relationship, date_of_birth: n.dateOfBirth ? dateOnly(n.dateOfBirth) : null, share_percent: n.sharePercent, guardian_name: n.guardianName, address: n.address },
      });
    }
    await recordAppStatus(tx, 'ACCOUNT', a.id, null, 'DRAFT', makerUserId);
    return a;
  });
  return app;
}

export async function updateApplication(id: number, input: Partial<ApplicationInput>, actorUserId: number) {
  const app = await prisma.account_applications.findUnique({ where: { id }, include: { account_type: true } });
  if (!app) throw notFound('APPLICATION_NOT_FOUND');
  if (!['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(app.status)) throw conflict('APPLICATION_NOT_EDITABLE');
  const merged: ApplicationInput = {
    customerId: app.customer_id,
    accountTypeCode: app.account_type.code as ApplicationInput['accountTypeCode'],
    schemeId: input.schemeId ?? app.scheme_id ?? undefined,
    amount: input.amount ?? app.requested_amount?.toFixed(2),
    tenureMonths: input.tenureMonths ?? app.tenure_months ?? undefined,
    fundingSource: input.fundingSource ?? (app.funding_source as ApplicationInput['fundingSource']),
    fundingAccountId: input.fundingAccountId ?? app.funding_account_id ?? undefined,
    params: { ...(app.product_params ? JSON.parse(app.product_params) : {}), ...(input.params ?? {}) },
  };
  const { amount } = await validateInput(merged);
  return prisma.account_applications.update({
    where: { id },
    data: {
      scheme_id: merged.schemeId,
      requested_amount: amount,
      tenure_months: merged.tenureMonths,
      funding_source: merged.fundingSource,
      funding_account_id: merged.fundingAccountId,
      product_params: JSON.stringify(merged.params),
      updated_at: new Date(),
    },
  });
}

/** Submit (or resubmit after correction) into the configured approval workflow. */
export async function submitApplication(id: number, makerUserId: number) {
  const app = await prisma.account_applications.findUnique({ where: { id }, include: { account_type: true, customer: { include: { kyc_records: true, documents: { where: { deleted_at: null } } } } } });
  if (!app) throw notFound('APPLICATION_NOT_FOUND');
  if (!['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(app.status)) throw conflict('APPLICATION_NOT_SUBMITTABLE');
  // KYC completeness gate before anything reaches an approver.
  if (!app.customer.kyc_records.length) throw unprocessable('KYC_REQUIRED');
  if (app.customer.kyc_status === 'REJECTED') throw unprocessable('KYC_REJECTED');
  if (app.channel === 'BRANCH') {
    const required = (await getSetting('kyc.required_documents', 'PHOTO,ID_PROOF')).split(',').map((s) => s.trim()).filter(Boolean);
    const missing = required.filter((d) => !app.customer.documents.some((doc) => doc.doc_type === d));
    if (missing.length) throw unprocessable('DOCUMENTS_MISSING', `Missing documents: ${missing.join(', ')}`, { missing });
  } else if (app.customer.kyc_status !== 'VERIFIED') {
    throw unprocessable('KYC_NOT_VERIFIED');
  }
  const updated = await withTransaction(async (tx) => {
    const prev = app.status;
    await tx.account_applications.update({ where: { id }, data: { status: 'SUBMITTED', submitted_at: new Date(), rejection_reason: null } });
    await recordAppStatus(tx, 'ACCOUNT', id, prev, 'SUBMITTED', makerUserId);
    const req = await startApproval(tx, {
      workflowCode: app.account_type.opening_workflow_code,
      entityType: 'ACCOUNT_APPLICATION',
      entityId: id,
      summary: `${app.account_type.name_en} for ${app.customer.full_name} (${app.customer.customer_no})`,
      amount: app.requested_amount,
      makerUserId,
    });
    return tx.account_applications.update({ where: { id }, data: { approval_request_id: req.id } });
  });
  await notifyUser(app.customer.user_id, 'APPLICATION_SUBMITTED', { applicationNo: app.application_no });
  return updated;
}

export async function cancelApplication(id: number, actorUserId: number) {
  const app = await prisma.account_applications.findUnique({ where: { id } });
  if (!app) throw notFound('APPLICATION_NOT_FOUND');
  if (!['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(app.status)) throw conflict('APPLICATION_NOT_CANCELLABLE');
  return withTransaction(async (tx) => {
    await recordAppStatus(tx, 'ACCOUNT', id, app.status, 'CANCELLED', actorUserId);
    return tx.account_applications.update({ where: { id }, data: { status: 'CANCELLED' } });
  });
}

export const applicationInclude = {
  customer: { select: { id: true, customer_no: true, full_name: true, mobile: true, kyc_status: true, user_id: true } },
  account_type: true,
  account: { select: { id: true, account_no: true, status: true } },
  creator: { select: { username: true, employee: { select: { full_name: true } } } },
  nominees: true,
} satisfies Prisma.account_applicationsInclude;

export async function applicationDetail(id: number) {
  const app = await prisma.account_applications.findUnique({ where: { id }, include: applicationInclude });
  if (!app) throw notFound('APPLICATION_NOT_FOUND');
  const [history, approvals] = await Promise.all([
    prisma.application_status_history.findMany({ where: { application_type: 'ACCOUNT', application_id: id }, orderBy: { id: 'asc' } }),
    timelineFor('ACCOUNT_APPLICATION', id),
  ]);
  return { ...app, product_params: app.product_params ? JSON.parse(app.product_params) : {}, history, approvals };
}
