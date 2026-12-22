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

  it('creates a linked DRAFT SAVINGS or CURRENT application when accountTypeCode is selected at registration', async () => {
    for (const code of ['SAVINGS', 'CURRENT'] as const) {
      const cRes = await as(accountant).post('/api/v1/customers', {
        fullName: `Reg ${code} ${uniq('')}`,
        dateOfBirth: '1994-03-15',
        gender: 'FEMALE',
        mobile: `9${String(Math.floor(100000000 + Math.random() * 899999999))}`,
        address: { line1: '45 Station Road', city: 'Pune', pincode: '411001' },
        kyc: [{ idType: 'PAN', idNumber: randomPan() }],
        accountTypeCode: code,
      });
      expect(cRes.status, JSON.stringify(cRes.body)).toBe(201);
      const draft = cRes.body.data.draftApplication;
      expect(draft).toBeTruthy();
      expect(draft.status).toBe('DRAFT');
      expect(draft.account_type.code).toBe(code);
      expect(draft.customer_id).toBe(cRes.body.data.id);

      const dbApp = await prisma.account_applications.findUniqueOrThrow({
        where: { id: draft.id },
        include: { account_type: true },
      });
      expect(dbApp.status).toBe('DRAFT');
      expect(dbApp.account_type.code).toBe(code);
    }
  });

  it('completes full Accountant -> Manager -> CEO flow with temp password revealed to Accountant and forced change on customer login', async () => {
    const cRes = await as(accountant).post('/api/v1/customers', {
      fullName: `FullFlow ${uniq('')}`,
      dateOfBirth: '1995-07-20',
      gender: 'MALE',
      mobile: `9${String(Math.floor(100000000 + Math.random() * 899999999))}`,
      address: { line1: '99 Bank Street', city: 'Pune', pincode: '411001' },
      kyc: [{ idType: 'PAN', idNumber: randomPan() }],
      accountTypeCode: 'SAVINGS',
    });
    expect(cRes.status, JSON.stringify(cRes.body)).toBe(201);
    const customer = cRes.body.data;
    const draftApp = customer.draftApplication;
    expect(draftApp.status).toBe('DRAFT');

    // Accountant uploads KYC docs
    for (const docType of ['PHOTO', 'ID_PROOF', 'ADDRESS_PROOF']) {
      const up = await api()
        .post(`/api/v1/customers/${customer.id}/documents`)
        .set('Authorization', `Bearer ${accountant.token}`)
        .field('docType', docType)
        .attach('file', PNG, `${docType.toLowerCase()}.png`);
      expect(up.status).toBe(201);
    }

    // Accountant submits draft application -> Manager approves (auto-verifies pending KYC) -> CEO approves
    const sub = await as(accountant).post(`/api/v1/applications/${draftApp.id}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const aprId = sub.body.data.approval_request_id as number;

    expect((await as(t.manager).post(`/api/v1/approvals/${aprId}/approve`, { comments: 'Manager OK' })).status).toBe(200);
    const afterMgr = await prisma.customers.findUniqueOrThrow({ where: { id: customer.id } });
    expect(afterMgr.kyc_status).toBe('VERIFIED');
    expect(afterMgr.status).toBe('ACTIVE');

    expect((await as(t.ceo).post(`/api/v1/approvals/${aprId}/approve`, { comments: 'CEO OK' })).status).toBe(200);

    // Application detail must NOT leak encrypted password
    const detail = await as(accountant).get(`/api/v1/applications/${draftApp.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.status).toBe('ACCOUNT_CREATED');
    expect(detail.body.data.hasPortalTempPassword).toBe(true);
    expect(detail.body.data.product_params?.portalTempPasswordEnc).toBeUndefined();

    // Accountant fetches account number & temp password
    const creds = await as(accountant).get(`/api/v1/applications/${draftApp.id}/portal-credentials`);
    expect(creds.status, JSON.stringify(creds.body)).toBe(200);
    expect(creds.body.data.accountNo).toMatch(/^\d+/);
    expect(creds.body.data.username).toBe(customer.customer_no);
    expect(creds.body.data.tempPassword).toMatch(/^Tmp-/);
    expect(creds.body.data.mustChangePassword).toBe(true);

    // Customer portal user is ACTIVE with must_change_password = true
    const dbUser = await prisma.users.findUniqueOrThrow({ where: { username: customer.customer_no } });
    expect(dbUser.status).toBe('ACTIVE');
    expect(dbUser.must_change_password).toBe(true);

    // Customer changes password -> temp password is wiped from the application
    const { changePassword } = await import('../src/modules/auth/auth.service');
    await changePassword(dbUser.id, 0, creds.body.data.tempPassword, 'NewPass1234');
    const afterCreds = await as(accountant).get(`/api/v1/applications/${draftApp.id}/portal-credentials`);
    expect(afterCreds.status).toBe(200);
    expect(afterCreds.body.data.tempPassword).toBeNull();
    expect(afterCreds.body.data.mustChangePassword).toBe(false);
  });
});
