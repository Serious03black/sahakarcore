import { describe, expect, it, beforeAll } from 'vitest';
import { as, balance, fundedCustomer, idem, ledgerIsBalanced, prisma, team, type Team } from './helpers';
import { D } from '../src/shared/money';
import { emiAmount, loanSchedule, penalInterest } from '../src/services/calculators';

let t: Team;
beforeAll(async () => {
  t = await team();
});

describe('loan calculators (pure)', () => {
  it('reducing-balance EMI: 1,00,000 @ 12% for 24 months = 4707.35', () => {
    expect(emiAmount(D(100000), D(12), 24, 'REDUCING_BALANCE').toFixed(2)).toBe('4707.35');
  });
  it('flat EMI: 1,00,000 @ 11% flat for 12 months = 9250.00', () => {
    expect(emiAmount(D(100000), D(11), 12, 'FLAT').toFixed(2)).toBe('9250.00');
  });
  it('schedules amortise principal to exactly zero (both methods)', () => {
    for (const m of ['REDUCING_BALANCE', 'FLAT'] as const) {
      const s = loanSchedule(D('123456.78'), D('13.5'), 37, m, new Date('2027-01-05T00:00:00Z'));
      expect(s.length).toBe(37);
      expect(s[36].closingPrincipal.toFixed(2)).toBe('0.00');
      expect(s.reduce((a, r) => a.plus(r.principal), D(0)).toFixed(2)).toBe('123456.78');
    }
  });
  it('penal interest is pro-rata per day and zero when not overdue', () => {
    expect(penalInterest(D(10000), D(2), 0).toFixed(2)).toBe('0.00');
    expect(penalInterest(D(36500), D(2), 10).toFixed(2)).toBe('20.00');
  });
});

describe('loan lifecycle', () => {
  async function sanctionedLoan(amount = '50000.00') {
    const { customer, savingsId, token } = await fundedCustomer(t, '5000.00');
    const scheme = await prisma.loan_schemes.findFirstOrThrow({ where: { code: 'GOLD' } }); // no guarantors required
    const app = await as(t.csa).post('/api/v1/loans/applications', { customerId: customer.id, schemeId: scheme.id, amount, tenureMonths: 12, purpose: 'Working capital test', disbursementAccountId: savingsId });
    expect(app.status, JSON.stringify(app.body)).toBe(201);
    const sub = await as(t.csa).post(`/api/v1/loans/applications/${app.body.data.id}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const la = await prisma.loan_applications.findUniqueOrThrow({ where: { id: app.body.data.id } });
    expect(la.status).toBe('UNDER_VERIFICATION');
    return { customer, savingsId, token, app: la, scheme };
  }

  it('Manager verification → CEO sanction → disbursement (net of fee) → repayment allocation → foreclosure', async () => {
    const { savingsId, app, scheme } = await sanctionedLoan();
    // manager trims the sanction during verification
    const terms = await as(t.manager).put(`/api/v1/loans/applications/${app.id}/sanction-terms`, { amount: '40000.00', tenureMonths: 12, notes: 'Collateral valued lower' });
    expect(terms.status).toBe(200);
    const above = await as(t.manager).put(`/api/v1/loans/applications/${app.id}/sanction-terms`, { amount: '90000.00', tenureMonths: 12, notes: 'More than requested' });
    expect(above.status).toBe(422);

    // cannot disburse before sanction
    expect((await as(t.manager).post(`/api/v1/loans/applications/${app.id}/disburse`, { mode: 'SAVINGS_TRANSFER', disbursementAccountId: savingsId, idempotencyKey: idem() })).status).toBe(409);

    await as(t.manager).post(`/api/v1/approvals/${app.approval_request_id}/approve`, {});
    expect((await prisma.loan_applications.findUniqueOrThrow({ where: { id: app.id } })).status).toBe('CEO_PENDING');
    await as(t.ceo).post(`/api/v1/approvals/${app.approval_request_id}/approve`, {});
    expect((await prisma.loan_applications.findUniqueOrThrow({ where: { id: app.id } })).status).toBe('SANCTIONED');

    const d = await as(t.manager).post(`/api/v1/loans/applications/${app.id}/disburse`, { mode: 'SAVINGS_TRANSFER', disbursementAccountId: savingsId, idempotencyKey: idem() });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const loan = await prisma.loans.findUniqueOrThrow({ where: { application_id: app.id }, include: { schedule: true } });
    const fee = D(40000).mul(scheme.processing_fee_rate).div(100).toDecimalPlaces(2);
    expect(loan.principal.toFixed(2)).toBe('40000.00');
    expect(loan.schedule.length).toBe(12);
    expect((await balance(loan.account_id)).ledger).toBe('40000.00');
    expect((await balance(savingsId)).ledger).toBe(D(5000).plus(40000).minus(fee).toFixed(2));

    // repay one EMI: interest first, then principal
    const emi = loan.emi_amount.toFixed(2);
    const r = await as(t.cashier).post(`/api/v1/loans/${loan.id}/repay`, { amount: emi, mode: 'SAVINGS_TRANSFER', savingsAccountId: savingsId, idempotencyKey: idem() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const first = await prisma.loan_repayment_schedules.findFirstOrThrow({ where: { loan_id: loan.id, installment_no: 1 } });
    expect(first.status).toBe('PAID');
    expect((await balance(loan.account_id)).ledger).toBe(D(40000).minus(first.principal_component).toFixed(2));

    // foreclosure requires the client to confirm the exact quoted total
    const detail = await as(t.manager).get(`/api/v1/loans/${loan.id}`);
    const quote = detail.body.data.foreclosureQuote;
    const wrong = await as(t.manager).post(`/api/v1/loans/${loan.id}/foreclose`, { mode: 'SAVINGS_TRANSFER', savingsAccountId: savingsId, idempotencyKey: idem(), confirmTotal: D(quote.total).minus(1).toFixed(2) });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('FORECLOSURE_QUOTE_CHANGED');
    const fc = await as(t.manager).post(`/api/v1/loans/${loan.id}/foreclose`, { mode: 'SAVINGS_TRANSFER', savingsAccountId: savingsId, idempotencyKey: idem(), confirmTotal: quote.total });
    expect(fc.status, JSON.stringify(fc.body)).toBe(200);
    expect((await balance(loan.account_id)).ledger).toBe('0.00');
    expect((await prisma.loans.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe('FORECLOSED');
    expect(await ledgerIsBalanced()).toBe(true);
  });

  it('schemes requiring guarantors block submission without them', async () => {
    const { customer } = await fundedCustomer(t, '0');
    const pl = await prisma.loan_schemes.findFirstOrThrow({ where: { code: 'PL-STD' } });
    const app = await as(t.csa).post('/api/v1/loans/applications', { customerId: customer.id, schemeId: pl.id, amount: '50000.00', tenureMonths: 12, purpose: 'Personal needs' });
    const sub = await as(t.csa).post(`/api/v1/loans/applications/${app.body.data.id}/submit`);
    expect(sub.status).toBe(422);
    expect(sub.body.error.code).toBe('GUARANTORS_REQUIRED');
  });

  it('a customer applying online cannot sanction or disburse anything', async () => {
    const { token, savingsId } = await sanctionedLoan('20000.00');
    expect((await as({ token }).get('/api/v1/approvals')).status).toBe(403);
    expect((await as({ token }).post('/api/v1/loans/applications/1/disburse', { mode: 'SAVINGS_TRANSFER', disbursementAccountId: savingsId, idempotencyKey: idem() })).status).toBe(403);
  });
});
