import { describe, expect, it, beforeAll } from 'vitest';
import { api, as, fundedCustomer, makeStaff, PNG, prisma, randomPan, team, uniq, type Actor, type Team } from './helpers';

let t: Team;
let accountant: Actor;
beforeAll(async () => {
  t = await team();
  accountant = await makeStaff('ACCOUNTANT');
});

describe('branch-only account opening through Accountant -> Manager -> CEO', () => {
  it('blocks customer self-service signup, profile edits, KYC upload, and account opening', async () => {
    const cust = await fundedCustomer(t, '0');
    const C = { token: cust.token };

    expect((await api().post('/api/v1/auth/customer/signup/request-otp').send({ mobile: '9777700011' })).status).toBe(403);
    expect((await as(C).put('/api/v1/me/profile', { fullName: 'Hacked' })).status).toBe(403);
    expect((await as(C).post('/api/v1/me/kyc', { idType: 'PAN', idNumber: randomPan() })).status).toBe(403);
    expect((await as(C).post('/api/v1/me/applications', { accountTypeCode: 'SAVINGS' })).status).toBe(403);
    expect((await as(C).post('/api/v1/me/applications/1/submit')).status).toBe(403);
  });

  it('allows Accountant to register customer, upload KYC, open SAVINGS & CURRENT accounts, and read ledger', async () => {
    // Accountant can access ledger & financial reports
    expect((await as(accountant).get('/api/v1/ledger/trial-balance')).status).toBe(200);

    // Accountant registers customer & uploads KYC documents
    const cRes = await as(accountant).post('/api/v1/customers', {
      fullName: `Accountant Cust ${uniq('')}`,
      dateOfBirth: '1993-05-10',
      gender: 'MALE',
      mobile: `9${String(Math.floor(100000000 + Math.random() * 899999999))}`,
      address: { line1: '12 Main Road', city: 'Pune', pincode: '411001' },
      kyc: [{ idType: 'PAN', idNumber: randomPan() }],
    });
    expect(cRes.status, JSON.stringify(cRes.body)).toBe(201);
    const customer = cRes.body.data;
    for (const docType of ['PHOTO', 'ID_PROOF', 'ADDRESS_PROOF']) {
      const up = await api()
        .post(`/api/v1/customers/${customer.id}/documents`)
        .set('Authorization', `Bearer ${accountant.token}`)
        .field('docType', docType)
        .attach('file', PNG, `${docType.toLowerCase()}.png`);
      expect(up.status).toBe(201);
    }

    // Manager verifies KYC -> customer status flips to ACTIVE automatically
    const ver = await as(t.manager).post(`/api/v1/kyc/${customer.kyc_records[0].id}/verify`, { status: 'VERIFIED' });
    expect(ver.status).toBe(200);
    const afterKyc = await prisma.customers.findUniqueOrThrow({ where: { id: customer.id } });
    expect(afterKyc.kyc_status).toBe('VERIFIED');
    expect(afterKyc.status).toBe('ACTIVE');

    // Accountant opens CURRENT account application & submits -> Manager approves -> CEO approves
    const app = await as(accountant).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'CURRENT' });
    expect(app.status, JSON.stringify(app.body)).toBe(201);
    const sub = await as(accountant).post(`/api/v1/applications/${app.body.data.id}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const aprId = sub.body.data.approval_request_id as number;

    // Accountant cannot approve their own request
    expect((await as(accountant).post(`/api/v1/approvals/${aprId}/approve`, {})).status).toBe(403);

    // Manager approves Step 1, CEO approves Step 2
    expect((await as(t.manager).post(`/api/v1/approvals/${aprId}/approve`, { comments: 'Verified' })).status).toBe(200);
    expect((await as(t.ceo).post(`/api/v1/approvals/${aprId}/approve`, { comments: 'Approved' })).status).toBe(200);

    const appFinal = await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id } });
    expect(appFinal.status).toBe('ACCOUNT_CREATED');
    const acc = await prisma.accounts.findUniqueOrThrow({ where: { id: appFinal.account_id! }, include: { account_type: true } });
    expect(acc.account_type.code).toBe('CURRENT');
    expect(acc.status).toBe('ACTIVE');
  });
});
