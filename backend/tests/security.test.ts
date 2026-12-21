import { describe, expect, it, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { api, as, balance, fundedCustomer, idem, makeStaff, prisma, team, uniq, type Team } from './helpers';
import { env } from '../src/config/env';
import { verifyChain } from '../src/modules/audit/audit.service';

let t: Team;
beforeAll(async () => {
  t = await team();
});

describe('customer data isolation', () => {
  it('a customer can never read another customer’s accounts, statements, loans or payments', async () => {
    const a = await fundedCustomer(t, '1000.00');
    const b = await fundedCustomer(t, '2000.00');
    const A = { token: a.token };
    for (const url of [`/api/v1/me/accounts/${b.savingsId}`, `/api/v1/me/accounts/${b.savingsId}/transactions`, `/api/v1/me/accounts/${b.savingsId}/statement`, `/api/v1/me/accounts/${b.savingsId}/statement.pdf`, `/api/v1/me/rd/${b.savingsId}`]) {
      expect((await as(A).get(url)).status, url).toBe(404);
    }
    const mine = await as(A).get('/api/v1/me/accounts');
    expect(mine.body.data.map((x: { id: number }) => x.id)).toEqual([a.savingsId]);
    // cannot move money out of someone else's account
    const pay = await as(A).post('/api/v1/me/payments/withdraw', { accountId: b.savingsId, amount: '10.00', idempotencyKey: idem(), beneficiaryName: 'X Y', beneficiaryAccount: '12345678', beneficiaryIfsc: 'ABCD0123456' });
    expect(pay.status).toBe(404);
    expect((await balance(b.savingsId)).ledger).toBe('2000.00');
  });

  it('customer tokens are refused on every staff module and staff tokens on /me', async () => {
    const a = await fundedCustomer(t, '0');
    for (const url of ['/api/v1/customers', '/api/v1/accounts', '/api/v1/ledger/trial-balance', '/api/v1/approvals', '/api/v1/employees', '/api/v1/reports/dashboard/ceo', '/api/v1/audit']) {
      expect((await as({ token: a.token }).get(url)).status, url).toBe(403);
    }
    expect((await as(t.csa).get('/api/v1/me/dashboard')).status).toBe(403);
  });

  it('customer view of an application hides staff identities and the internal approval trail', async () => {
    const a = await fundedCustomer(t, '0');
    const scheme = await prisma.rd_schemes.findFirstOrThrow({ where: { is_active: true } });
    // Customer cannot open deposit accounts directly from customer portal
    const blocked = await as({ token: a.token }).post('/api/v1/me/applications', { accountTypeCode: 'RD', schemeId: scheme.id, amount: scheme.min_installment.toFixed(2), tenureMonths: scheme.min_tenure_months });
    expect(blocked.status).toBe(403);
    // Branch creates & submits the application
    const created = await as(t.csa).post('/api/v1/applications', { customerId: a.customer.id, accountTypeCode: 'RD', schemeId: scheme.id, amount: scheme.min_installment.toFixed(2), tenureMonths: scheme.min_tenure_months });
    expect(created.status).toBe(201);
    const sub = await as(t.csa).post(`/api/v1/applications/${created.body.data.id}/submit`);
    expect(sub.status).toBe(200);
    const ret = await as(t.manager).post(`/api/v1/approvals/${sub.body.data.approval_request_id}/return`, { comments: 'Please bring address proof' });
    expect(ret.status).toBe(200);
    const d = await as({ token: a.token }).get(`/api/v1/me/applications/${created.body.data.id}`);
    expect(d.status).toBe(200);
    expect(d.body.data).not.toHaveProperty('creator');
    expect(d.body.data).not.toHaveProperty('approvals');
    for (const h of d.body.data.history) expect(h).not.toHaveProperty('changed_by');
    // the reason for return is meant for the customer and stays visible
    expect(d.body.data.history.some((h: { to_status: string; comments: string | null }) => h.to_status === 'RETURNED_FOR_CORRECTION' && h.comments === 'Please bring address proof')).toBe(true);
    const list = await as({ token: a.token }).get('/api/v1/me/applications');
    for (const l of list.body.data.loans) expect(l).not.toHaveProperty('verification_notes');
  });

  it('unauthenticated requests are refused', async () => {
    expect((await api().get('/api/v1/me/accounts')).status).toBe(401);
    expect((await api().get('/api/v1/customers')).status).toBe(401);
    expect((await api().get('/api/v1/customers').set('Authorization', 'Bearer not.a.jwt')).status).toBe(401);
  });
});

describe('employee hierarchy', () => {
  it('a Manager cannot create a CEO or modify one', async () => {
    const r = await as(t.manager).post('/api/v1/employees', { fullName: 'Rogue CEO', username: uniq('rogue'), mobile: '9876543210', branchId: 1, roleCodes: ['SUPER_ADMIN'] });
    expect(r.status).toBe(403);
    const ceoEmp = await prisma.employees.findFirstOrThrow({ where: { user_id: t.ceo.userId } });
    expect((await as(t.manager).patch(`/api/v1/employees/${ceoEmp.id}`, { designation: 'Demoted' })).status).toBe(403);
    expect((await as(t.manager).post(`/api/v1/employees/${ceoEmp.id}/reset-password`)).status).toBe(403);
    expect((await as(t.manager).post(`/api/v1/employees/${ceoEmp.id}/status`, { status: 'SUSPENDED', reason: 'test' })).status).toBe(403);
  });

  it('a Manager can create a cashier and receives a one-time temporary password', async () => {
    const r = await as(t.manager).post('/api/v1/employees', { fullName: 'New Cashier', username: uniq('cash'), mobile: '9876543211', branchId: 1, roleCodes: ['CASHIER'] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data.temporaryPassword).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toMatch(/password_hash/);
    const list = await as(t.manager).get('/api/v1/employees');
    expect(JSON.stringify(list.body)).not.toMatch(/password_hash|mfa_secret|temporaryPassword/);
  });

  it('cannot grant a permission the granter does not hold', async () => {
    const c = await makeStaff('CASHIER');
    const r = await as(t.manager).put(`/api/v1/employees/${c.employeeId}/permissions`, { overrides: [{ permissionCode: 'settings.manage', effect: 'GRANT' }] });
    expect(r.status).toBe(403);
  });
});

describe('sensitive data handling', () => {
  it('KYC numbers are encrypted at rest and masked in API responses', async () => {
    const a = await fundedCustomer(t, '0');
    const kyc = await prisma.customer_kyc.findFirstOrThrow({ where: { customer_id: a.customer.id } });
    expect(kyc.id_number_enc).not.toMatch(/^[A-Z]{5}\d{4}[A-Z]$/);
    const { decryptString } = await import('../src/shared/crypto');
    const plain = decryptString(kyc.id_number_enc);
    const staffView = await as(t.csa).get(`/api/v1/customers/${a.customer.id}`);
    expect(JSON.stringify(staffView.body)).not.toContain(plain);
    const custView = await as({ token: a.token }).get('/api/v1/me/kyc');
    expect(JSON.stringify(custView.body)).not.toContain(plain);
    expect(JSON.stringify(custView.body)).toContain(plain.slice(-4));
  });

  it('documents are stored encrypted and only served to permitted staff', async () => {
    const a = await fundedCustomer(t, '0');
    const doc = await prisma.customer_documents.findFirstOrThrow({ where: { customer_id: a.customer.id } });
    const fs = await import('node:fs/promises');
    const { uploadDir } = await import('../src/config/env');
    const raw = await fs.readFile(`${uploadDir}/${doc.storage_key}`);
    expect(raw.subarray(0, 8).toString('hex')).not.toBe('89504e470d0a1a0a');
    const ok = await as(t.csa).get(`/api/v1/documents/${doc.id}/download`);
    expect(ok.status).toBe(200);
    expect(Buffer.from(ok.body).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect((await as(t.sales).get(`/api/v1/documents/${doc.id}/download`)).status).toBe(403);
    expect(await prisma.document_access_logs.count({ where: { document_id: doc.id } })).toBeGreaterThan(0);
  });

  it('rejects uploads whose content is not PDF/JPEG/PNG regardless of the claimed type', async () => {
    const a = await fundedCustomer(t, '0');
    const r = await api().post(`/api/v1/customers/${a.customer.id}/documents`).set('Authorization', `Bearer ${t.csa.token}`).field('docType', 'OTHER').attach('file', Buffer.from('MZ\x90\x00 fake exe'), { filename: 'photo.png', contentType: 'image/png' });
    expect(r.status).toBe(400);
  });

  it('the audit log is hash-chained, intact and append-only', async () => {
    expect((await verifyChain()).ok).toBe(true);
    const row = await prisma.audit_logs.findFirstOrThrow();
    await expect(prisma.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ${row.id}`).rejects.toThrow();
  });

  it('error responses never leak stack traces or SQL', async () => {
    const r = await as(t.csa).get('/api/v1/customers/999999999');
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/at .*\.ts|prisma|SELECT/i);
  });
});

describe('online payments', () => {
  const sign = (body: string) => crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(body).digest('hex');
  const webhook = (body: string, sig?: string) => api().post('/api/v1/payments/webhooks/sandbox').set('Content-Type', 'application/json').set('x-sandbox-signature', sig ?? sign(body)).send(body);

  it('a deposit request does not credit until a signature-verified webhook arrives; replays are ignored', async () => {
    const a = await fundedCustomer(t, '0');
    const r = await as({ token: a.token }).post('/api/v1/me/payments/deposit', { accountId: a.savingsId, amount: '2500.00', idempotencyKey: idem() });
    expect(r.status).toBe(201);
    const pr = await prisma.payment_requests.findFirstOrThrow({ where: { customer_id: a.customer.id }, orderBy: { id: 'desc' } });
    expect((await balance(a.savingsId)).ledger).toBe('0.00');

    const body = JSON.stringify({ event_id: uniq('evt'), event: 'payment.captured', order_id: pr.provider_order_id, payment_id: uniq('pay'), status: 'captured', amount: '2500.00' });
    const forged = await webhook(body, 'deadbeef');
    expect(forged.status).toBe(401);
    expect((await balance(a.savingsId)).ledger).toBe('0.00');

    const good = await webhook(body);
    expect(good.status, JSON.stringify(good.body)).toBe(200);
    expect((await balance(a.savingsId)).ledger).toBe('2500.00');
    const again = await webhook(body);
    expect(again.status).toBe(200);
    expect((await balance(a.savingsId)).ledger).toBe('2500.00');
  });

  it('an amount mismatch never credits', async () => {
    const a = await fundedCustomer(t, '0');
    await as({ token: a.token }).post('/api/v1/me/payments/deposit', { accountId: a.savingsId, amount: '100.00', idempotencyKey: idem() });
    const pr = await prisma.payment_requests.findFirstOrThrow({ where: { customer_id: a.customer.id }, orderBy: { id: 'desc' } });
    const body = JSON.stringify({ event_id: uniq('evt'), event: 'payment.captured', order_id: pr.provider_order_id, payment_id: uniq('pay'), status: 'captured', amount: '100000.00' });
    await webhook(body);
    expect((await balance(a.savingsId)).ledger).toBe('0.00');
    expect((await prisma.payment_requests.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe('FAILED');
  });

  it('an online withdrawal holds funds and needs Manager approval', async () => {
    const a = await fundedCustomer(t, '5000.00');
    const r = await as({ token: a.token }).post('/api/v1/me/payments/withdraw', { accountId: a.savingsId, amount: '1000.00', idempotencyKey: idem(), beneficiaryName: 'Test Person', beneficiaryAccount: '000111222333', beneficiaryIfsc: 'TEST0001234' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await balance(a.savingsId)).toEqual({ ledger: '5000.00', hold: '1000.00' });
    const list = await as({ token: a.token }).get('/api/v1/me/payments');
    expect(JSON.stringify(list.body)).not.toContain('000111222333');
  });
});
