import { describe, expect, it, beforeAll } from 'vitest';
import { api, as, balance, captureSmsOtp, deposit, fundedCustomer, idem, ledgerIsBalanced, loginCustomer, openAccount, PASSWORD, prisma, registerCustomer, team, uniq, type Team } from './helpers';
import { currentPeriod, maskName, previousPeriod } from '../src/modules/referrals/referrals.service';
import { addMonths, todayStr } from '../src/shared/dates';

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

describe('FD referral commission', () => {
  it('pays 0.5% yearly when referrer has an active FD and 0.3% yearly when referrer has no FD, hiding referrer from referred customer', async () => {
    // 1. Existing FD holder referrer (should earn 0.50% p.a. = Rs 500.00/yr on Rs 1,00,000 FD)
    const fdReferrer = await fundedCustomer(t, '50000.00');
    const fdScheme = await prisma.fd_schemes.findFirstOrThrow({ where: { code: 'FD-REGULAR' } });
    expect(fdScheme.interest_rate.toFixed(4)).toBe('6.5000');
    await openAccount(t, {
      customerId: fdReferrer.customer.id,
      accountTypeCode: 'FD',
      schemeId: fdScheme.id,
      amount: '25000.00',
      tenureMonths: 24,
      fundingSource: 'SAVINGS_TRANSFER',
      fundingAccountId: fdReferrer.savingsId,
      params: { payoutAccountId: fdReferrer.savingsId },
    });
    const refCodeA = (await as({ token: fdReferrer.token }).get('/api/v1/me/referrals')).body.data.referralCode as string;

    // Referred customer B opens a Rs 1,00,000 FD for 24 months (2 years)
    const custB = await fundedCustomer(t, '105000.00');
    expect((await as(t.csa).post(`/api/v1/customers/${custB.customer.id}/referrer`, { referralCode: refCodeA })).status).toBe(200);
    const fdBAccountId = await openAccount(t, {
      customerId: custB.customer.id,
      accountTypeCode: 'FD',
      schemeId: fdScheme.id,
      amount: '100000.00',
      tenureMonths: 24,
      fundingSource: 'SAVINGS_TRANSFER',
      fundingAccountId: custB.savingsId,
      params: { payoutAccountId: custB.savingsId },
    });
    const fdB = await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: fdBAccountId } });

    // Backdate FD start_date and referred_at to 13 months ago so Year 1 is completed, Year 2 is not yet due
    const start13mAgo = addMonths(new Date(`${todayStr()}T00:00:00.000Z`), -13);
    await prisma.fd_accounts.update({ where: { id: fdB.id }, data: { start_date: start13mAgo, maturity_date: addMonths(start13mAgo, 24) } });
    await prisma.customers.update({ where: { id: custB.customer.id }, data: { referred_at: start13mAgo } });

    const runY1 = await as(t.manager).post('/api/v1/referrals/run', { type: 'FD' });
    expect(runY1.status, JSON.stringify(runY1.body)).toBe(200);
    expect(runY1.body.data.fd.created).toBe(1);
    expect(runY1.body.data.fd.credited).toBe(1);

    const rcY1 = await prisma.referral_commissions.findFirstOrThrow({ where: { fd_account_id: fdB.id, fd_year: 1 } });
    expect(rcY1.source_type).toBe('FD');
    expect(rcY1.base_amount.toFixed(2)).toBe('100000.00');
    expect(rcY1.rate_percent.toFixed(4)).toBe('0.5000');
    expect(rcY1.amount.toFixed(2)).toBe('500.00');
    expect((await balance(fdReferrer.savingsId)).ledger).toBe('25500.00');

    // Re-running does not double pay Year 1; advancing asOfDate by 12 months pays Year 2
    const rerun = await as(t.manager).post('/api/v1/referrals/run', { type: 'FD' });
    expect(rerun.body.data.fd.created).toBe(0);

    const futureAsOf = addMonths(new Date(`${todayStr()}T00:00:00.000Z`), 12).toISOString().slice(0, 10);
    const runY2 = await as(t.manager).post('/api/v1/referrals/run', { type: 'FD', asOfDate: futureAsOf });
    expect(runY2.body.data.fd.created).toBe(1);
    const rcY2 = await prisma.referral_commissions.findFirstOrThrow({ where: { fd_account_id: fdB.id, fd_year: 2 } });
    expect(rcY2.amount.toFixed(2)).toBe('500.00');
    expect((await balance(fdReferrer.savingsId)).ledger).toBe('26000.00');

    // Referrer sees FD earnings; referred customer B sees NOTHING about referrer A
    const refSummaryA = (await as({ token: fdReferrer.token }).get('/api/v1/me/referrals')).body.data;
    expect(refSummaryA.hasActiveFd).toBe(true);
    expect(refSummaryA.totals.earned).toBe('1000.00');
    expect(refSummaryA.commissions[0].sourceType).toBe('FD');

    const refSummaryB = (await as({ token: custB.token }).get('/api/v1/me/referrals')).body.data;
    const profB = (await as({ token: custB.token }).get('/api/v1/me/profile')).body.data;
    expect(JSON.stringify(refSummaryB)).not.toContain(fdReferrer.customer.customer_no);
    expect(JSON.stringify(refSummaryB)).not.toContain(refCodeA);
    expect(profB).not.toHaveProperty('referred_by_customer_id');

    // 2. Referral-only customer (no FD) signs up via /signup, refers someone via signup referralCode -> earns 0.30% p.a.
    const { result: s1, otp: otp1 } = await captureSmsOtp(() => api().post('/api/v1/auth/customer/signup/request-otp').send({ mobile: '9666666661' }));
    const v1 = await api().post('/api/v1/auth/customer/signup/verify-otp').send({ otpToken: s1.body.data.otpToken, code: otp1 });
    const c1 = await api().post('/api/v1/auth/customer/signup/complete').send({
      signupToken: v1.body.data.signupToken,
      fullName: 'Referral Only User',
      dateOfBirth: '1992-03-15',
      gender: 'MALE',
      address: { line1: '5 Ref Street', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
      password: PASSWORD,
    });
    expect(c1.status).toBe(201);
    const onlyRefLogin = await loginCustomer(c1.body.data.customerNo, PASSWORD);
    const onlyRefTok = onlyRefLogin.body.data.accessToken as string;
    const onlyRefSummary0 = (await as({ token: onlyRefTok }).get('/api/v1/me/referrals')).body.data;
    expect(onlyRefSummary0.hasActiveFd).toBe(false);
    const onlyRefCode = onlyRefSummary0.referralCode as string;

    // Referred customer C signs up with onlyRefCode during /signup!
    const { result: s2, otp: otp2 } = await captureSmsOtp(() => api().post('/api/v1/auth/customer/signup/request-otp').send({ mobile: '9666666662' }));
    const v2 = await api().post('/api/v1/auth/customer/signup/verify-otp').send({ otpToken: s2.body.data.otpToken, code: otp2 });
    const c2 = await api().post('/api/v1/auth/customer/signup/complete').send({
      signupToken: v2.body.data.signupToken,
      fullName: 'Referred Via Signup',
      dateOfBirth: '1994-07-20',
      gender: 'FEMALE',
      referralCode: onlyRefCode,
      address: { line1: '8 New Lane', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
      password: PASSWORD,
    });
    expect(c2.status, JSON.stringify(c2.body)).toBe(201);
    const custC = await prisma.customers.findUniqueOrThrow({ where: { customer_no: c2.body.data.customerNo } });
    // Complete KYC for C and open a Rs 1,00,000 FD
    const kycC = await as(t.csa).post(`/api/v1/customers/${custC.id}/kyc`, { idType: 'PAN', idNumber: `REFPN${Math.floor(1000 + Math.random() * 8999)}K` });
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    await api().post(`/api/v1/customers/${custC.id}/documents`).set('Authorization', `Bearer ${t.csa.token}`).field('docType', 'PHOTO').attach('file', PNG, 'p.png');
    await api().post(`/api/v1/customers/${custC.id}/documents`).set('Authorization', `Bearer ${t.csa.token}`).field('docType', 'ID_PROOF').attach('file', PNG, 'i.png');
    await as(t.manager).post(`/api/v1/kyc/${kycC.body.data.id}/verify`, { status: 'VERIFIED' });

    const savC = await openAccount(t, { customerId: custC.id, accountTypeCode: 'SAVINGS' });
    await deposit(t, savC, '105000.00');
    const fdCId = await openAccount(t, {
      customerId: custC.id,
      accountTypeCode: 'FD',
      schemeId: fdScheme.id,
      amount: '100000.00',
      tenureMonths: 12,
      fundingSource: 'SAVINGS_TRANSFER',
      fundingAccountId: savC,
      params: { payoutAccountId: savC },
    });
    const fdC = await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: fdCId } });
    await prisma.fd_accounts.update({ where: { id: fdC.id }, data: { start_date: start13mAgo, maturity_date: addMonths(start13mAgo, 12) } });
    await prisma.customers.update({ where: { id: custC.id }, data: { referred_at: start13mAgo } });

    const runOnly = await as(t.manager).post('/api/v1/referrals/run', { type: 'FD' });
    expect(runOnly.body.data.fd.created).toBe(1);
    const rcOnly = await prisma.referral_commissions.findFirstOrThrow({ where: { fd_account_id: fdC.id, fd_year: 1 } });
    expect(rcOnly.rate_percent.toFixed(4)).toBe('0.3000');
    expect(rcOnly.amount.toFixed(2)).toBe('300.00');
    // Referral-only user has no savings account yet -> stays PENDING_ACCOUNT until they open one
    expect(rcOnly.status).toBe('PENDING_ACCOUNT');

    const onlySummary1 = (await as({ token: onlyRefTok }).get('/api/v1/me/referrals')).body.data;
    expect(onlySummary1.totals.earned).toBe('300.00');
    expect(onlySummary1.totals.pending).toBe('300.00');
    expect(await ledgerIsBalanced()).toBe(true);
  });
});
