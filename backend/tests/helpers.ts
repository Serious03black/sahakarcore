import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/database/prisma';
import { totp } from '../src/shared/totp';
import { createStaff } from '../prisma/seed';
import { decryptString } from '../src/shared/crypto';
import { smsProvider } from '../src/services/providers';

export const app = createApp();
export const api = () => request(app);
export { prisma };

/** Random per run; only ever used against the throwaway test database. */
export const PASSWORD = `Tt7-${crypto.randomBytes(9).toString('base64url')}`;
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

let seq = 0;
export const uniq = (p = 'x') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${crypto.randomBytes(3).toString('hex')}`;
export const idem = () => uniq('k-');
const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const letters = (n: number) => Array.from(crypto.randomBytes(n), (b) => L[b % 26]).join('');
export const randomPan = () => `${letters(5)}${crypto.randomInt(1000, 9999)}${letters(1)}`;

export interface Actor { userId: number; employeeId?: number; token: string; username: string; mfaSecret?: string }

export async function loginEmployee(username: string, password = PASSWORD) {
  return api().post('/api/v1/auth/employee/login').send({ username, password });
}

/** Creates an employee directly (as the CEO would) and returns a fully authorised session (MFA enrolled where required). */
export async function makeStaff(role: string, username = uniq(role.toLowerCase().slice(0, 6))): Promise<Actor> {
  const { user, employee } = await createStaff({ username, fullName: `Test ${role}`, role, designation: role, password: PASSWORD, mustChange: false });
  return sessionFor(username, user.id, employee.id);
}

/** Signs in an existing employee with PASSWORD (enrolling MFA where the role requires it). */
export async function sessionFor(username: string, userId: number, employeeId?: number): Promise<Actor> {
  const res = await loginEmployee(username);
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  const token = res.body.data.accessToken as string;
  let mfaSecret: string | undefined;
  if (res.body.data.mfaEnrollmentRequired) {
    const setup = await api().post('/api/v1/auth/mfa/setup').set('Authorization', `Bearer ${token}`);
    mfaSecret = setup.body.data.secret;
    const en = await api().post('/api/v1/auth/mfa/enable').set('Authorization', `Bearer ${token}`).send({ code: totp(mfaSecret!) });
    if (en.status !== 200) throw new Error(`mfa enable failed ${JSON.stringify(en.body)}`);
  }
  return { userId, employeeId, token, username, mfaSecret };
}

export const as = (a: { token: string }) => ({
  get: (url: string) => api().get(url).set('Authorization', `Bearer ${a.token}`),
  post: (url: string, body?: object) => api().post(url).set('Authorization', `Bearer ${a.token}`).send(body ?? {}),
  put: (url: string, body?: object) => api().put(url).set('Authorization', `Bearer ${a.token}`).send(body ?? {}),
  patch: (url: string, body?: object) => api().patch(url).set('Authorization', `Bearer ${a.token}`).send(body ?? {}),
  delete: (url: string) => api().delete(url).set('Authorization', `Bearer ${a.token}`),
});

export interface Team { ceo: Actor; manager: Actor; csa: Actor; cashier: Actor; fdrd: Actor; sales: Actor }
let teamCache: Team | null = null;
export async function team(): Promise<Team> {
  if (teamCache) return teamCache;
  teamCache = {
    ceo: await makeStaff('SUPER_ADMIN'),
    manager: await makeStaff('MANAGER'),
    csa: await makeStaff('CUSTOMER_SERVICE_ASSOCIATE'),
    cashier: await makeStaff('CASHIER'),
    fdrd: await makeStaff('FD_RD_OPERATOR'),
    sales: await makeStaff('SALES_EXECUTIVE'),
  };
  return teamCache;
}

/** CSA registers a customer with PAN + documents; Manager verifies KYC. */
export async function registerCustomer(t: Team, opts: { dob?: string; name?: string } = {}) {
  const c = await as(t.csa).post('/api/v1/customers', {
    fullName: opts.name ?? `Test Customer ${uniq('')}`,
    dateOfBirth: opts.dob ?? '1988-04-12',
    gender: 'FEMALE',
    mobile: `9${crypto.randomInt(100000000, 999999999)}`,
    address: { line1: '1 Test Street', city: 'Pune', pincode: '411001' },
    kyc: [{ idType: 'PAN', idNumber: randomPan() }],
  });
  if (c.status !== 201) throw new Error(`customer create ${c.status} ${JSON.stringify(c.body)}`);
  const customer = c.body.data;
  for (const docType of ['PHOTO', 'ID_PROOF']) {
    const up = await api().post(`/api/v1/customers/${customer.id}/documents`).set('Authorization', `Bearer ${t.csa.token}`).field('docType', docType).attach('file', PNG, 'doc.png');
    if (up.status !== 201) throw new Error(`upload ${up.status} ${JSON.stringify(up.body)}`);
  }
  const v = await as(t.manager).post(`/api/v1/kyc/${customer.kyc_records[0].id}/verify`, { status: 'VERIFIED' });
  if (v.status !== 200) throw new Error(`kyc verify ${v.status} ${JSON.stringify(v.body)}`);
  return customer as { id: number; customer_no: string; full_name: string };
}

export async function approveAll(t: Team, approvalRequestId: number) {
  const m = await as(t.manager).post(`/api/v1/approvals/${approvalRequestId}/approve`, { comments: 'ok' });
  if (m.status !== 200) throw new Error(`manager approve ${m.status} ${JSON.stringify(m.body)}`);
  const c = await as(t.ceo).post(`/api/v1/approvals/${approvalRequestId}/approve`, { comments: 'ok' });
  if (c.status !== 200) throw new Error(`ceo approve ${c.status} ${JSON.stringify(c.body)}`);
}

/** Full branch flow: application → submit → Manager → CEO → account. */
export async function openAccount(t: Team, body: Record<string, unknown>) {
  const a = await as(t.csa).post('/api/v1/applications', body);
  if (a.status !== 201) throw new Error(`application ${a.status} ${JSON.stringify(a.body)}`);
  const s = await as(t.csa).post(`/api/v1/applications/${a.body.data.id}/submit`);
  if (s.status !== 200) throw new Error(`submit ${s.status} ${JSON.stringify(s.body)}`);
  await approveAll(t, s.body.data.approval_request_id);
  const app = await prisma.account_applications.findUniqueOrThrow({ where: { id: a.body.data.id } });
  if (!app.account_id) throw new Error(`account not created (status ${app.status})`);
  return app.account_id;
}

let sessionOpen = false;
/** Each test file gets its own counter: a register can only be opened once per business day. */
export async function ensureCashSession(t: Team) {
  if (sessionOpen) return;
  const branch = await prisma.branches.findUniqueOrThrow({ where: { code: '001' } });
  const cashLedger = await prisma.ledger_accounts.findUniqueOrThrow({ where: { code: '1101' } });
  const reg = await prisma.cash_registers.create({ data: { code: uniq('T').slice(0, 20), name: 'Test counter', branch_id: branch.id, ledger_account_id: cashLedger.id } });
  const r = await as(t.cashier).post('/api/v1/cashier/session/open', { registerId: reg.id, openingBalance: '50000.00' });
  if (r.status !== 201) throw new Error(`session open ${r.status} ${JSON.stringify(r.body)}`);
  sessionOpen = true;
}

export async function deposit(t: Team, accountId: number, amount: string) {
  await ensureCashSession(t);
  const r = await as(t.cashier).post('/api/v1/cashier/deposits', { accountId, amount, idempotencyKey: idem() });
  if (r.status !== 201 && r.status !== 200) throw new Error(`deposit ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data;
}

/** Captures the 6-digit OTP sent via smsProvider during an async action. */
export async function captureSmsOtp<T>(fn: () => Promise<T>): Promise<{ result: T; otp: string }> {
  let smsText = '';
  const origSend = smsProvider.send.bind(smsProvider);
  smsProvider.send = async (to: string, text: string) => {
    smsText = text;
    return origSend(to, text);
  };
  try {
    const result = await fn();
    const match = smsText.match(/\b(\d{6})\b/);
    if (!match) throw new Error(`No 6-digit OTP captured from SMS: ${smsText}`);
    return { result, otp: match[1] };
  } finally {
    smsProvider.send = origSend;
  }
}

export async function loginCustomer(customerNo: string, password = PASSWORD) {
  const { result: step1, otp } = await captureSmsOtp(() => api().post('/api/v1/auth/customer/login').send({ username: customerNo, password }));
  if (step1.status !== 200 || !step1.body.data.otpRequired) throw new Error(`customer login step1 failed ${step1.status} ${JSON.stringify(step1.body)}`);
  return api().post('/api/v1/auth/customer/login/verify-otp').send({ otpToken: step1.body.data.otpToken, code: otp });
}

/** Customer with an active, funded savings account and an activated portal login. */
export async function fundedCustomer(t: Team, amount = '50000.00', opts: { dob?: string } = {}) {
  const customer = await registerCustomer(t, opts);
  const savingsId = await openAccount(t, { customerId: customer.id, accountTypeCode: 'SAVINGS' });
  if (amount !== '0') await deposit(t, savingsId, amount);
  const c = await prisma.customers.findUniqueOrThrow({ where: { id: customer.id } });
  const appRow = await prisma.account_applications.findFirstOrThrow({ where: { customer_id: c.id, account_id: savingsId } });
  const params = JSON.parse(appRow.product_params || '{}') as { portalTempPasswordEnc?: string };
  if (!params.portalTempPasswordEnc) throw new Error(`missing portalTempPasswordEnc for ${c.customer_no}`);
  const tempPassword = decryptString(params.portalTempPasswordEnc);
  const login1 = await loginCustomer(c.customer_no, tempPassword);
  if (login1.status !== 200) throw new Error(`customer temp login failed ${login1.status} ${JSON.stringify(login1.body)}`);
  if (!login1.body.data.mustChangePassword) throw new Error(`expected mustChangePassword for ${c.customer_no}`);
  const ch = await api()
    .post('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${login1.body.data.accessToken}`)
    .send({ currentPassword: tempPassword, newPassword: PASSWORD });
  if (ch.status !== 200) throw new Error(`customer change-password failed ${ch.status} ${JSON.stringify(ch.body)}`);
  return { customer: c, savingsId, token: login1.body.data.accessToken as string };
}

export async function balance(accountId: number) {
  const b = await prisma.account_balances.findUniqueOrThrow({ where: { account_id: accountId } });
  return { ledger: b.ledger_balance.toFixed(2), hold: b.hold_amount.toFixed(2) };
}

export async function ledgerIsBalanced() {
  const [unbalanced, mismatch] = await Promise.all([
    prisma.$queryRaw<unknown[]>`SELECT * FROM v_unbalanced_journal_entries`,
    prisma.$queryRaw<unknown[]>`SELECT * FROM v_balance_projection_mismatches`,
  ]);
  return unbalanced.length === 0 && mismatch.length === 0;
}
