import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, ok, pageArgs, paginationQuery } from '../../shared/http';
import { auditReq } from '../audit/audit.service';
import { D } from '../../shared/money';
import { businessDate, dateOnly } from '../../shared/dates';
import { previousPeriod, runFdReferralCommissions, runMonthlyCommissions } from './referrals.service';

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

/** Re-runs monthly chit and yearly FD referral commission calculations. */
referralsRouter.post(
  '/run',
  requirePermission('referrals.manage'),
  validate(z.object({ period: period.optional(), asOfDate: dateString.optional(), type: z.enum(['ALL', 'CHIT', 'FD']).default('ALL') })),
  ah(async (req, res) => {
    const p = req.body.period ?? previousPeriod();
    const asOf = req.body.asOfDate ? dateOnly(req.body.asOfDate) : businessDate();
    const chit = req.body.type === 'FD' ? null : await runMonthlyCommissions(p, req.auth!.userId);
    const fd = req.body.type === 'CHIT' ? null : await runFdReferralCommissions(asOf, req.auth!.userId);
    const r = {
      period: p,
      created: (chit?.created ?? 0) + (fd?.created ?? 0),
      credited: (chit?.credited ?? 0) + (fd?.credited ?? 0),
      chit,
      fd,
    };
    await auditReq(req, 'REFERRAL_COMMISSIONS_RUN', 'REFERRAL_COMMISSION', p, r);
    ok(res, r);
  }),
);
