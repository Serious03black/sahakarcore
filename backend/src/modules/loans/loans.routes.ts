import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idempotencyKey, idParam, moneyString, ok, orderBy, paged, pageArgs, paginationQuery } from '../../shared/http';
import { conflict, notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { businessDate, addMonths } from '../../shared/dates';
import { emiAmount, loanSchedule } from '../../services/calculators';
import { auditReq } from '../audit/audit.service';
import { assertModeAllowed, settlementMode } from '../transactions/settlement';
import * as svc from './loans.service';

export const loansRouter = Router();
loansRouter.use(...staff);

loansRouter.post(
  '/calculate-emi',
  requirePermission('loans.read'),
  validate(z.object({ amount: moneyString, rate: z.string().regex(/^\d{1,3}(\.\d{1,4})?$/), tenureMonths: z.coerce.number().int().min(1).max(360), method: z.enum(['REDUCING_BALANCE', 'FLAT']).default('REDUCING_BALANCE') })),
  ah(async (req, res) => {
    const b = req.body;
    const schedule = loanSchedule(D(b.amount), D(b.rate), b.tenureMonths, b.method, addMonths(businessDate(), 1));
    const totalInterest = schedule.reduce((a, r) => a.plus(r.interest), D(0));
    ok(res, {
      emi: emiAmount(D(b.amount), D(b.rate), b.tenureMonths, b.method).toFixed(2),
      totalInterest: totalInterest.toFixed(2),
      totalPayable: totalInterest.plus(b.amount).toFixed(2),
      schedule: schedule.map((r) => ({ ...r, openingPrincipal: r.openingPrincipal.toFixed(2), emi: r.emi.toFixed(2), principal: r.principal.toFixed(2), interest: r.interest.toFixed(2), closingPrincipal: r.closingPrincipal.toFixed(2) })),
    });
  }),
);

// ------------------------------------------------------------------ applications
loansRouter.get(
  '/applications',
  requirePermission('loans.read'),
  validate(paginationQuery.extend({ status: z.string().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.loan_applicationsWhereInput = {
      ...(q.status ? { status: { in: String(q.status).split(',') as any } } : {}),
      ...(q.search ? { OR: [{ application_no: { contains: q.search } }, { customer: { full_name: { contains: q.search } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.loan_applications.findMany({ where, include: { scheme: { select: { code: true, name_en: true, name_mr: true } }, customer: { select: { customer_no: true, full_name: true } } }, ...pageArgs(q), orderBy: orderBy(q, ['id', 'created_at', 'amount_requested']) }),
      prisma.loan_applications.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

loansRouter.post('/applications', requirePermission('loans.create'), validate(svc.loanApplicationBody), ah(async (req, res) => {
  const app = await svc.createLoanApplication(req.body, req.auth!.userId, 'BRANCH');
  await auditReq(req, 'LOAN_APPLICATION_CREATED', 'LOAN_APPLICATION', app.id, { amount: req.body.amount });
  ok(res, await svc.loanApplicationDetail(app.id), 201);
}));

loansRouter.get('/applications/:id', requirePermission('loans.read'), validate(idParam, 'params'), ah(async (req, res) => ok(res, await svc.loanApplicationDetail(Number(req.params.id)))));

loansRouter.post('/applications/:id/submit', requirePermission('loans.create'), validate(idParam, 'params'), ah(async (req, res) => {
  await svc.submitLoanApplication(Number(req.params.id), req.auth!.userId);
  await auditReq(req, 'LOAN_APPLICATION_SUBMITTED', 'LOAN_APPLICATION', req.params.id);
  ok(res, await svc.loanApplicationDetail(Number(req.params.id)));
}));

loansRouter.post('/applications/:id/cancel', requireAnyPermission('loans.create', 'applications.cancel'), validate(idParam, 'params'), ah(async (req, res) => {
  await svc.cancelLoanApplication(Number(req.params.id), req.auth!.userId);
  await auditReq(req, 'LOAN_APPLICATION_CANCELLED', 'LOAN_APPLICATION', req.params.id);
  ok(res, await svc.loanApplicationDetail(Number(req.params.id)));
}));

loansRouter.post(
  '/applications/:id/guarantors',
  requirePermission('loans.create'),
  validate(idParam, 'params'),
  validate(svc.loanApplicationBody.shape.guarantors.removeDefault().element),
  ah(async (req, res) => {
    const app = await prisma.loan_applications.findUnique({ where: { id: Number(req.params.id) } });
    if (!app) throw notFound('LOAN_APPLICATION_NOT_FOUND');
    if (!['DRAFT', 'RETURNED_FOR_CORRECTION', 'UNDER_VERIFICATION'].includes(app.status)) throw conflict('APPLICATION_NOT_EDITABLE');
    const g = req.body;
    const row = await prisma.loan_guarantors.create({ data: { loan_application_id: app.id, full_name: g.fullName, mobile: g.mobile, relationship: g.relationship, address: g.address, monthly_income: g.monthlyIncome, customer_id: g.customerId } });
    await auditReq(req, 'LOAN_GUARANTOR_ADDED', 'LOAN_APPLICATION', app.id);
    ok(res, row, 201);
  }),
);

loansRouter.post(
  '/guarantors/:id/verify',
  requirePermission('loans.verify'),
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(['VERIFIED', 'REJECTED']) })),
  ah(async (req, res) => {
    const g = await prisma.loan_guarantors.update({ where: { id: Number(req.params.id) }, data: { status: req.body.status } });
    await auditReq(req, 'LOAN_GUARANTOR_VERIFIED', 'LOAN_APPLICATION', g.loan_application_id, req.body);
    ok(res, g);
  }),
);

loansRouter.put(
  '/applications/:id/sanction-terms',
  requirePermission('loans.verify'),
  validate(idParam, 'params'),
  validate(z.object({ amount: moneyString, tenureMonths: z.coerce.number().int().positive(), rate: z.string().regex(/^\d{1,3}(\.\d{1,4})?$/).optional(), notes: z.string().trim().min(5).max(1000) })),
  ah(async (req, res) => {
    await svc.setSanctionTerms(Number(req.params.id), req.body);
    await auditReq(req, 'LOAN_SANCTION_TERMS_SET', 'LOAN_APPLICATION', req.params.id, req.body);
    ok(res, await svc.loanApplicationDetail(Number(req.params.id)));
  }),
);

loansRouter.post(
  '/applications/:id/disburse',
  requirePermission('loans.disburse'),
  validate(idParam, 'params'),
  validate(z.object({ mode: settlementMode, disbursementAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'OUT');
    const r = await svc.disburse(Number(req.params.id), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'LOAN_DISBURSED', 'LOAN_APPLICATION', req.params.id, { amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

// ------------------------------------------------------------------ loans
loansRouter.get(
  '/',
  requirePermission('loans.read'),
  validate(paginationQuery.extend({ status: z.string().optional(), overdue: z.coerce.boolean().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.loansWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue ? { schedule: { some: { status: { in: ['DUE', 'PARTIAL', 'OVERDUE'] }, due_date: { lt: businessDate() } } } } : {}),
      ...(q.search ? { OR: [{ account: { account_no: { contains: q.search } } }, { account: { customer: { full_name: { contains: q.search } } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.loans.findMany({ where, include: { scheme: { select: { code: true, name_en: true } }, account: { include: { customer: { select: { customer_no: true, full_name: true } }, balance: true } } }, ...pageArgs(q), orderBy: orderBy(q, ['id', 'disbursed_on', 'principal']) }),
      prisma.loans.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

loansRouter.get('/:id', requirePermission('loans.read'), validate(idParam, 'params'), ah(async (req, res) => {
  const loan = await svc.loadLoan(prisma, Number(req.params.id));
  ok(res, { ...loan, position: svc.loanPosition(loan), foreclosureQuote: loan.status === 'ACTIVE' ? svc.foreclosureQuote(loan) : null });
}));

loansRouter.post(
  '/:id/repay',
  requireAnyPermission('loans.repay'),
  validate(idParam, 'params'),
  validate(z.object({ amount: moneyString, mode: settlementMode, savingsAccountId: z.coerce.number().int().positive().optional(), idempotencyKey })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'IN');
    const r = await svc.repay(Number(req.params.id), req.auth!.userId, { ...req.body, amount: D(req.body.amount) });
    if (!r.replayed) await auditReq(req, 'LOAN_REPAYMENT', 'LOAN', req.params.id, { amount: req.body.amount });
    ok(res, { ...r.txn, replayed: r.replayed }, r.replayed ? 200 : 201);
  }),
);

loansRouter.post(
  '/:id/foreclose',
  requirePermission('loans.repay'),
  validate(idParam, 'params'),
  validate(z.object({ mode: settlementMode, savingsAccountId: z.coerce.number().int().positive().optional(), idempotencyKey, confirmTotal: moneyString })),
  ah(async (req, res) => {
    assertModeAllowed(req.auth!.permissions, req.body.mode, 'IN');
    const loan = await svc.loadLoan(prisma, Number(req.params.id));
    // Guard against a stale quote: the operator confirms the exact amount shown.
    if (loan.status === 'ACTIVE' && svc.foreclosureQuote(loan).total !== D(req.body.confirmTotal).toFixed(2)) throw unprocessable('FORECLOSURE_QUOTE_CHANGED');
    const r = await svc.foreclose(Number(req.params.id), req.auth!.userId, req.body);
    if (!r.replayed) await auditReq(req, 'LOAN_FORECLOSED', 'LOAN', req.params.id, { amount: r.txn.amount });
    ok(res, { ...r.txn, replayed: r.replayed });
  }),
);
