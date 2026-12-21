import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idParam, ok, pageArgs, paginationQuery } from '../../shared/http';
import { conflict, notFound } from '../../shared/errors';
import { auditReq } from '../audit/audit.service';
import { D } from '../../shared/money';
import { businessDate, dateOnly } from '../../shared/dates';
import { previousPeriod, runFdReferralCommissions, runMonthlyCommissions, runStaffFdCommissions } from './referrals.service';

/** Staff view of customer referral commissions. */
export const referralsRouter = Router();
referralsRouter.use(...staff);

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'INVALID_PERIOD');

referralsRouter.get(
  '/commissions',
  requirePermission('referrals.read'),
  validate(paginationQuery.extend({ period: period.optional(), sourceType: z.enum(['CHIT', 'FD']).optional(), status: z.enum(['PENDING_ACCOUNT', 'CREDITED']).optional(), referrerId: z.coerce.number().int().positive().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.referral_commissionsWhereInput = {
      ...(q.period ? { period: q.period } : {}),
      ...(q.sourceType ? { source_type: q.sourceType } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.referrerId ? { referrer_customer_id: q.referrerId } : {}),
      ...(q.search ? { OR: [{ referrer: { full_name: { contains: q.search } } }, { referrer: { customer_no: { contains: q.search } } }, { referred: { customer_no: { contains: q.search } } }] } : {}),
    };
    const [items, total, sum] = await Promise.all([
      prisma.referral_commissions.findMany({
        where,
        include: {
          referrer: { select: { id: true, customer_no: true, full_name: true } },
          referred: { select: { id: true, customer_no: true, full_name: true } },
          fd_account: { select: { id: true, account: { select: { account_no: true } } } },
          credited_account: { select: { account_no: true } },
          transaction: { select: { id: true, txn_no: true } },
        },
        ...pageArgs(q),
        orderBy: [{ period: 'desc' }, { id: 'desc' }],
      }),
      prisma.referral_commissions.count({ where }),
      prisma.referral_commissions.aggregate({ where, _sum: { amount: true } }),
    ]);
    res.json({ success: true, data: items, meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)), totalAmount: D(sum._sum.amount ?? 0).toFixed(2) } });
  }),
);

/** Re-runs monthly chit, yearly customer FD referral, and yearly staff FD sourcing commission calculations. */
referralsRouter.post(
  '/run',
  requireAnyPermission('referrals.manage', 'staff_commissions.manage'),
  validate(z.object({ period: period.optional(), asOfDate: dateString.optional(), type: z.enum(['ALL', 'CHIT', 'FD', 'STAFF_FD']).default('ALL') })),
  ah(async (req, res) => {
    const p = req.body.period ?? previousPeriod();
    const asOf = req.body.asOfDate ? dateOnly(req.body.asOfDate) : businessDate();
    const runCustomer = req.body.type !== 'STAFF_FD' && req.auth!.permissions.has('referrals.manage');
    const chit = runCustomer && (req.body.type === 'ALL' || req.body.type === 'CHIT') ? await runMonthlyCommissions(p, req.auth!.userId) : null;
    const fd = runCustomer && (req.body.type === 'ALL' || req.body.type === 'FD') ? await runFdReferralCommissions(asOf, req.auth!.userId) : null;
    const staffFd =
      (req.body.type === 'ALL' || req.body.type === 'STAFF_FD') && req.auth!.permissions.has('staff_commissions.manage')
        ? await runStaffFdCommissions(asOf)
        : null;
    const r = {
      period: p,
      created: (chit?.created ?? 0) + (fd?.created ?? 0) + (staffFd?.created ?? 0),
      credited: (chit?.credited ?? 0) + (fd?.credited ?? 0),
      chit,
      fd,
      staffFd,
    };
    await auditReq(req, 'REFERRAL_COMMISSIONS_RUN', 'REFERRAL_COMMISSION', p, r);
    ok(res, r);
  }),
);

/** Lists yearly staff FD sourcing commissions (Manager/CEO see all; Team Leader sees own team; staff see own). */
referralsRouter.get(
  '/staff-commissions',
  requirePermission('staff_commissions.read'),
  validate(
    paginationQuery.extend({
      period: period.optional(),
      roleCode: z.string().optional(),
      status: z.enum(['ACCRUED', 'PAID']).optional(),
      employeeId: z.coerce.number().int().positive().optional(),
    }),
    'query',
  ),
  ah(async (req, res) => {
    const q = req.query as any;
    const canManage = req.auth!.permissions.has('staff_commissions.manage');
    const isTeamLeader = req.auth!.roles.includes('SALES_TEAM_LEADER') && req.auth!.permissions.has('sales_team.manage');
    const scopeWhere: Prisma.staff_fd_commissionsWhereInput = canManage
      ? q.employeeId
        ? { employee_id: q.employeeId }
        : {}
      : isTeamLeader
        ? { OR: [{ employee_id: req.auth!.employeeId! }, { employee: { reports_to_id: req.auth!.employeeId! } }] }
        : { employee_id: req.auth!.employeeId! };

    const where: Prisma.staff_fd_commissionsWhereInput = {
      ...scopeWhere,
      ...(q.period ? { period: q.period } : {}),
      ...(q.roleCode ? { role_code: q.roleCode } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { employee: { full_name: { contains: q.search } } },
              { employee: { employee_code: { contains: q.search } } },
              { fd_account: { account: { account_no: { contains: q.search } } } },
              { fd_account: { account: { customer: { full_name: { contains: q.search } } } } },
            ],
          }
        : {}),
    };
    const [items, total, sum] = await Promise.all([
      prisma.staff_fd_commissions.findMany({
        where,
        include: {
          employee: { select: { id: true, employee_code: true, full_name: true, designation: true } },
          fd_account: {
            select: {
              id: true,
              principal: true,
              start_date: true,
              tenure_months: true,
              account: { select: { account_no: true, customer: { select: { id: true, customer_no: true, full_name: true } } } },
            },
          },
          payer: { select: { username: true } },
        },
        ...pageArgs(q),
        orderBy: [{ period: 'desc' }, { id: 'desc' }],
      }),
      prisma.staff_fd_commissions.count({ where }),
      prisma.staff_fd_commissions.aggregate({ where, _sum: { amount: true } }),
    ]);
    res.json({
      success: true,
      data: items,
      meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)), totalAmount: D(sum._sum.amount ?? 0).toFixed(2) },
    });
  }),
);

referralsRouter.post(
  '/staff-commissions/:id/pay',
  requirePermission('staff_commissions.manage'),
  validate(idParam, 'params'),
  validate(z.object({ note: z.string().trim().max(255).optional() })),
  ah(async (req, res) => {
    const existing = await prisma.staff_fd_commissions.findUnique({ where: { id: Number(req.params.id) } });
    if (!existing) throw notFound('STAFF_COMMISSION_NOT_FOUND');
    if (existing.status === 'PAID') throw conflict('COMMISSION_ALREADY_PAID');
    const updated = await prisma.staff_fd_commissions.update({
      where: { id: existing.id },
      data: { status: 'PAID', paid_by: req.auth!.userId, paid_at: new Date(), payment_note: req.body.note ?? null },
    });
    await auditReq(req, 'STAFF_FD_COMMISSION_PAID', 'STAFF_FD_COMMISSION', updated.id, {
      employeeId: updated.employee_id,
      amount: updated.amount.toFixed(2),
      note: updated.payment_note,
    });
    ok(res, updated);
  }),
);
