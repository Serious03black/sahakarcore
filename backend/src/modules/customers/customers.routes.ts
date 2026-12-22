import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, ok, orderBy, paged, pageArgs, paginationQuery, moneyString } from '../../shared/http';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { ensureReferralCode, linkReferrer } from '../referrals/referrals.service';
import { dateOnly, ageOn, businessDate } from '../../shared/dates';
import { nextValue, yearlyNumber } from '../../shared/sequences';
import { recordAppStatus } from '../accounts/application.status';
import { auditReq } from '../audit/audit.service';
import { addKyc, kycInput } from '../kyc/kyc.service';

export const customersRouter = Router();
customersRouter.use(...staff);

const addressSchema = z.object({
  addressType: z.enum(['PERMANENT', 'CURRENT', 'OFFICE']).default('PERMANENT'),
  line1: z.string().trim().min(3).max(160),
  line2: z.string().trim().max(160).optional(),
  city: z.string().trim().min(2).max(80),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().min(2).max(80).default('Maharashtra'),
  pincode: z.string().trim().regex(/^\d{6}$/),
});
export const nomineeSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  relationship: z.string().trim().min(2).max(40),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sharePercent: z.coerce.number().min(1).max(100).default(100),
  guardianName: z.string().trim().max(120).optional(),
  address: z.string().trim().max(255).optional(),
});

const referralCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,12}$/, 'INVALID_REFERRAL_CODE');

const createBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
  mobile: z.string().trim().regex(/^\d{10}$/, 'INVALID_MOBILE'),
  email: z.string().trim().email().max(160).optional().or(z.literal('').transform(() => undefined)),
  occupation: z.string().trim().max(80).optional(),
  annualIncome: moneyString.optional(),
  branchId: z.coerce.number().int().positive().optional(),
  address: addressSchema,
  kyc: z.array(kycInput).max(4).optional(),
  nominee: nomineeSchema.optional(),
  // Code of the existing customer who referred this one (optional).
  referralCode: referralCodeSchema.optional().or(z.literal('').transform(() => undefined)),
  // Optional deposit account type to open as a DRAFT application during registration.
  accountTypeCode: z.enum(['SAVINGS', 'CURRENT']).optional().or(z.literal('').transform(() => undefined)),
});

export const customerInclude = {
  addresses: true,
  kyc_records: { select: { id: true, id_type: true, id_number_last4: true, status: true, verified_at: true, remarks: true, created_at: true } },
  documents: { where: { deleted_at: null }, select: { id: true, doc_type: true, original_name: true, mime_type: true, size_bytes: true, kyc_id: true, created_at: true } },
  nominees: true,
  family_members: { include: { related_customer: { select: { id: true, customer_no: true, full_name: true } } } },
  branch: { select: { code: true, name: true } },
  user: { select: { username: true, status: true, last_login_at: true } },
} satisfies Prisma.customersInclude;

customersRouter.get(
  '/',
  requirePermission('customers.read'),
  validate(paginationQuery.extend({ status: z.string().optional(), kycStatus: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.customersWhereInput = {
      deleted_at: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.kycStatus ? { kyc_status: q.kycStatus } : {}),
      ...(q.search ? { OR: [{ full_name: { contains: q.search } }, { customer_no: { contains: q.search } }, { mobile: { contains: q.search } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.customers.findMany({
        where,
        ...pageArgs(q),
        orderBy: orderBy(q, ['id', 'full_name', 'customer_no', 'created_at']),
        include: { branch: { select: { name: true } }, _count: { select: { accounts: true } } },
      }),
      prisma.customers.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

customersRouter.post(
  '/',
  requirePermission('customers.create'),
  validate(createBody),
  ah(async (req, res) => {
    const b = req.body as z.infer<typeof createBody>;
    const dob = dateOnly(b.dateOfBirth);
    if (dob > businessDate() || ageOn(dob, businessDate()) > 120) throw conflict('INVALID_DATE_OF_BIRTH');
    if (b.referralCode && !req.auth!.permissions.has('referrals.manage')) throw forbidden('PERMISSION_DENIED', 'referrals.manage');
    if (b.accountTypeCode && !req.auth!.permissions.has('applications.create')) throw forbidden('PERMISSION_DENIED', 'applications.create');
    const branchId = b.branchId ?? req.auth!.branchId!;
    const { created, draftApplication } = await prisma.$transaction(async (tx) => {
      const c = await tx.customers.create({
        data: {
          customer_no: `C${String(await nextValue(tx, 'CUSTOMER')).padStart(7, '0')}`,
          branch_id: branchId,
          full_name: b.fullName,
          date_of_birth: dob,
          gender: b.gender,
          mobile: b.mobile,
          email: b.email,
          occupation: b.occupation,
          annual_income: b.annualIncome,
          created_by: req.auth!.userId,
          addresses: { create: { address_type: b.address.addressType, line1: b.address.line1, line2: b.address.line2, city: b.address.city, district: b.address.district, state: b.address.state, pincode: b.address.pincode, is_primary: true } },
          nominees: b.nominee
            ? { create: { full_name: b.nominee.fullName, relationship: b.nominee.relationship, date_of_birth: b.nominee.dateOfBirth ? dateOnly(b.nominee.dateOfBirth) : null, share_percent: b.nominee.sharePercent, guardian_name: b.nominee.guardianName, address: b.nominee.address } }
            : undefined,
        },
      });
      for (const k of b.kyc ?? []) await addKyc(tx, c.id, k);
      if (b.kyc?.length) await tx.customers.update({ where: { id: c.id }, data: { status: 'KYC_PENDING' } });
      if (b.referralCode) await linkReferrer(tx, c.id, b.referralCode);
      await ensureReferralCode(c.id, tx);
      let draftApp = null;
      if (b.accountTypeCode) {
        const accountType = await tx.account_types.findUnique({ where: { code: b.accountTypeCode } });
        if (!accountType || !accountType.is_active) throw notFound('ACCOUNT_TYPE_NOT_FOUND');
        const app = await tx.account_applications.create({
          data: {
            application_no: await yearlyNumber(tx, 'APP'),
            customer_id: c.id,
            account_type_id: accountType.id,
            channel: 'BRANCH',
            funding_source: 'NONE',
            status: 'DRAFT',
            created_by: req.auth!.userId,
          },
          include: { account_type: { select: { code: true, name_en: true, name_mr: true } } },
        });
        await recordAppStatus(tx, 'ACCOUNT', app.id, null, 'DRAFT', req.auth!.userId);
        draftApp = app;
      }
      return {
        created: await tx.customers.findUniqueOrThrow({ where: { id: c.id }, include: customerInclude }),
        draftApplication: draftApp,
      };
    });
    await auditReq(req, 'CUSTOMER_REGISTERED', 'CUSTOMER', created.id, {
      customerNo: created.customer_no,
      referred: !!b.referralCode,
      accountTypeCode: b.accountTypeCode ?? null,
    });
    // Family members sharing this mobile number (informational; mobile is not unique).
    const sameMobile = await prisma.customers.findMany({ where: { mobile: b.mobile, id: { not: created.id } }, select: { id: true, customer_no: true, full_name: true } });
    ok(res, { ...created, draftApplication, sameMobileCustomers: sameMobile }, 201);
  }),
);

customersRouter.get(
  '/:id',
  requirePermission('customers.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const c = await prisma.customers.findFirst({ where: { id: Number(req.params.id), deleted_at: null }, include: customerInclude });
    if (!c) throw notFound('CUSTOMER_NOT_FOUND');
    const accounts = await prisma.accounts.findMany({
      where: { customer_id: c.id },
      include: { account_type: true, balance: true },
      orderBy: { id: 'asc' },
    });
    const applications = await prisma.account_applications.findMany({ where: { customer_id: c.id }, include: { account_type: true }, orderBy: { id: 'desc' } });
    const { referred_by_customer_id: _r, ...rest } = c;
    let referral = null;
    if (req.auth!.permissions.has('referrals.read')) {
      const [referredBy, referredCount, earned] = await Promise.all([
        c.referred_by_customer_id ? prisma.customers.findUnique({ where: { id: c.referred_by_customer_id }, select: { id: true, customer_no: true, full_name: true } }) : null,
        prisma.customers.count({ where: { referred_by_customer_id: c.id } }),
        prisma.referral_commissions.aggregate({ where: { referrer_customer_id: c.id }, _sum: { amount: true } }),
      ]);
      referral = { code: c.referral_code ?? (await ensureReferralCode(c.id)), referredBy, referredAt: c.referred_at, referredCount, commissionEarned: (earned._sum.amount ?? 0).toString() };
    }
    ok(res, { ...rest, accounts, applications, referral });
  }),
);

/** Links a referrer afterwards (only before the customer's first chit installment). */
customersRouter.post(
  '/:id/referrer',
  requirePermission('referrals.manage'),
  validate(idParam, 'params'),
  validate(z.object({ referralCode: referralCodeSchema })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const c = await prisma.customers.findFirst({ where: { id, deleted_at: null } });
    if (!c) throw notFound('CUSTOMER_NOT_FOUND');
    const referrer = await prisma.$transaction((tx) => linkReferrer(tx, id, req.body.referralCode));
    await auditReq(req, 'CUSTOMER_REFERRER_LINKED', 'CUSTOMER', id, { referrerCustomerNo: referrer.customer_no });
    ok(res, { referredBy: { id: referrer.id, customer_no: referrer.customer_no, full_name: referrer.full_name } });
  }),
);

customersRouter.patch(
  '/:id',
  requirePermission('customers.update'),
  validate(idParam, 'params'),
  validate(createBody.pick({ fullName: true, mobile: true, email: true, occupation: true, annualIncome: true }).partial()),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const before = await prisma.customers.findFirst({ where: { id, deleted_at: null } });
    if (!before) throw notFound('CUSTOMER_NOT_FOUND');
    const b = req.body;
    const updated = await prisma.customers.update({
      where: { id },
      data: { full_name: b.fullName, mobile: b.mobile, email: b.email, occupation: b.occupation, annual_income: b.annualIncome },
    });
    // keep portal contact details in sync
    if (before.user_id && (b.mobile || b.email)) await prisma.users.update({ where: { id: before.user_id }, data: { mobile: b.mobile, email: b.email } });
    await auditReq(req, 'CUSTOMER_UPDATED', 'CUSTOMER', id, { before: { full_name: before.full_name, mobile: before.mobile, email: before.email }, after: b });
    ok(res, updated);
  }),
);

customersRouter.post(
  '/:id/addresses',
  requirePermission('customers.update'),
  validate(idParam, 'params'),
  validate(addressSchema.extend({ isPrimary: z.boolean().default(false) })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body;
    const a = await prisma.$transaction(async (tx) => {
      if (b.isPrimary) await tx.customer_addresses.updateMany({ where: { customer_id: id }, data: { is_primary: false } });
      return tx.customer_addresses.create({
        data: { customer_id: id, address_type: b.addressType, line1: b.line1, line2: b.line2, city: b.city, district: b.district, state: b.state, pincode: b.pincode, is_primary: b.isPrimary },
      });
    });
    await auditReq(req, 'CUSTOMER_ADDRESS_ADDED', 'CUSTOMER', id);
    ok(res, a, 201);
  }),
);

customersRouter.post(
  '/:id/nominees',
  requirePermission('customers.update'),
  validate(idParam, 'params'),
  validate(nomineeSchema.extend({ accountId: z.coerce.number().int().positive().optional() })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body;
    if (b.accountId) {
      const acc = await prisma.accounts.findFirst({ where: { id: b.accountId, customer_id: id } });
      if (!acc) throw notFound('ACCOUNT_NOT_FOUND');
    }
    const n = await prisma.nominees.create({
      data: { customer_id: id, account_id: b.accountId, full_name: b.fullName, relationship: b.relationship, date_of_birth: b.dateOfBirth ? dateOnly(b.dateOfBirth) : null, share_percent: b.sharePercent, guardian_name: b.guardianName, address: b.address },
    });
    await auditReq(req, 'NOMINEE_ADDED', 'CUSTOMER', id);
    ok(res, n, 201);
  }),
);

customersRouter.post(
  '/:id/family',
  requirePermission('customers.update'),
  validate(idParam, 'params'),
  validate(z.object({ relatedCustomerId: z.coerce.number().int().positive(), relationship: z.string().trim().min(2).max(40) })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    if (id === req.body.relatedCustomerId) throw conflict('CANNOT_RELATE_TO_SELF');
    const link = await prisma.customer_family_members.create({ data: { customer_id: id, related_customer_id: req.body.relatedCustomerId, relationship: req.body.relationship } });
    await auditReq(req, 'FAMILY_LINK_ADDED', 'CUSTOMER', id, req.body);
    ok(res, link, 201);
  }),
);
