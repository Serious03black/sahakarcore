import { describe, expect, it, beforeAll } from 'vitest';
import { api, approveAll, as, makeStaff, PASSWORD, prisma, registerCustomer, team, type Team } from './helpers';
import { isValidAccountNo } from '../src/shared/sequences';
import { issueCustomerCode } from '../src/modules/auth/auth.service';

let t: Team;
beforeAll(async () => {
  t = await team();
});

describe('account opening workflow (CSA → Manager → CEO)', () => {
  it('walks every status, creates the account, ledger projection and portal login', async () => {
    const customer = await registerCustomer(t);
    const app = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    expect(app.status).toBe(201);
    expect(app.body.data.status).toBe('DRAFT');

    const sub = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    expect(sub.status).toBe(200);
    const reqId = sub.body.data.approval_request_id;
    expect((await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id } })).status).toBe('MANAGER_PENDING');

    // CEO cannot jump the queue: step 1 belongs to MANAGER
    const early = await as(t.ceo).post(`/api/v1/approvals/${reqId}/approve`, {});
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('APPROVAL_ROLE_MISMATCH');

    expect((await as(t.manager).post(`/api/v1/approvals/${reqId}/approve`, {})).status).toBe(200);
    expect((await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id } })).status).toBe('CEO_PENDING');

    expect((await as(t.ceo).post(`/api/v1/approvals/${reqId}/approve`, {})).status).toBe(200);
    const done = await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id }, include: { account: { include: { balance: true } } } });
    expect(done.status).toBe('ACCOUNT_CREATED');
    expect(isValidAccountNo(done.account!.account_no)).toBe(true);
    expect(done.account!.balance).not.toBeNull();

    const history = await prisma.application_status_history.findMany({ where: { application_type: 'ACCOUNT', application_id: done.id }, orderBy: { id: 'asc' } });
    expect(history.map((h) => h.to_status)).toEqual(['DRAFT', 'SUBMITTED', 'MANAGER_PENDING', 'MANAGER_APPROVED', 'CEO_PENDING', 'CEO_APPROVED', 'ACCOUNT_CREATED']);

    const c = await prisma.customers.findUniqueOrThrow({ where: { id: customer.id }, include: { user: true } });
    expect(c.user?.status).toBe('PENDING_ACTIVATION');
    const code = await issueCustomerCode(c.user_id!, 'ACTIVATION');
    expect((await api().post('/api/v1/auth/customer/activate').send({ customerNo: c.customer_no, code: code === '000000' ? '111111' : '000000', newPassword: PASSWORD })).status).toBe(400);
    expect((await api().post('/api/v1/auth/customer/activate').send({ customerNo: c.customer_no, code, newPassword: PASSWORD })).status).toBe(200);
    const login = await api().post('/api/v1/auth/customer/login').send({ username: c.customer_no, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.data.otpRequired).toBe(true);
    expect(login.body.data.otpToken).toBeTruthy();
  });

  it('blocks submission without KYC documents', async () => {
    const c = await as(t.csa).post('/api/v1/customers', {
      fullName: 'No Docs Customer', dateOfBirth: '1990-01-01', gender: 'MALE', mobile: '9876500000',
      address: { line1: '2 Test Road', city: 'Pune', pincode: '411002' },
      kyc: [{ idType: 'PAN', idNumber: `NODOC${Math.floor(Math.random() * 9000 + 1000)}Q` }],
    });
    const app = await as(t.csa).post('/api/v1/applications', { customerId: c.body.data.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    expect(sub.status).toBe(422);
    expect(sub.body.error.code).toBe('DOCUMENTS_MISSING');
  });

  it('the maker cannot approve their own request, even with the right role', async () => {
    const customer = await registerCustomer(t);
    // The manager acts as maker here.
    const app = await as(t.manager).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.manager).post(`/api/v1/applications/${app.body.data.id}/submit`);
    const r = await as(t.manager).post(`/api/v1/approvals/${sub.body.data.approval_request_id}/approve`, {});
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
  });

  it('one person cannot approve two steps (a user holding both roles)', async () => {
    const customer = await registerCustomer(t);
    const dual = await makeStaff('MANAGER');
    const ceoRole = await prisma.roles.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    await prisma.user_roles.create({ data: { user_id: dual.userId, role_id: ceoRole.id } });
    const app = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    const id = sub.body.data.approval_request_id;
    expect((await as(dual).post(`/api/v1/approvals/${id}/approve`, {})).status).toBe(200);
    const second = await as(dual).post(`/api/v1/approvals/${id}/approve`, {});
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('SAME_APPROVER_MULTIPLE_STEPS');
  });

  it('reject and return require comments; return allows correction and resubmission', async () => {
    const customer = await registerCustomer(t);
    const app = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    const id = sub.body.data.approval_request_id;
    expect((await as(t.manager).post(`/api/v1/approvals/${id}/reject`, {})).body.error.code).toBe('COMMENTS_REQUIRED');
    expect((await as(t.manager).post(`/api/v1/approvals/${id}/return`, { comments: 'Fix nominee' })).status).toBe(200);
    expect((await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id } })).status).toBe('RETURNED_FOR_CORRECTION');
    const re = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    expect(re.status).toBe(200);
    await approveAll(t, re.body.data.approval_request_id);
    expect((await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id } })).status).toBe('ACCOUNT_CREATED');
  });

  it('a rejected application never creates an account', async () => {
    const customer = await registerCustomer(t);
    const app = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    await as(t.manager).post(`/api/v1/approvals/${sub.body.data.approval_request_id}/approve`, {});
    expect((await as(t.ceo).post(`/api/v1/approvals/${sub.body.data.approval_request_id}/reject`, { comments: 'Policy' })).status).toBe(200);
    const a = await prisma.account_applications.findUniqueOrThrow({ where: { id: app.body.data.id } });
    expect(a.status).toBe('REJECTED');
    expect(a.account_id).toBeNull();
  });

  it('CSA cannot approve at all', async () => {
    const customer = await registerCustomer(t);
    const app = await as(t.csa).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/submit`);
    const other = await makeStaff('CUSTOMER_SERVICE_ASSOCIATE');
    expect((await as(other).post(`/api/v1/approvals/${sub.body.data.approval_request_id}/approve`, {})).status).toBe(403);
  });

  it('duplicate KYC identity is refused', async () => {
    const first = await registerCustomer(t);
    const kyc = await prisma.customer_kyc.findFirstOrThrow({ where: { customer_id: first.id } });
    // we only know the encrypted value; re-registering the same number must collide on the keyed hash
    const { decryptString } = await import('../src/shared/crypto');
    const r = await as(t.csa).post('/api/v1/customers', {
      fullName: 'Duplicate Person', dateOfBirth: '1980-02-02', gender: 'MALE', mobile: '9876511111',
      address: { line1: '3 Test Road', city: 'Pune', pincode: '411003' },
      kyc: [{ idType: 'PAN', idNumber: decryptString(kyc.id_number_enc) }],
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('KYC_DUPLICATE');
  });

  it('maker can cancel their own pending application (preventing single-approver deadlock)', async () => {
    const customer = await registerCustomer(t);
    const app = await as(t.ceo).post('/api/v1/applications', { customerId: customer.id, accountTypeCode: 'SAVINGS' });
    const sub = await as(t.ceo).post(`/api/v1/applications/${app.body.data.id}/submit`);
    const aprId = sub.body.data.approval_request_id;
    await as(t.manager).post(`/api/v1/approvals/${aprId}/approve`, {});
    // Another user cannot cancel a CEO_PENDING application, but the maker (ceo) can
    expect((await as(t.csa).post(`/api/v1/applications/${app.body.data.id}/cancel`)).status).toBe(409);
    const cancelled = await as(t.ceo).post(`/api/v1/applications/${app.body.data.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');
    const apr = await prisma.approval_requests.findUniqueOrThrow({ where: { id: aprId } });
    expect(apr.status).toBe('CANCELLED');
  });
});
