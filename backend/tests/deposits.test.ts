import { describe, expect, it, beforeAll } from 'vitest';
import { as, balance, fundedCustomer, idem, ledgerIsBalanced, openAccount, prisma, team, type Team } from './helpers';
import { D } from '../src/shared/money';
import { addMonths, todayStr } from '../src/shared/dates';
import { chitAuction, fdMaturity, fdPrematureClosure, rdMaturity, rdPenalty } from '../src/services/calculators';

let t: Team;
beforeAll(async () => {
  t = await team();
});

describe('deposit calculators (pure)', () => {
  it('FD maturity, quarterly compounding: 1,00,000 @ 7.5% for 12 months', () => {
    // independent: 100000 × (1 + 0.075/4)^4
    expect(fdMaturity(D(100000), D('7.5'), 12, 'QUARTERLY').maturityAmount.toFixed(2)).toBe('107713.59');
  });
  it('FD simple interest: 50,000 @ 6% for 6 months', () => {
    expect(fdMaturity(D(50000), D(6), 6, 'SIMPLE').maturityAmount.toFixed(2)).toBe('51500.00');
  });
  it('FD premature closure: no interest inside lock-in, reduced rate after', () => {
    expect(fdPrematureClosure(D(10000), D('7.5'), D(1), 2, 3, 'SIMPLE').interest.toFixed(2)).toBe('0.00');
    // 6.5% simple for 12 months on 10,000
    expect(fdPrematureClosure(D(10000), D('7.5'), D(1), 12, 3, 'SIMPLE').payout.toFixed(2)).toBe('10650.00');
  });
  it('RD maturity follows the per-installment compounding method', () => {
    const r = rdMaturity(D(1000), D(7), 12, 'QUARTERLY');
    expect(r.totalDeposited.toFixed(2)).toBe('12000.00');
    expect(r.maturityAmount.toFixed(2)).toBe('12462.13');
  });
  it('RD late penalty applies only after the grace period, per started month', () => {
    const due = new Date('2026-01-10T00:00:00Z');
    expect(rdPenalty(D(1000), due, new Date('2026-01-14T00:00:00Z'), D('1.5'), 5).toFixed(2)).toBe('0.00');
    expect(rdPenalty(D(1000), due, new Date('2026-01-20T00:00:00Z'), D('1.5'), 5).toFixed(2)).toBe('15.00');
    expect(rdPenalty(D(1000), due, new Date('2026-03-01T00:00:00Z'), D('1.5'), 5).toFixed(2)).toBe('30.00');
  });
  it('chit auction splits discount into commission and equal dividends; totals reconcile', () => {
    const a = chitAuction(D(100000), D(20000), D(5), D(30), 20);
    expect(a.prize.toFixed(2)).toBe('80000.00');
    expect(a.commission.toFixed(2)).toBe('5000.00');
    expect(a.dividendPerMember.toFixed(2)).toBe('750.00');
    expect(a.prize.plus(a.commission).plus(a.dividendTotal).toFixed(2)).toBe('100000.00');
    expect(() => chitAuction(D(100000), D(40000), D(5), D(30), 20)).toThrow('DISCOUNT_ABOVE_MAXIMUM');
    const odd = chitAuction(D(100000), D(10001), D(5), D(30), 7);
    expect(odd.prize.plus(odd.commission).plus(odd.dividendTotal).toFixed(2)).toBe('100000.00');
  });
});

describe('Fixed deposit lifecycle', () => {
  it('opens funded from savings, then premature closure pays the reduced-rate quote back to savings', async () => {
    const { customer, savingsId } = await fundedCustomer(t, '110000.00');
    const scheme = await prisma.fd_schemes.findFirstOrThrow({ where: { code: 'FD-STD' } });
    const fdId = await openAccount(t, { customerId: customer.id, accountTypeCode: 'FD', schemeId: scheme.id, amount: '100000.00', tenureMonths: 12, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savingsId, params: { payoutAccountId: savingsId } });
    expect((await balance(fdId)).ledger).toBe('100000.00');
    expect((await balance(savingsId)).ledger).toBe('10000.00');
    const fd = await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: fdId } });
    expect(fd.status).toBe('ACTIVE');
    expect(fd.maturity_amount?.toFixed(2)).toBe(fdMaturity(D(100000), fd.interest_rate, 12, fd.compounding).maturityAmount.toFixed(2));

    // closed today = inside the lock-in → principal only
    const close = await as(t.fdrd).post(`/api/v1/fd/${fdId}/close`, { mode: 'SAVINGS_TRANSFER', payoutAccountId: savingsId, idempotencyKey: idem() });
    expect(close.status, JSON.stringify(close.body)).toBeLessThan(300);
    expect((await balance(fdId)).ledger).toBe('0.00');
    expect((await balance(savingsId)).ledger).toBe('110000.00');
    expect((await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: fdId } })).status).toBe('PREMATURE_CLOSED');
    expect(await ledgerIsBalanced()).toBe(true);
  });

  it('senior citizens get the configured bonus rate', async () => {
    const { customer, savingsId } = await fundedCustomer(t, '110000.00', { dob: '1950-05-05' });
    const scheme = await prisma.fd_schemes.findFirstOrThrow({ where: { code: 'FD-STD' } });
    const fdId = await openAccount(t, { customerId: customer.id, accountTypeCode: 'FD', schemeId: scheme.id, amount: '100000.00', tenureMonths: 12, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savingsId, params: { payoutAccountId: savingsId } });
    const fd = await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: fdId } });
    expect(fd.interest_rate.toFixed(4)).toBe(D(scheme.interest_rate).plus(scheme.senior_citizen_bonus).toFixed(4));
  });

  it('rejects an amount or tenure outside the scheme (FD min 100000)', async () => {
    const { customer, savingsId } = await fundedCustomer(t, '105000.00');
    const scheme = await prisma.fd_schemes.findFirstOrThrow({ where: { code: 'FD-STD' } });
    const r = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'FD', schemeId: scheme.id, amount: '99999.00', tenureMonths: 12, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savingsId });
    expect(r.status).toBe(422);
    const r2 = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'FD', schemeId: scheme.id, amount: '100000.00', tenureMonths: 600, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savingsId });
    expect(r2.status).toBe(422);
  });

  it('processes FD maturity and credits principal + full interest to payout savings account', async () => {
    const { customer, savingsId } = await fundedCustomer(t, '110000.00');
    const scheme = await prisma.fd_schemes.findFirstOrThrow({ where: { code: 'FD-REGULAR' } });
    const fdId = await openAccount(t, { customerId: customer.id, accountTypeCode: 'FD', schemeId: scheme.id, amount: '100000.00', tenureMonths: 12, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savingsId, params: { payoutAccountId: savingsId } });
    const fd = await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: fdId } });
    const expectedMaturity = fdMaturity(D('100000.00'), fd.interest_rate, 12, fd.compounding).maturityAmount;

    // Backdate start & maturity_date to today so processFdMaturities picks it up
    const today = new Date(`${todayStr()}T00:00:00.000Z`);
    await prisma.fd_accounts.update({ where: { id: fd.id }, data: { start_date: addMonths(today, -12), maturity_date: today } });

    const proc = await as(t.fdrd).post('/api/v1/fd/process-maturities');
    expect(proc.status, JSON.stringify(proc.body)).toBe(200);
    expect(proc.body.data.some((r: any) => r.accountId === fdId && r.outcome === 'PAID_TO_SAVINGS')).toBe(true);

    expect((await balance(fdId)).ledger).toBe('0.00');
    expect((await balance(savingsId)).ledger).toBe(D('10000.00').plus(expectedMaturity).toFixed(2));
    const afterFd = await prisma.fd_accounts.findUniqueOrThrow({ where: { id: fd.id } });
    expect(afterFd.status).toBe('CLOSED');
    expect(afterFd.closure_amount?.toFixed(2)).toBe(expectedMaturity.toFixed(2));
    expect(await ledgerIsBalanced()).toBe(true);
  });
});

describe('Recurring deposit', () => {
  it('generates the installment schedule and accepts payment from savings', async () => {
    const { customer, savingsId } = await fundedCustomer(t, '30000.00');
    const scheme = await prisma.rd_schemes.findFirstOrThrow({ where: { code: 'RD-STD' } });
    const rdId = await openAccount(t, { customerId: customer.id, accountTypeCode: 'RD', schemeId: scheme.id, amount: '10000.00', tenureMonths: 12 });
    const rd = await prisma.rd_accounts.findUniqueOrThrow({ where: { account_id: rdId }, include: { installments: true } });
    expect(rd.installments.length).toBe(12);
    const pay = await as(t.fdrd).post(`/api/v1/rd/${rdId}/pay`, { count: 2, mode: 'SAVINGS_TRANSFER', savingsAccountId: savingsId, idempotencyKey: idem() });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect((await balance(rdId)).ledger).toBe('20000.00');
    expect((await balance(savingsId)).ledger).toBe('10000.00');
    expect(await prisma.rd_installments.count({ where: { rd_account_id: rd.id, status: 'PAID' } })).toBe(2);
  });

  it('rejects an installment below minimum or not a multiple of the scheme step (RD min 10000)', async () => {
    const { customer } = await fundedCustomer(t, '0');
    const scheme = await prisma.rd_schemes.findFirstOrThrow({ where: { code: 'RD-STD' } });
    const rLow = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'RD', schemeId: scheme.id, amount: '9999.00', tenureMonths: 12 });
    expect(rLow.status).toBe(422);
    const r = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'RD', schemeId: scheme.id, amount: '10005.00', tenureMonths: 12 });
    expect(r.status).toBe(422);
  });
});

describe('Daily deposit (agent collection)', () => {
  it('agent collects into in-transit; cashier remittance clears it', async () => {
    const { customer } = await fundedCustomer(t, '0');
    const scheme = await prisma.daily_deposit_schemes.findFirstOrThrow({ where: { code: 'DD-STD' } });
    const ddId = await openAccount(t, { customerId: customer.id, accountTypeCode: 'DAILY_DEPOSIT', schemeId: scheme.id, amount: '100.00', params: { agentEmployeeId: t.fdrd.employeeId } });
    const before = D((await as(t.cashier).get(`/api/v1/daily-deposit/agents/${t.fdrd.employeeId}/outstanding`)).body.data.outstanding);
    const c = await as(t.fdrd).post(`/api/v1/daily-deposit/${ddId}/collect`, { amount: '100.00', idempotencyKey: idem() });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect((await balance(ddId)).ledger).toBe('100.00');
    const out = await as(t.cashier).get(`/api/v1/daily-deposit/agents/${t.fdrd.employeeId}/outstanding`);
    expect(D(out.body.data.outstanding).minus(before).toFixed(2)).toBe('100.00');
    const over = await as(t.cashier).post('/api/v1/daily-deposit/remit', { agentEmployeeId: t.fdrd.employeeId, amount: D(out.body.data.outstanding).plus(1).toFixed(2), idempotencyKey: idem() });
    expect(over.status).toBe(422);
    const rem = await as(t.cashier).post('/api/v1/daily-deposit/remit', { agentEmployeeId: t.fdrd.employeeId, amount: out.body.data.outstanding, idempotencyKey: idem() });
    expect(rem.status, JSON.stringify(rem.body)).toBe(201);
    expect((await as(t.cashier).get(`/api/v1/daily-deposit/agents/${t.fdrd.employeeId}/outstanding`)).body.data.outstanding).toBe('0.00');
  });

  it('only the assigned agent role can collect', async () => {
    const r = await as(t.cashier).post('/api/v1/daily-deposit/1/collect', { amount: '100.00', idempotencyKey: idem() });
    expect(r.status).toBe(403);
  });
});
