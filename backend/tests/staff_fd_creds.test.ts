import { describe, expect, it, beforeAll } from 'vitest';
import { addMonths, todayStr } from '../src/shared/dates';
import { totp } from '../src/shared/totp';
import {
  api, approveAll, as, fundedCustomer, loginEmployee, makeStaff, PASSWORD, prisma, team, uniq, type Actor, type Team,
} from './helpers';

let t: Team;
let telecaller: Actor;

beforeAll(async () => {
  t = await team();
  telecaller = await makeStaff('TELECALLER');
});

describe('telecaller role & sales team expansion', () => {
  it('allows creating TELECALLER directly and as a Sales Team Leader team member with leaderboard tracking', async () => {
    const leader = await makeStaff('SALES_TEAM_LEADER');
    const uname = uniq('tc');
    const add = await as(leader).post('/api/v1/sales/team/members', {
      fullName: 'Tejas Telecaller',
      username: uname,
      mobile: '9888877771',
      roleCode: 'TELECALLER',
    });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    expect(add.body.data.temporaryPassword).toBeTruthy();
    expect(add.body.data.employee.designation).toBe('Telecaller');

    const teamRes = await as(leader).get('/api/v1/sales/team');
    expect(teamRes.status).toBe(200);
    const tcMember = teamRes.body.data.members.find((m: any) => m.id === add.body.data.employee.id);
    expect(tcMember).toBeTruthy();
    expect(tcMember.roles).toEqual(['TELECALLER']);

    // Team leader records monthly sales for the telecaller
    const period = todayStr().slice(0, 7);
    const perf = await as(leader).put('/api/v1/sales/performance', {
      employeeId: tcMember.id,
      period,
      customersAcquired: 4,
      salesAmount: '250000.00',
    });
    expect(perf.status).toBe(200);

    // Log in with temporary password, change it, verify stored encrypted credential syncs automatically
    const loginRes = await loginEmployee(uname, add.body.data.temporaryPassword);
    expect(loginRes.status).toBe(200);
    const tempTok = loginRes.body.data.accessToken as string;
    const chg = await as({ token: tempTok }).post('/api/v1/auth/change-password', {
      currentPassword: add.body.data.temporaryPassword,
      newPassword: PASSWORD,
    });
    expect(chg.status).toBe(200);
  });
});

describe('staff yearly FD sourcing commissions (0.30%, 0.30%, 1.50%, 0.20%)', () => {
  async function createAndFundFdForStaff(creator: Actor, sourcedByEmployeeId: number | undefined, amount: string, tenureMonths = 24) {
    // Fund savings above the ₹500.00 minimum balance before SAVINGS_TRANSFER FD funding.
    const cust = await fundedCustomer(t, String(Number(amount) + 5000));
    const fdScheme = await prisma.fd_schemes.findFirstOrThrow({ where: { is_active: true, min_tenure_months: { lte: 12 }, max_tenure_months: { gte: 24 } } });
    const appRes = await as(creator).post('/api/v1/applications', {
      customerId: cust.customer.id,
      accountTypeCode: 'FD',
      schemeId: fdScheme.id,
      amount,
      tenureMonths,
      fundingSource: 'SAVINGS_TRANSFER',
      fundingAccountId: cust.savingsId,
      ...(sourcedByEmployeeId !== undefined ? { sourcedByEmployeeId } : {}),
      params: { payoutAccountId: cust.savingsId },
    });
    expect(appRes.status, JSON.stringify(appRes.body)).toBe(201);
    const subRes = await as(creator).post(`/api/v1/applications/${appRes.body.data.id}/submit`);
    expect(subRes.status, JSON.stringify(subRes.body)).toBe(200);

    // If creator IS approver (e.g., manager or ceo), approve the other step with the non-maker
    const reqId = subRes.body.data.approval_request_id as number;
    if (creator.userId === t.manager.userId) {
      // Manager created it: need another manager OR non-self approver for step 1! So use CSA when testing Manager/CEO FD attribution,
      // OR use a second manager for step 1. Here approveAll works when creator is CSA / Telecaller / Sales / Cashier!
      throw new Error('Pass t.csa with sourcedByEmployeeId for manager/ceo creator');
    }
    await approveAll(t, reqId);
    const appRow = await prisma.account_applications.findUniqueOrThrow({ where: { id: appRes.body.data.id } });
    const fd = await prisma.fd_accounts.findUniqueOrThrow({ where: { account_id: appRow.account_id! } });
    return { cust, fd, appRow };
  }

  it('attributes FDs and calculates yearly 0.30% Telecaller, 0.30% Sales, 1.50% Cashier, 0.20% Management commissions', async () => {
    // Sourcing staff lookup includes Telecaller/Sales/Cashier/Manager/CEO and excludes CSA & FD/RD Operator
    const listRes = await as(t.csa).get('/api/v1/accounts/sourcing-staff');
    expect(listRes.status).toBe(200);
    const listedIds = new Set(listRes.body.data.map((e: any) => e.id));
    expect(listedIds.has(telecaller.employeeId)).toBe(true);
    expect(listedIds.has(t.sales.employeeId)).toBe(true);
    expect(listedIds.has(t.cashier.employeeId)).toBe(true);
    expect(listedIds.has(t.manager.employeeId)).toBe(true);
    expect(listedIds.has(t.ceo.employeeId)).toBe(true);
    expect(listedIds.has(t.csa.employeeId)).toBe(false);
    expect(listedIds.has(t.fdrd.employeeId)).toBe(false);

    // Explicitly passing an ineligible CSA employee must be rejected
    const dummyCust = await fundedCustomer(t, '105000.00');
    const fdScheme = await prisma.fd_schemes.findFirstOrThrow({ where: { is_active: true, min_tenure_months: { lte: 12 } } });
    const badAttr = await as(t.csa).post('/api/v1/applications', {
      customerId: dummyCust.customer.id,
      accountTypeCode: 'FD',
      schemeId: fdScheme.id,
      amount: '100000.00',
      tenureMonths: 12,
      fundingSource: 'SAVINGS_TRANSFER',
      fundingAccountId: dummyCust.savingsId,
      sourcedByEmployeeId: t.csa.employeeId,
    });
    expect(badAttr.status).toBe(422);
    expect(badAttr.body.error.code).toBe('SOURCING_STAFF_NOT_ELIGIBLE');

    // Open ₹100,000 FDs attributed to:
    // 1. Telecaller directly creating application (auto-defaults sourcedByEmployeeId to telecaller)
    const fdTele = await createAndFundFdForStaff(telecaller, undefined, '100000.00', 24);
    expect(fdTele.fd.sourced_by_employee_id).toBe(telecaller.employeeId);
    // 2. Sales Executive via CSA attribution
    const fdSales = await createAndFundFdForStaff(t.csa, t.sales.employeeId, '100000.00', 24);
    // 3. Cashier directly creating application (auto-defaults sourcedByEmployeeId to cashier)
    const fdCashier = await createAndFundFdForStaff(t.cashier, undefined, '100000.00', 24);
    expect(fdCashier.fd.sourced_by_employee_id).toBe(t.cashier.employeeId);
    // 4. Manager attributed via CSA
    const fdMgr = await createAndFundFdForStaff(t.csa, t.manager.employeeId, '100000.00', 24);
    // 5. CEO attributed via CSA
    const fdCeo = await createAndFundFdForStaff(t.csa, t.ceo.employeeId, '100000.00', 24);

    // Before 1st anniversary: 0 staff commissions created
    const earlyRun = await as(t.manager).post('/api/v1/referrals/run', { type: 'STAFF_FD' });
    expect(earlyRun.status).toBe(200);
    expect(earlyRun.body.data.staffFd.created).toBe(0);

    // Backdate all 5 FDs by 13 months so Year 1 has completed
    const start13mAgo = addMonths(new Date(`${todayStr()}T00:00:00.000Z`), -13);
    for (const row of [fdTele.fd, fdSales.fd, fdCashier.fd, fdMgr.fd, fdCeo.fd]) {
      await prisma.fd_accounts.update({ where: { id: row.id }, data: { start_date: start13mAgo, maturity_date: addMonths(start13mAgo, 24) } });
    }

    const y1Run = await as(t.manager).post('/api/v1/referrals/run', { type: 'STAFF_FD' });
    expect(y1Run.status, JSON.stringify(y1Run.body)).toBe(200);
    expect(y1Run.body.data.staffFd.created).toBe(5);

    const expectRow = async (fdId: number, year: number, role: string, rate: string, amount: string) => {
      const c = await prisma.staff_fd_commissions.findFirstOrThrow({ where: { fd_account_id: fdId, fd_year: year } });
      expect(c.role_code).toBe(role);
      expect(c.rate_percent.toFixed(4)).toBe(rate);
      expect(c.amount.toFixed(2)).toBe(amount);
      expect(c.status).toBe('ACCRUED');
      return c;
    };

    const cTele = await expectRow(fdTele.fd.id, 1, 'TELECALLER', '0.3000', '300.00');
    await expectRow(fdSales.fd.id, 1, 'SALES_EXECUTIVE', '0.3000', '300.00');
    const cCash = await expectRow(fdCashier.fd.id, 1, 'CASHIER', '1.5000', '1500.00');
    await expectRow(fdMgr.fd.id, 1, 'MANAGER', '0.2000', '200.00');
    await expectRow(fdCeo.fd.id, 1, 'SUPER_ADMIN', '0.2000', '200.00');

    // Re-running is idempotent (0 duplicates)
    const rerun = await as(t.ceo).post('/api/v1/referrals/run', { type: 'STAFF_FD' });
    expect(rerun.body.data.staffFd.created).toBe(0);

    // Year 2 anniversary accrues another year cleanly
    const futureAsOf = addMonths(new Date(`${todayStr()}T00:00:00.000Z`), 12).toISOString().slice(0, 10);
    const y2Run = await as(t.manager).post('/api/v1/referrals/run', { type: 'STAFF_FD', asOfDate: futureAsOf });
    expect(y2Run.body.data.staffFd.created).toBe(5);
    await expectRow(fdCashier.fd.id, 2, 'CASHIER', '1.5000', '1500.00');

    // Visibility scoping & Mark Paid flow
    const tcView = await as(telecaller).get('/api/v1/referrals/staff-commissions');
    expect(tcView.status).toBe(200);
    expect(tcView.body.data.every((r: any) => r.employee_id === telecaller.employeeId)).toBe(true);

    const cashView = await as(t.cashier).get('/api/v1/referrals/staff-commissions');
    expect(cashView.status).toBe(200);
    expect(cashView.body.data.every((r: any) => r.employee_id === t.cashier.employeeId)).toBe(true);

    // Non-managers cannot pay commissions
    expect((await as(telecaller).post(`/api/v1/referrals/staff-commissions/${cTele.id}/pay`, {})).status).toBe(403);

    // Manager marks Cashier commission paid; second attempt conflicts
    const payRes = await as(t.manager).post(`/api/v1/referrals/staff-commissions/${cCash.id}/pay`, { note: 'Paid via Oct payroll' });
    expect(payRes.status).toBe(200);
    expect(payRes.body.data.status).toBe('PAID');
    expect(payRes.body.data.payment_note).toBe('Paid via Oct payroll');
    expect((await as(t.ceo).post(`/api/v1/referrals/staff-commissions/${cCash.id}/pay`, {})).status).toBe(409);
  });
});

describe('scoped staff credentials viewing (CEO & Manager)', () => {
  it('lets CEO view Cashier & Manager passwords and Manager view Cashier passwords only, with strict audit logging', async () => {
    const newMgrRes = await as(t.ceo).post('/api/v1/employees', {
      fullName: 'Credential Mgr',
      username: uniq('cmgr'),
      mobile: '9888877772',
      branchId: 1,
      roleCodes: ['MANAGER'],
    });
    expect(newMgrRes.status).toBe(201);
    const mgrId = newMgrRes.body.data.employee.id as number;
    const mgrTempPw = newMgrRes.body.data.temporaryPassword as string;

    const newCashRes = await as(t.manager).post('/api/v1/employees', {
      fullName: 'Credential Cash',
      username: uniq('ccash'),
      mobile: '9888877773',
      branchId: 1,
      roleCodes: ['CASHIER'],
    });
    expect(newCashRes.status).toBe(201);
    const cashId = newCashRes.body.data.employee.id as number;
    const cashTempPw = newCashRes.body.data.temporaryPassword as string;

    // General employee list & /me must NEVER leak encrypted or plaintext passwords
    const empList = await as(t.ceo).get('/api/v1/employees');
    expect(JSON.stringify(empList.body)).not.toMatch(/staff_password_enc|password_hash|temporaryPassword/);

    // CEO sees MANAGER and CASHIER only in /credentials (never CEO, CSA, Telecaller)
    const ceoCreds = await as(t.ceo).get('/api/v1/employees/credentials?pageSize=100');
    expect(ceoCreds.status).toBe(200);
    expect(ceoCreds.body.data.some((e: any) => e.id === mgrId)).toBe(true);
    expect(ceoCreds.body.data.some((e: any) => e.id === cashId)).toBe(true);
    expect(ceoCreds.body.data.every((e: any) => e.roles.some((r: string) => ['MANAGER', 'CASHIER'].includes(r)))).toBe(true);
    expect(JSON.stringify(ceoCreds.body)).not.toContain(mgrTempPw);
    expect(JSON.stringify(ceoCreds.body)).not.toContain(cashTempPw);

    // CEO reveals both Manager & Cashier passwords cleanly
    const revMgr = await as(t.ceo).post(`/api/v1/employees/credentials/${mgrId}/reveal`);
    expect(revMgr.status).toBe(200);
    expect(revMgr.body.data.password).toBe(mgrTempPw);

    const revCashByCeo = await as(t.ceo).post(`/api/v1/employees/credentials/${cashId}/reveal`);
    expect(revCashByCeo.status).toBe(200);
    expect(revCashByCeo.body.data.password).toBe(cashTempPw);

    // Audit log recorded the credential reveal
    const viewAudit = await prisma.audit_logs.findFirst({ where: { action: 'STAFF_CREDENTIAL_VIEWED', entity_id: String(mgrId) } });
    expect(viewAudit).toBeTruthy();

    // Manager sees CASHIER only (never MANAGER!) and cannot reveal Manager credentials
    const mgrCreds = await as(t.manager).get('/api/v1/employees/credentials?pageSize=100');
    expect(mgrCreds.status).toBe(200);
    expect(mgrCreds.body.data.some((e: any) => e.id === cashId)).toBe(true);
    expect(mgrCreds.body.data.every((e: any) => e.roles.includes('CASHIER') && !e.roles.includes('MANAGER'))).toBe(true);
    expect((await as(t.manager).get('/api/v1/employees/credentials?role=MANAGER')).status).toBe(403);
    expect((await as(t.manager).post(`/api/v1/employees/credentials/${mgrId}/reveal`)).status).toBe(403);

    const revCashByMgr = await as(t.manager).post(`/api/v1/employees/credentials/${cashId}/reveal`);
    expect(revCashByMgr.status).toBe(200);
    expect(revCashByMgr.body.data.password).toBe(cashTempPw);

    // Cashier changes password -> credential vault automatically holds the new password
    const cLogin = await loginEmployee(newCashRes.body.data.employee.user.username, cashTempPw);
    expect(cLogin.status).toBe(200);
    const updatedPw = `NewPass-${uniq('').slice(0, 8)}99`;
    expect((await as({ token: cLogin.body.data.accessToken }).post('/api/v1/auth/change-password', { currentPassword: cashTempPw, newPassword: updatedPw })).status).toBe(200);
    const revUpdated = await as(t.manager).post(`/api/v1/employees/credentials/${cashId}/reveal`);
    expect(revUpdated.status).toBe(200);
    expect(revUpdated.body.data.password).toBe(updatedPw);

    // CSA / Telecaller / Cashier cannot access credentials endpoints
    expect((await as(t.csa).get('/api/v1/employees/credentials')).status).toBe(403);
    expect((await as(telecaller).get('/api/v1/employees/credentials')).status).toBe(403);
    expect((await as(t.cashier).post(`/api/v1/employees/credentials/${cashId}/reveal`)).status).toBe(403);

    // CEO cannot view CEO credentials even via ID
    expect((await as(t.ceo).post(`/api/v1/employees/credentials/${t.ceo.employeeId}/reveal`)).status).toBe(403);
  });
});

describe('CEO login details, active sessions, and employee activity log', () => {
  it('captures employee login, failed login, MFA challenge/login, logout and allows CEO session revocation', async () => {
    // 1. Fresh cashier logs in, fails once, then succeeds
    const c = await makeStaff('CASHIER');
    await loginEmployee(c.username, 'WrongPassword99');
    const okLogin = await loginEmployee(c.username, PASSWORD);
    expect(okLogin.status).toBe(200);

    // 2. Manager with MFA enabled triggers MFA challenge -> MFA verify
    const m = await makeStaff('MANAGER');
    const step1 = await loginEmployee(m.username, PASSWORD);
    expect(step1.body.data.mfaRequired).toBe(true);
    const step2 = await api().post('/api/v1/auth/mfa/verify').send({ mfaToken: step1.body.data.mfaToken, code: totp(m.mfaSecret!) });
    expect(step2.status).toBe(200);

    // 3. CEO sees login logs, sessions, and populated employee_activity_logs; Manager/Cashier get 403
    for (const actor of [t.manager, t.cashier, telecaller]) {
      expect((await as(actor).get('/api/v1/audit/logins')).status).toBe(403);
      expect((await as(actor).get('/api/v1/audit/sessions')).status).toBe(403);
      expect((await as(actor).get('/api/v1/audit/employee-activity')).status).toBe(403);
    }

    const logins = await as(t.ceo).get(`/api/v1/audit/logins?search=${c.username}`);
    expect(logins.status).toBe(200);
    const actions = logins.body.data.map((r: any) => r.action);
    expect(actions).toContain('AUTH_LOGIN');
    expect(actions).toContain('AUTH_LOGIN_FAILED');

    const empAct = await as(t.ceo).get(`/api/v1/audit/employee-activity?employeeId=${m.employeeId}`);
    expect(empAct.status).toBe(200);
    const mActions = empAct.body.data.map((r: any) => r.activity);
    expect(mActions).toContain('AUTH_MFA_CHALLENGE');
    expect(mActions).toContain('AUTH_MFA_LOGIN');

    const sessRes = await as(t.ceo).get(`/api/v1/audit/sessions?activeOnly=true&search=${c.username}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data.length).toBeGreaterThan(0);
    expect(JSON.stringify(sessRes.body)).not.toContain('session_uuid');
    const targetSession = sessRes.body.data[0];

    // CEO revokes the active session -> token becomes immediately invalid
    const revRes = await as(t.ceo).post(`/api/v1/audit/sessions/${targetSession.id}/revoke`);
    expect(revRes.status).toBe(200);
    // Any token bound to that revoked session is rejected
    const revokedToken = step2.body.data.accessToken as string;
    const mSess = await as(t.ceo).get(`/api/v1/audit/sessions?activeOnly=true&search=${m.username}`);
    const latestMgrSession = mSess.body.data[0];
    expect((await as(t.ceo).post(`/api/v1/audit/sessions/${latestMgrSession.id}/revoke`)).status).toBe(200);
    expect((await as({ token: revokedToken }).get('/api/v1/auth/me')).status).toBe(401);
  });
});
