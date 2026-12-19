import { describe, expect, it, beforeAll } from 'vitest';
import { as, balance, fundedCustomer, idem, ledgerIsBalanced, openAccount, prisma, registerCustomer, team, uniq, type Team } from './helpers';
import { currentPeriod, maskName, previousPeriod } from '../src/modules/referrals/referrals.service';
import { todayStr } from '../src/shared/dates';

let t: Team;
beforeAll(async () => {
  t = await team();
});

/** A tiny 2-member chit group so the real enrolment → activation → payment flow can run in a test. */
async function chitGroup() {
  const scheme = await prisma.chit_schemes.create({
    data: {
      code: uniq('T').slice(0, 20), name_en: 'Test chit', name_mr: 'चाचणी भिशी', chit_value: '2000.00', member_count: 2, duration_months: 2,
      installment_amount: '1000.00', foreman_commission_rate: '5.0000', max_discount_rate: '30.0000', late_fee_per_installment: '0.00',
    },
  });
  const g = await as(t.fdrd).post('/api/v1/chit-fund/groups', { schemeId: scheme.id, groupCode: `G-${uniq('').toUpperCase()}`.slice(0, 20), startDate: todayStr(), auctionDay: 28 });
  if (g.status !== 201) throw new Error(`group ${g.status} ${JSON.stringify(g.body)}`);
  return g.body.data.id as number;
}

describe('referral commission', () => {
  it('credits the referrer monthly, only the referrer can see it, and re-runs never pay twice', async () => {
    const referrer = await fundedCustomer(t, '1000.00');
    const R = { token: referrer.token };
    const code = (await as(R).get('/api/v1/me/referrals')).body.data.referralCode as string;
    expect(code).toMatch(/^[A-Z2-9]{8}$/);

    const referred = await fundedCustomer(t, '5000.00');
    const N = { token: referred.token };
    const ownCode = (await prisma.customers.findUniqueOrThrow({ where: { id: referred.customer.id } })).referral_code!;

    // validation: self-referral, unknown code, then a successful link, then no second referrer
    expect((await as(t.csa).post(`/api/v1/customers/${referred.customer.id}/referrer`, { referralCode: ownCode })).body.error.code).toBe('REFERRAL_SELF');
    expect((await as(t.csa).post(`/api/v1/customers/${referred.customer.id}/referrer`, { referralCode: 'ZZZZZZZZ' })).body.error.code).toBe('REFERRAL_CODE_INVALID');
    expect((await as(t.csa).post(`/api/v1/customers/${referred.customer.id}/referrer`, { referralCode: code })).status).toBe(200);
    expect((await as(t.csa).post(`/api/v1/customers/${referred.customer.id}/referrer`, { referralCode: code })).status).toBe(409);
    // the referrer cannot now be referred back by the customer they referred
    expect((await as(t.csa).post(`/api/v1/customers/${referrer.customer.id}/referrer`, { referralCode: ownCode })).body.error.code).toBe('REFERRAL_CIRCULAR');
    // a sales executive (no referrals.manage) cannot link referrers
    expect((await as(t.sales).post(`/api/v1/customers/${referrer.customer.id}/referrer`, { referralCode: ownCode })).status).toBe(403);

    // the referred customer joins a chit group and pays the first installment from savings
    const groupId = await chitGroup();
    const other = await registerCustomer(t);
    await openAccount(t, { customerId: referred.customer.id, accountTypeCode: 'CHIT_FUND', params: { groupId } });
    await openAccount(t, { customerId: other.id, accountTypeCode: 'CHIT_FUND', params: { groupId } });
    expect((await as(t.fdrd).post(`/api/v1/chit-fund/groups/${groupId}/activate`)).status).toBe(200);
    const inst = await prisma.chit_installments.findFirstOrThrow({ where: { month_no: 1, member: { customer_id: referred.customer.id, group_id: groupId } } });
    const pay = await as(t.fdrd).post(`/api/v1/chit-fund/installments/${inst.id}/pay`, { mode: 'SAVINGS_TRANSFER', savingsAccountId: referred.savingsId, idempotencyKey: idem() });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);

    // Simulate the month closing: the payment (and the referral link before it) belong to last month.
    const prev = previousPeriod();
    await prisma.chit_installments.update({ where: { id: inst.id }, data: { paid_on: new Date(`${prev}-15T00:00:00.000Z`) } });
    await prisma.customers.update({ where: { id: referred.customer.id }, data: { referred_at: new Date(`${previousPeriod(prev)}-20T10:00:00.000Z`) } });

    // the current month cannot be calculated yet
    expect((await as(t.manager).post('/api/v1/referrals/run', { period: currentPeriod() })).body.error.code).toBe('PERIOD_NOT_CLOSED');
    // a customer token is refused on the staff endpoint
    expect((await as(R).post('/api/v1/referrals/run', { period: prev })).status).toBe(403);

    const run = await as(t.manager).post('/api/v1/referrals/run', { period: prev });
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(run.body.data.created).toBe(1);
    const rc = await prisma.referral_commissions.findFirstOrThrow({ where: { referred_customer_id: referred.customer.id, period: prev } });
    expect(rc.base_amount.toFixed(2)).toBe('1000.00');
    expect(rc.rate_percent.toFixed(4)).toBe('1.0000');
    expect(rc.amount.toFixed(2)).toBe('10.00');
    expect(rc.status).toBe('CREDITED');
    expect(rc.referrer_customer_id).toBe(referrer.customer.id);
    expect((await balance(referrer.savingsId)).ledger).toBe('1010.00');
    const txn = await prisma.transactions.findUniqueOrThrow({ where: { id: rc.transaction_id! } });
    expect(txn.txn_type).toBe('REFERRAL_COMMISSION');
    expect(txn.amount.toFixed(2)).toBe('10.00');

    // idempotent: running the same month again pays nothing more
    const again = await as(t.manager).post('/api/v1/referrals/run', { period: prev });
    expect(again.body.data.created).toBe(0);
    expect(again.body.data.credited).toBe(0);
    expect((await balance(referrer.savingsId)).ledger).toBe('1010.00');
    expect(await ledgerIsBalanced()).toBe(true);

    // referrer sees the commission, with the referred customer's name masked
    const mine = (await as(R).get('/api/v1/me/referrals')).body.data;
    expect(mine.totals.earned).toBe('10.00');
    expect(mine.totals.credited).toBe('10.00');
    expect(mine.totals.referredCustomers).toBe(1);
    expect(mine.commissions).toHaveLength(1);
    expect(mine.commissions[0].referredName).toBe(maskName(referred.customer.full_name));
    expect(mine.commissions[0].referredName).not.toBe(referred.customer.full_name);
    const rDash = (await as(R).get('/api/v1/me/dashboard')).body.data;
    expect(rDash.referralEarnings.total).toBe('10.00');

    // the referred customer sees nothing about the referrer or the commission
    const theirs = (await as(N).get('/api/v1/me/referrals')).body.data;
    expect(theirs.totals.earned).toBe('0.00');
    expect(theirs.commissions).toEqual([]);
    expect(theirs.referrals).toEqual([]);
    const nDash = (await as(N).get('/api/v1/me/dashboard')).body.data;
    expect(nDash.referralEarnings.total).toBe('0.00');
    const profile = (await as(N).get('/api/v1/me/profile')).body.data;
    expect(profile).not.toHaveProperty('referred_by_customer_id');
    expect(profile).not.toHaveProperty('referred_at');
    for (const body of [theirs, nDash, profile]) {
      const s = JSON.stringify(body);
      expect(s).not.toContain(referrer.customer.customer_no);
      expect(s).not.toContain(referrer.customer.full_name);
      expect(s).not.toContain(code);
    }

    // staff with referrals.read see the link; staff without it do not
    expect((await as(t.csa).get(`/api/v1/customers/${referred.customer.id}`)).body.data.referral.referredBy.id).toBe(referrer.customer.id);
    const salesView = (await as(t.sales).get(`/api/v1/customers/${referred.customer.id}`)).body.data;
    expect(salesView.referral).toBeNull();
    expect(salesView).not.toHaveProperty('referred_by_customer_id');
    const list = await as(t.manager).get(`/api/v1/referrals/commissions?referrerId=${referrer.customer.id}`);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.meta.totalAmount).toBe('10.00');
    expect((await as(t.sales).get('/api/v1/referrals/commissions')).status).toBe(403);
  });

  it('a referrer cannot be linked after the customer has paid a chit installment', async () => {
    const referrer = await fundedCustomer(t, '0');
    const code = (await prisma.customers.findUniqueOrThrow({ where: { id: referrer.customer.id } })).referral_code!;
    const payer = await fundedCustomer(t, '5000.00');
    const groupId = await chitGroup();
    const other = await registerCustomer(t);
    await openAccount(t, { customerId: payer.customer.id, accountTypeCode: 'CHIT_FUND', params: { groupId } });
    await openAccount(t, { customerId: other.id, accountTypeCode: 'CHIT_FUND', params: { groupId } });
    await as(t.fdrd).post(`/api/v1/chit-fund/groups/${groupId}/activate`);
    const inst = await prisma.chit_installments.findFirstOrThrow({ where: { month_no: 1, member: { customer_id: payer.customer.id, group_id: groupId } } });
    expect((await as(t.fdrd).post(`/api/v1/chit-fund/installments/${inst.id}/pay`, { mode: 'SAVINGS_TRANSFER', savingsAccountId: payer.savingsId, idempotencyKey: idem() })).status).toBe(201);
    const r = await as(t.csa).post(`/api/v1/customers/${payer.customer.id}/referrer`, { referralCode: code });
    expect(r.body.error.code).toBe('REFERRAL_TOO_LATE');
  });
});
