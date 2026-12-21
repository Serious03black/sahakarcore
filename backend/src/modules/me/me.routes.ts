import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { customer } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idempotencyKey, idParam, moneyString, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { badRequest, notFound, unprocessable } from '../../shared/errors';
import { D } from '../../shared/money';
import { maskAccount, maskEmail, maskMobile } from '../../shared/crypto';
import { nextValue } from '../../shared/sequences';
import { balanceView } from '../accounts/accounts.routes';
import { accountStatement } from '../accounts/statement.service';
import { applicationBody, applicationDetail, cancelApplication, createApplication, submitApplication } from '../accounts/applications.service';
import { createLoanApplication, foreclosureQuote, loadLoan, loanApplicationBody, loanPosition, repay, submitLoanApplication } from '../loans/loans.service';
import { loadRd, payInstallments, rdDues } from '../rd/rd.service';
import { loadDd, missedCollections } from '../daily-deposit/dd.service';
import { closureQuote as fdClosureQuote } from '../fd/fd.service';
import { createDepositRequest, createWithdrawalRequest } from '../payments/payments.service';
import { statementPdf } from '../reports/pdf.service';
import { auditReq } from '../audit/audit.service';
import { emiAmount, loanSchedule } from '../../services/calculators';
import { previousPeriod, referralSummaryFor } from '../referrals/referrals.service';

/**
 * Customer self-service API. Every query is pinned to req.auth.customerId,
 * which comes from the server-side session — never from the request.
 * Records belonging to other customers answer 404 (not 403) so their
 * existence is not revealed.
 */
export const meRouter = Router();
meRouter.use(...customer);

const cid = (req: Request) => req.auth!.customerId!;

async function myAccount(req: Request, accountId: number) {
  const acc = await prisma.accounts.findFirst({ where: { id: accountId, customer_id: cid(req) }, include: { account_type: true, balance: true } });
  if (!acc) throw notFound('ACCOUNT_NOT_FOUND');
  return acc;
}

async function mySavings(req: Request, accountId: number) {
  const acc = await myAccount(req, accountId);
  if (acc.account_type.category !== 'SAVINGS' || acc.status !== 'ACTIVE') throw unprocessable('SAVINGS_ACCOUNT_REQUIRED');
  return acc;
}

const accountIdParam = z.object({ accountId: z.coerce.number().int().positive() });

// ------------------------------------------------------------------ dashboard & profile
meRouter.get('/dashboard', ah(async (req, res) => {
  const accounts = await prisma.accounts.findMany({ where: { customer_id: cid(req), status: { in: ['ACTIVE', 'DORMANT', 'FROZEN'] } }, include: { account_type: true, balance: true } });
  const deposits = accounts.filter((a) => a.account_type.category !== 'LOAN');
  const loanAccounts = accounts.filter((a) => a.account_type.category === 'LOAN');
  const [cust, recent, unread, upcomingRd, loans, referralTotal, referralLast] = await Promise.all([
    prisma.customers.findUniqueOrThrow({ where: { id: cid(req) }, select: { kyc_status: true } }),
    prisma.transactions.findMany({ where: { account: { customer_id: cid(req) }, status: 'POSTED' }, orderBy: { id: 'desc' }, take: 5, include: { account: { select: { account_no: true } } } }),
    prisma.notifications.count({ where: { user_id: req.auth!.userId, read_at: null } }),
    prisma.rd_installments.findMany({ where: { rd_account: { account: { customer_id: cid(req) } }, status: { in: ['DUE', 'OVERDUE'] } }, orderBy: { due_date: 'asc' }, take: 5, include: { rd_account: { select: { account: { select: { account_no: true } } } } } }),
    prisma.loans.findMany({ where: { account_id: { in: loanAccounts.map((a) => a.id) }, status: 'ACTIVE' }, include: { schedule: { where: { status: { in: ['DUE', 'OVERDUE', 'PARTIAL'] } }, orderBy: { installment_no: 'asc' }, take: 1 } } }),
    // Only commissions this customer EARNED as a referrer; nothing about who referred them.
    prisma.referral_commissions.aggregate({ where: { referrer_customer_id: cid(req) }, _sum: { amount: true }, _count: true }),
    prisma.referral_commissions.aggregate({ where: { referrer_customer_id: cid(req), period: previousPeriod() }, _sum: { amount: true } }),
  ]);
  const totalDeposits = deposits.reduce((s, a) => s.plus(a.balance?.ledger_balance ?? 0), D(0));
  const totalLoanOutstanding = loanAccounts.reduce((s, a) => s.plus(a.balance?.ledger_balance ?? 0), D(0));
  ok(res, {
    kycStatus: cust.kyc_status,
    totals: { deposits: totalDeposits.toFixed(2), loanOutstanding: totalLoanOutstanding.toFixed(2), accounts: accounts.length },
    accounts: accounts.map((a) => ({ id: a.id, accountNo: a.account_no, type: a.account_type.code, category: a.account_type.category, status: a.status, ...balanceView(a) })),
    recentTransactions: recent,
    upcomingRdInstallments: upcomingRd,
    nextEmis: loans.map((l) => ({ loanId: l.id, accountId: l.account_id, next: l.schedule[0] ?? null })),
    unreadNotifications: unread,
    referralEarnings: {
      total: D(referralTotal._sum.amount ?? 0).toFixed(2),
      lastMonth: D(referralLast._sum.amount ?? 0).toFixed(2),
      lastMonthPeriod: previousPeriod(),
      commissions: referralTotal._count,
    },
  });
}));

meRouter.get('/profile', ah(async (req, res) => {
  const c = await prisma.customers.findUniqueOrThrow({
    where: { id: cid(req) },
    include: { addresses: true, nominees: true, branch: { select: { name: true, code: true } }, kyc_records: { select: { id: true, id_type: true, id_number_last4: true, status: true, verified_at: true } } },
  });
  // Who referred this customer (and when) is the referrer's business only; staff ids are internal.
  const { referred_by_customer_id: _rb, referred_at: _ra, created_by: _cb, ...profile } = c;
  ok(res, { ...profile, mobileMasked: maskMobile(c.mobile), emailMasked: c.email ? maskEmail(c.email) : null });
}));

// ------------------------------------------------------------------ referrals (the customer as REFERRER only)
meRouter.get('/referrals', ah(async (req, res) => ok(res, await referralSummaryFor(cid(req)))));

meRouter.get('/kyc', ah(async (req, res) => {
  const c = await prisma.customers.findUniqueOrThrow({ where: { id: cid(req) }, select: { kyc_status: true } });
  const [records, documents] = await Promise.all([
    prisma.customer_kyc.findMany({ where: { customer_id: cid(req) }, select: { id_type: true, id_number_last4: true, status: true, verified_at: true, remarks: true } }),
    prisma.customer_documents.findMany({ where: { customer_id: cid(req), deleted_at: null }, select: { id: true, doc_type: true, original_name: true, created_at: true } }),
  ]);
  ok(res, { kycStatus: c.kyc_status, records: records.map((r) => ({ ...r, idNumberMasked: `XXXX${r.id_number_last4}` })), documents });
}));

// ------------------------------------------------------------------ accounts & statements
meRouter.get('/accounts', ah(async (req, res) => {
  const accounts = await prisma.accounts.findMany({ where: { customer_id: cid(req) }, include: { account_type: true, balance: true }, orderBy: { id: 'asc' } });
  ok(res, accounts.map((a) => ({ ...a, ...balanceView(a) })));
}));

meRouter.get('/accounts/:accountId', validate(accountIdParam, 'params'), ah(async (req, res) => {
  const a = await myAccount(req, Number(req.params.accountId));
  const [holds, nominees] = await Promise.all([
    prisma.account_holds.findMany({ where: { account_id: a.id, status: 'ACTIVE' }, select: { id: true, amount: true, reason: true, created_at: true } }),
    prisma.nominees.findMany({ where: { account_id: a.id } }),
  ]);
  ok(res, { ...a, ...balanceView(a), holds, nominees });
}));

meRouter.get(
  '/accounts/:accountId/transactions',
  validate(accountIdParam, 'params'),
  validate(paginationQuery.extend({ from: dateString.optional(), to: dateString.optional() }), 'query'),
  ah(async (req, res) => {
    const a = await myAccount(req, Number(req.params.accountId));
    const q = req.query as any;
    const where: Prisma.transactionsWhereInput = {
      OR: [{ account_id: a.id }, { counter_account_id: a.id }],
      status: { in: ['POSTED', 'REVERSED', 'PENDING_APPROVAL', 'APPROVED'] },
      ...(q.from || q.to ? { business_date: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.transactions.findMany({ where, select: { id: true, txn_no: true, txn_type: true, channel: true, status: true, amount: true, account_id: true, counter_account_id: true, narration: true, business_date: true, posted_at: true, receipt_no: true }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.transactions.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

const stmtQuery = z.object({ from: dateString.optional(), to: dateString.optional() });
meRouter.get('/accounts/:accountId/statement', validate(accountIdParam, 'params'), validate(stmtQuery, 'query'), ah(async (req, res) => {
  const a = await myAccount(req, Number(req.params.accountId));
  ok(res, await accountStatement(a.id, (req.query as any).from, (req.query as any).to));
}));

meRouter.get(
  '/accounts/:accountId/statement.pdf',
  validate(accountIdParam, 'params'),
  validate(stmtQuery.extend({ lang: z.enum(['en', 'mr']).optional() }), 'query'),
  ah(async (req, res) => {
    const a = await myAccount(req, Number(req.params.accountId));
    const q = req.query as any;
    const user = await prisma.users.findUniqueOrThrow({ where: { id: req.auth!.userId }, select: { preferred_language: true } });
    const pdf = await statementPdf(a.id, q.from, q.to, q.lang ?? (user.preferred_language as 'en' | 'mr') ?? 'en');
    await auditReq(req, 'STATEMENT_DOWNLOADED', 'ACCOUNT', a.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="statement-${a.account_no.slice(-4)}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  }),
);

meRouter.get('/transactions/:id/receipt', validate(idParam, 'params'), ah(async (req, res) => {
  const t = await prisma.transactions.findFirst({
    where: { id: Number(req.params.id), status: { in: ['POSTED', 'REVERSED'] }, OR: [{ account: { customer_id: cid(req) } }, { counter_account: { customer_id: cid(req) } }] },
    include: { account: { select: { account_no: true, customer: { select: { full_name: true } } } }, counter_account: { select: { account_no: true } } },
  });
  if (!t) throw notFound('TRANSACTION_NOT_FOUND');
  ok(res, t);
}));

// ------------------------------------------------------------------ product details
meRouter.get('/fd/:accountId', validate(accountIdParam, 'params'), ah(async (req, res) => {
  const a = await myAccount(req, Number(req.params.accountId));
  const fd = await prisma.fd_accounts.findUnique({ where: { account_id: a.id }, include: { account: true, scheme: true, payout_account: { select: { account_no: true } } } });
  if (!fd) throw notFound('FD_NOT_FOUND');
  let quote = null;
  try { quote = fdClosureQuote(fd as any); } catch { /* not closable */ }
  ok(res, { ...fd, prematureClosureEstimate: quote });
}));

meRouter.get('/rd/:accountId', validate(accountIdParam, 'params'), ah(async (req, res) => {
  const a = await myAccount(req, Number(req.params.accountId));
  const rd = await loadRd(prisma, a.id);
  ok(res, { ...rd, ...rdDues(rd), ...balanceView(a) });
}));

meRouter.post(
  '/rd/:accountId/pay',
  validate(accountIdParam, 'params'),
  validate(z.object({ count: z.coerce.number().int().min(1).max(24), savingsAccountId: z.coerce.number().int().positive(), idempotencyKey })),
  ah(async (req, res) => {
    const a = await myAccount(req, Number(req.params.accountId));
    await mySavings(req, req.body.savingsAccountId);
    const r = await payInstallments(a.id, req.auth!.userId, { count: req.body.count, mode: 'SAVINGS_TRANSFER', savingsAccountId: req.body.savingsAccountId, idempotencyKey: req.body.idempotencyKey });
    await auditReq(req, 'RD_INSTALLMENT_PAID_ONLINE', 'ACCOUNT', a.id, { count: req.body.count });
    ok(res, r, 201);
  }),
);

meRouter.get('/daily-deposit/:accountId', validate(accountIdParam, 'params'), ah(async (req, res) => {
  const a = await myAccount(req, Number(req.params.accountId));
  const dd = await loadDd(prisma, a.id);
  const [collections, missed] = await Promise.all([
    prisma.deposit_collection_entries.findMany({ where: { dd_account_id: dd.id }, orderBy: { collection_date: 'desc' }, take: 90, select: { collection_date: true, amount: true, created_at: true } }),
    missedCollections(dd),
  ]);
  ok(res, { ...dd, agent: dd.agent ? { full_name: dd.agent.full_name } : null, collections, missedDates: missed, ...balanceView(a) });
}));

meRouter.get('/chits', ah(async (req, res) => {
  ok(res, await prisma.chit_members.findMany({
    where: { customer_id: cid(req) },
    include: {
      group: { include: { scheme: true, auctions: { orderBy: { month_no: 'asc' }, select: { month_no: true, auction_date: true, winning_discount: true, foreman_commission: true, dividend_per_member: true, prize_amount: true, status: true } } } },
      installments: { orderBy: { month_no: 'asc' } },
      account: { select: { account_no: true } },
    },
  }));
}));

// ------------------------------------------------------------------ loans
meRouter.get('/loans', ah(async (req, res) => {
  const loans = await prisma.loans.findMany({ where: { account: { customer_id: cid(req) } }, include: { account: { include: { balance: true } }, scheme: { select: { name_en: true, name_mr: true, code: true } } }, orderBy: { id: 'desc' } });
  ok(res, loans.map((l) => ({ ...l, outstanding: D(l.account.balance?.ledger_balance ?? 0).toFixed(2) })));
}));

async function myLoan(req: Request, loanId: number) {
  const loan = await loadLoan(prisma, loanId).catch(() => null);
  if (!loan || loan.account.customer_id !== cid(req)) throw notFound('LOAN_NOT_FOUND');
  return loan;
}

meRouter.get('/loans/:id', validate(idParam, 'params'), ah(async (req, res) => {
  const loan = await myLoan(req, Number(req.params.id));
  ok(res, { ...loan, position: loanPosition(loan), foreclosureQuote: loan.status === 'ACTIVE' ? foreclosureQuote(loan) : null });
}));

meRouter.post(
  '/loans/:id/repay',
  validate(idParam, 'params'),
  validate(z.object({ amount: moneyString, savingsAccountId: z.coerce.number().int().positive(), idempotencyKey })),
  ah(async (req, res) => {
    const loan = await myLoan(req, Number(req.params.id));
    await mySavings(req, req.body.savingsAccountId);
    const r = await repay(loan.id, req.auth!.userId, { amount: D(req.body.amount), mode: 'SAVINGS_TRANSFER', savingsAccountId: req.body.savingsAccountId, idempotencyKey: req.body.idempotencyKey });
    await auditReq(req, 'LOAN_REPAID_ONLINE', 'LOAN', loan.id, { amount: req.body.amount });
    ok(res, r, 201);
  }),
);

meRouter.post(
  '/loans/emi-calculator',
  validate(z.object({ amount: moneyString, ratePercent: z.string().regex(/^\d{1,2}(\.\d{1,4})?$/), tenureMonths: z.coerce.number().int().min(1).max(360), method: z.enum(['REDUCING_BALANCE', 'FLAT']).default('REDUCING_BALANCE') })),
  ah(async (req, res) => {
    const b = req.body;
    const emi = emiAmount(D(b.amount), D(b.ratePercent), b.tenureMonths, b.method);
    const schedule = loanSchedule(D(b.amount), D(b.ratePercent), b.tenureMonths, b.method, new Date());
    ok(res, { emi: emi.toFixed(2), schedule });
  }),
);

// ------------------------------------------------------------------ online applications (channel ONLINE, maker = customer)
meRouter.get('/products', ah(async (_req, res) => {
  const today = new Date();
  const active = { is_active: true, effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] };
  const [fd, rd, loans, groups] = await Promise.all([
    prisma.fd_schemes.findMany({ where: active }),
    prisma.rd_schemes.findMany({ where: active }),
    prisma.loan_schemes.findMany({ where: active }),
    prisma.chit_groups.findMany({ where: { status: 'FORMING' }, include: { scheme: true, _count: { select: { members: true } } } }),
  ]);
  ok(res, { fd, rd, loans, chitGroups: groups });
}));

const onlineApplication = applicationBody.omit({ customerId: true, nominee: true }).extend({
  accountTypeCode: z.enum(['RD', 'FD']),
  fundingSource: z.enum(['NONE', 'SAVINGS_TRANSFER']).default('NONE'),
});

meRouter.get('/applications', ah(async (req, res) => {
  const [accounts, loans] = await Promise.all([
    prisma.account_applications.findMany({ where: { customer_id: cid(req) }, include: { account_type: true }, orderBy: { id: 'desc' } }),
    prisma.loan_applications.findMany({ where: { customer_id: cid(req) }, include: { scheme: { select: { name_en: true, name_mr: true } } }, orderBy: { id: 'desc' } }),
  ]);
  // Internal staff remarks are not part of the customer's view.
  ok(res, { accounts, loans: loans.map(({ verification_notes: _n, created_by: _c, ...l }) => l) });
}));

meRouter.post('/applications', validate(onlineApplication), ah(async (req, res) => {
  if (req.body.fundingSource === 'SAVINGS_TRANSFER') {
    if (!req.body.fundingAccountId) throw badRequest('FUNDING_ACCOUNT_REQUIRED');
    await mySavings(req, req.body.fundingAccountId);
  }
  const app = await createApplication({ ...req.body, customerId: cid(req) }, req.auth!.userId, 'ONLINE');
  const submitted = await submitApplication(app.id, req.auth!.userId);
  await auditReq(req, 'ONLINE_APPLICATION_SUBMITTED', 'ACCOUNT_APPLICATION', app.id);
  ok(res, submitted, 201);
}));

meRouter.get('/applications/:id', validate(idParam, 'params'), ah(async (req, res) => {
  const owned = await prisma.account_applications.findFirst({ where: { id: Number(req.params.id), customer_id: cid(req) }, select: { id: true } });
  if (!owned) throw notFound('APPLICATION_NOT_FOUND');
  const d: any = await applicationDetail(owned.id);
  // Customers see their application, its status and status history, but not staff identities,
  // the internal approval trail, or internal remarks (only reasons for return/rejection are shown).
  const { creator: _creator, approvals: _approvals, customer: _customer, history, ...app } = d;
  ok(res, {
    ...app,
    history: (history as any[]).map((h) => ({
      from_status: h.from_status,
      to_status: h.to_status,
      created_at: h.created_at,
      comments: h.to_status === 'RETURNED_FOR_CORRECTION' || h.to_status === 'REJECTED' ? h.comments : null,
    })),
  });
}));

meRouter.post('/applications/:id/cancel', validate(idParam, 'params'), ah(async (req, res) => {
  const owned = await prisma.account_applications.findFirst({ where: { id: Number(req.params.id), customer_id: cid(req) }, select: { id: true } });
  if (!owned) throw notFound('APPLICATION_NOT_FOUND');
  ok(res, await cancelApplication(owned.id, req.auth!.userId));
}));

const onlineLoan = loanApplicationBody.omit({ customerId: true, guarantors: true });
meRouter.post('/loan-applications', validate(onlineLoan), ah(async (req, res) => {
  if (req.body.disbursementAccountId) await mySavings(req, req.body.disbursementAccountId);
  // Guarantors are captured by branch staff during verification.
  const app = await createLoanApplication({ ...req.body, customerId: cid(req), guarantors: [] }, req.auth!.userId, 'ONLINE');
  const submitted = await submitLoanApplication(app.id, req.auth!.userId);
  await auditReq(req, 'ONLINE_LOAN_APPLICATION_SUBMITTED', 'LOAN_APPLICATION', app.id);
  ok(res, submitted, 201);
}));

meRouter.get('/loan-applications/:id', validate(idParam, 'params'), ah(async (req, res) => {
  const app = await prisma.loan_applications.findFirst({
    where: { id: Number(req.params.id), customer_id: cid(req) },
    include: { scheme: true, guarantors: { select: { full_name: true, relationship: true, status: true } }, loan: { select: { id: true, account_id: true } } },
  });
  if (!app) throw notFound('APPLICATION_NOT_FOUND');
  // verification_notes are internal staff remarks; created_by is a staff user id.
  const { verification_notes: _notes, created_by: _by, ...safe } = app;
  ok(res, safe);
}));

// ------------------------------------------------------------------ online payments
meRouter.get('/payments', validate(paginationQuery, 'query'), ah(async (req, res) => {
  const q = req.query as any;
  const where = { customer_id: cid(req) };
  const [items, total] = await Promise.all([
    prisma.payment_requests.findMany({ where, include: { account: { select: { account_no: true } }, transaction: { select: { txn_no: true, receipt_no: true } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
    prisma.payment_requests.count({ where }),
  ]);
  paged(res, items.map((p) => ({ ...p, beneficiary_account: p.beneficiary_account ? maskAccount(p.beneficiary_account) : null })), total, q);
}));

meRouter.get('/payments/:id', validate(idParam, 'params'), ah(async (req, res) => {
  const p = await prisma.payment_requests.findFirst({ where: { id: Number(req.params.id), customer_id: cid(req) }, include: { account: { select: { account_no: true } }, transaction: { select: { txn_no: true, receipt_no: true } } } });
  if (!p) throw notFound('PAYMENT_NOT_FOUND');
  ok(res, { ...p, beneficiary_account: p.beneficiary_account ? maskAccount(p.beneficiary_account) : null });
}));

meRouter.post('/payments/deposit', validate(z.object({ accountId: z.coerce.number().int().positive(), amount: moneyString, idempotencyKey })), ah(async (req, res) => {
  await myAccount(req, req.body.accountId);
  const r = await createDepositRequest(cid(req), { accountId: req.body.accountId, amount: D(req.body.amount), idempotencyKey: req.body.idempotencyKey });
  await auditReq(req, 'ONLINE_DEPOSIT_INITIATED', 'PAYMENT_REQUEST', (r as any).request?.id ?? (r as any).id);
  ok(res, r, 201);
}));

meRouter.post(
  '/payments/withdraw',
  validate(z.object({
    accountId: z.coerce.number().int().positive(),
    amount: moneyString,
    idempotencyKey,
    beneficiaryName: z.string().trim().min(2).max(120),
    beneficiaryAccount: z.string().regex(/^\d{6,20}$/),
    beneficiaryIfsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/),
  })),
  ah(async (req, res) => {
    await mySavings(req, req.body.accountId);
    const r = await createWithdrawalRequest(cid(req), req.auth!.userId, { ...req.body, amount: D(req.body.amount) });
    await auditReq(req, 'ONLINE_WITHDRAWAL_REQUESTED', 'PAYMENT_REQUEST', (r as any).id);
    ok(res, r, 201);
  }),
);

// ------------------------------------------------------------------ service requests
meRouter.get('/service-requests', ah(async (req, res) => ok(res, await prisma.service_requests.findMany({ where: { customer_id: cid(req) }, orderBy: { id: 'desc' } }))));

meRouter.post(
  '/service-requests',
  validate(z.object({ category: z.enum(['ADDRESS_CHANGE', 'CHEQUE_BOOK', 'STATEMENT', 'NOMINEE_UPDATE', 'MOBILE_UPDATE', 'COMPLAINT', 'OTHER']), subject: z.string().trim().min(3).max(160), description: z.string().trim().min(5).max(2000) })),
  ah(async (req, res) => {
    const open = await prisma.service_requests.count({ where: { customer_id: cid(req), status: { in: ['OPEN', 'IN_PROGRESS'] } } });
    if (open >= 10) throw unprocessable('TOO_MANY_OPEN_REQUESTS');
    const sr = await prisma.$transaction(async (tx) =>
      tx.service_requests.create({ data: { request_no: `SR${String(await nextValue(tx, 'SERVICE_REQUEST')).padStart(7, '0')}`, customer_id: cid(req), ...req.body } }),
    );
    await auditReq(req, 'SERVICE_REQUEST_CREATED', 'SERVICE_REQUEST', sr.id);
    ok(res, sr, 201);
  }),
);

meRouter.get('/service-requests/:id', validate(idParam, 'params'), ah(async (req, res) => {
  const sr = await prisma.service_requests.findFirst({ where: { id: Number(req.params.id), customer_id: cid(req) } });
  if (!sr) throw notFound();
  ok(res, sr);
}));
