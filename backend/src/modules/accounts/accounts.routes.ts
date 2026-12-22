import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTransaction } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, moneyString, ok, orderBy, paged, pageArgs, paginationQuery } from '../../shared/http';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { businessDate } from '../../shared/dates';
import { decryptString } from '../../shared/crypto';
import { auditReq } from '../audit/audit.service';
import { lockBalances, available } from '../ledger/ledger.service';
import { runFulfilment } from '../approvals/approval.engine';
import { STAFF_FD_COMMISSION_ROLES } from '../referrals/referrals.service';
import * as apps from './applications.service';
import { accountStatement } from './statement.service';

export const accountsRouter = Router();
accountsRouter.use(...staff);

// ------------------------------------------------------------------ products / schemes (read)
accountsRouter.get(
  '/products',
  ah(async (_req, res) => {
    const today = businessDate();
    const win = { is_active: true, effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] };
    const [types, fd, rd, dd, chit, loan, chitGroups] = await Promise.all([
      prisma.account_types.findMany({ where: { is_active: true }, orderBy: { number_code: 'asc' } }),
      prisma.fd_schemes.findMany({ where: win }),
      prisma.rd_schemes.findMany({ where: win }),
      prisma.daily_deposit_schemes.findMany({ where: win }),
      prisma.chit_schemes.findMany({ where: { is_active: true } }),
      prisma.loan_schemes.findMany({ where: win }),
      prisma.chit_groups.findMany({ where: { status: 'FORMING' }, include: { scheme: true, _count: { select: { members: true } } } }),
    ]);
    ok(res, { accountTypes: types, schemes: { FD: fd, RD: rd, DAILY_DEPOSIT: dd, CHIT_FUND: chit, LOAN: loan }, chitGroups });
  }),
);

accountsRouter.get(
  '/accounts/sourcing-staff',
  requireAnyPermission('applications.create', 'applications.read', 'deposits.read'),
  ah(async (_req, res) => {
    const list = await prisma.employees.findMany({
      where: {
        deleted_at: null,
        status: 'ACTIVE',
        user: { user_roles: { some: { role: { code: { in: [...STAFF_FD_COMMISSION_ROLES] } } } } },
      },
      select: {
        id: true,
        employee_code: true,
        full_name: true,
        designation: true,
        user: { select: { user_roles: { select: { role: { select: { code: true } } } } } },
      },
      orderBy: { full_name: 'asc' },
    });
    ok(
      res,
      list.map((e) => ({
        id: e.id,
        employee_code: e.employee_code,
        full_name: e.full_name,
        designation: e.designation,
        roles: e.user.user_roles.map((r) => r.role.code),
      })),
    );
  }),
);

// ------------------------------------------------------------------ applications
accountsRouter.get(
  '/applications',
  requirePermission('applications.read'),
  validate(paginationQuery.extend({ status: z.string().optional(), accountTypeCode: z.string().optional(), mine: z.coerce.boolean().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.account_applicationsWhereInput = {
      ...(q.status ? { status: { in: String(q.status).split(',') as any } } : {}),
      ...(q.accountTypeCode ? { account_type: { code: q.accountTypeCode } } : {}),
      ...(q.mine ? { created_by: req.auth!.userId } : {}),
      ...(q.search ? { OR: [{ application_no: { contains: q.search } }, { customer: { full_name: { contains: q.search } } }, { customer: { customer_no: { contains: q.search } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.account_applications.findMany({ where, include: apps.applicationInclude, ...pageArgs(q), orderBy: orderBy(q, ['id', 'created_at', 'status']) }),
      prisma.account_applications.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

accountsRouter.post(
  '/applications',
  requirePermission('applications.create'),
  validate(apps.applicationBody),
  ah(async (req, res) => {
    const app = await apps.createApplication(req.body, req.auth!.userId, 'BRANCH');
    await auditReq(req, 'APPLICATION_CREATED', 'ACCOUNT_APPLICATION', app.id, { applicationNo: app.application_no });
    ok(res, await apps.applicationDetail(app.id), 201);
  }),
);

accountsRouter.get('/applications/:id', requirePermission('applications.read'), validate(idParam, 'params'), ah(async (req, res) => ok(res, await apps.applicationDetail(Number(req.params.id)))));

accountsRouter.get(
  '/applications/:id/portal-credentials',
  requirePermission('applications.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const app = await prisma.account_applications.findUnique({
      where: { id: Number(req.params.id) },
      include: {
        account: { select: { account_no: true } },
        customer: { select: { customer_no: true, user: { select: { username: true, must_change_password: true } } } },
      },
    });
    if (!app) throw notFound('APPLICATION_NOT_FOUND');
    if (!app.account) throw conflict('ACCOUNT_NOT_CREATED_YET');
    const params = (app.product_params ? JSON.parse(app.product_params) : {}) as Record<string, unknown>;
    const enc = typeof params.portalTempPasswordEnc === 'string' ? params.portalTempPasswordEnc : null;
    const tempPassword = enc ? decryptString(enc) : null;
    await auditReq(req, 'CUSTOMER_TEMP_PASSWORD_VIEWED', 'ACCOUNT_APPLICATION', app.id, {
      customerNo: app.customer.customer_no,
      accountNo: app.account.account_no,
    });
    ok(res, {
      accountNo: app.account.account_no,
      username: app.customer.user?.username ?? app.customer.customer_no,
      tempPassword,
      mustChangePassword: Boolean(app.customer.user?.must_change_password),
    });
  }),
);

accountsRouter.patch(
  '/applications/:id',
  requirePermission('applications.create'),
  validate(idParam, 'params'),
  validate(apps.applicationBody.partial()),
  ah(async (req, res) => {
    await apps.updateApplication(Number(req.params.id), req.body, req.auth!.userId);
    await auditReq(req, 'APPLICATION_UPDATED', 'ACCOUNT_APPLICATION', req.params.id, req.body);
    ok(res, await apps.applicationDetail(Number(req.params.id)));
  }),
);

accountsRouter.post(
  '/applications/:id/submit',
  requirePermission('applications.create'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    await apps.submitApplication(Number(req.params.id), req.auth!.userId);
    await auditReq(req, 'APPLICATION_SUBMITTED', 'ACCOUNT_APPLICATION', req.params.id);
    ok(res, await apps.applicationDetail(Number(req.params.id)));
  }),
);

accountsRouter.post(
  '/applications/:id/cancel',
  requirePermission('applications.cancel'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    await apps.cancelApplication(Number(req.params.id), req.auth!.userId);
    await auditReq(req, 'APPLICATION_CANCELLED', 'ACCOUNT_APPLICATION', req.params.id);
    ok(res, await apps.applicationDetail(Number(req.params.id)));
  }),
);

/** Retry account creation after a failed fulfilment (e.g. funding was short at the time). */
accountsRouter.post(
  '/applications/:id/fulfil',
  requirePermission('applications.create'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const app = await prisma.account_applications.findUnique({ where: { id: Number(req.params.id) } });
    if (!app?.approval_request_id) throw notFound('APPLICATION_NOT_FOUND');
    await runFulfilment(app.approval_request_id, req.auth!.userId);
    await auditReq(req, 'APPLICATION_FULFILMENT_RETRIED', 'ACCOUNT_APPLICATION', app.id);
    ok(res, await apps.applicationDetail(app.id));
  }),
);

// ------------------------------------------------------------------ accounts
const accountInclude = {
  account_type: true,
  customer: { select: { id: true, customer_no: true, full_name: true, mobile: true } },
  balance: true,
  branch: { select: { name: true } },
} satisfies Prisma.accountsInclude;

export function balanceView(a: { balance: { ledger_balance: Prisma.Decimal; hold_amount: Prisma.Decimal } | null; minimum_balance?: Prisma.Decimal }) {
  const ledger = D(a.balance?.ledger_balance ?? 0);
  const hold = D(a.balance?.hold_amount ?? 0);
  return { ledgerBalance: ledger.toFixed(2), holdAmount: hold.toFixed(2), availableBalance: ledger.minus(hold).toFixed(2) };
}

accountsRouter.get(
  '/accounts',
  requirePermission('accounts.read'),
  validate(paginationQuery.extend({ type: z.string().optional(), status: z.string().optional(), customerId: z.coerce.number().int().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.accountsWhereInput = {
      ...(q.type ? { account_type: { code: q.type } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.customerId ? { customer_id: q.customerId } : {}),
      ...(q.search ? { OR: [{ account_no: { contains: q.search } }, { customer: { full_name: { contains: q.search } } }, { customer: { customer_no: { contains: q.search } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.accounts.findMany({ where, include: accountInclude, ...pageArgs(q), orderBy: orderBy(q, ['id', 'account_no', 'opened_on']) }),
      prisma.accounts.count({ where }),
    ]);
    paged(res, items.map((a) => ({ ...a, ...balanceView(a) })), total, q);
  }),
);

accountsRouter.get(
  '/accounts/lookup/:accountNo',
  requirePermission('accounts.read'),
  ah(async (req, res) => {
    const a = await prisma.accounts.findUnique({ where: { account_no: String(req.params.accountNo) }, include: accountInclude });
    if (!a) throw notFound('ACCOUNT_NOT_FOUND');
    ok(res, { ...a, ...balanceView(a) });
  }),
);

accountsRouter.get(
  '/accounts/:id',
  requirePermission('accounts.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const a = await prisma.accounts.findUnique({
      where: { id: Number(req.params.id) },
      include: {
        ...accountInclude,
        holds: { orderBy: { id: 'desc' } },
        status_history: { orderBy: { id: 'desc' } },
        nominees: true,
        fd_account: { include: { scheme: true } },
        rd_account: { include: { scheme: true, installments: { orderBy: { installment_no: 'asc' } } } },
        dd_account: { include: { scheme: true, agent: { select: { full_name: true } } } },
        chit_member: { include: { group: { include: { scheme: true } } } },
        loan: true,
      },
    });
    if (!a) throw notFound('ACCOUNT_NOT_FOUND');
    ok(res, { ...a, ...balanceView(a) });
  }),
);

accountsRouter.get(
  '/accounts/:id/statement',
  requirePermission('accounts.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    ok(res, await accountStatement(Number(req.params.id), q.from, q.to));
  }),
);

accountsRouter.post(
  '/accounts/:id/status',
  requirePermission('accounts.manage'),
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(['ACTIVE', 'DORMANT', 'FROZEN']), reason: z.string().trim().min(3).max(255) })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const a = await prisma.accounts.findUnique({ where: { id } });
    if (!a) throw notFound('ACCOUNT_NOT_FOUND');
    if (['CLOSED', 'MATURED', 'PENDING_FUNDING'].includes(a.status)) throw conflict('ACCOUNT_STATUS_LOCKED');
    const updated = await prisma.accounts.update({
      where: { id },
      data: { status: req.body.status, status_history: { create: { from_status: a.status, to_status: req.body.status, reason: req.body.reason, changed_by: req.auth!.userId } } },
    });
    await auditReq(req, 'ACCOUNT_STATUS_CHANGED', 'ACCOUNT', id, { from: a.status, to: req.body.status, reason: req.body.reason });
    ok(res, updated);
  }),
);

accountsRouter.post(
  '/accounts/:id/holds',
  requirePermission('holds.manage'),
  validate(idParam, 'params'),
  validate(z.object({ holdType: z.enum(['HOLD', 'LIEN']), amount: moneyString, reason: z.string().trim().min(3).max(255), reference: z.string().max(40).optional() })),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const hold = await withTransaction(async (tx) => {
      const acc = await tx.accounts.findUnique({ where: { id } });
      if (!acc || acc.status === 'CLOSED') throw notFound('ACCOUNT_NOT_FOUND');
      const bal = (await lockBalances(tx, [id])).get(id)!;
      if (available(bal).lessThan(req.body.amount)) throw unprocessable('INSUFFICIENT_BALANCE');
      await tx.account_balances.update({ where: { account_id: id }, data: { hold_amount: { increment: req.body.amount } } });
      return tx.account_holds.create({
        data: { account_id: id, hold_type: req.body.holdType, amount: req.body.amount, reason: req.body.reason, reference: req.body.reference, created_by: req.auth!.userId },
      });
    });
    await auditReq(req, 'HOLD_PLACED', 'ACCOUNT', id, req.body);
    ok(res, hold, 201);
  }),
);

accountsRouter.post(
  '/holds/:id/release',
  requirePermission('holds.manage'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const hold = await withTransaction(async (tx) => releaseHold(tx, id, req.auth!.userId));
    await auditReq(req, 'HOLD_RELEASED', 'ACCOUNT', hold.account_id, { holdId: id });
    ok(res, hold);
  }),
);

export async function releaseHold(tx: Prisma.TransactionClient, holdId: number, by: number) {
  const hold = await tx.account_holds.findUnique({ where: { id: holdId } });
  if (!hold) throw notFound('HOLD_NOT_FOUND');
  if (hold.status !== 'ACTIVE') throw conflict('HOLD_NOT_ACTIVE');
  await lockBalances(tx, [hold.account_id]);
  await tx.account_balances.update({ where: { account_id: hold.account_id }, data: { hold_amount: { decrement: hold.amount } } });
  return tx.account_holds.update({ where: { id: holdId }, data: { status: 'RELEASED', released_by: by, released_at: new Date() } });
}
