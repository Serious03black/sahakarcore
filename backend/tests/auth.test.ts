import { describe, expect, it, beforeAll } from 'vitest';
import { api, as, captureSmsOtp, loginEmployee, makeStaff, PASSWORD, prisma, team, uniq, type Team } from './helpers';
import { createStaff } from '../prisma/seed';
import { totp } from '../src/shared/totp';

let t: Team;
beforeAll(async () => {
  t = await team();
});

const cookiesOf = (res: { headers: Record<string, unknown> }) => ([] as string[]).concat((res.headers['set-cookie'] as string[]) ?? []);
const cookieValue = (cookies: string[], name: string) => cookies.find((c) => c.startsWith(`${name}=`))?.split(';')[0].split('=')[1];

describe('employee login', () => {
  it('bootstrap CEO from the seed can log in and must change password + enrol MFA', async () => {
    const r = await loginEmployee('ceo', process.env.TEST_CEO_PASSWORD);
    expect(r.status).toBe(200);
    expect(r.body.data.mustChangePassword).toBe(true);
    expect(r.body.data.mfaEnrollmentRequired).toBe(true);
    const blocked = await as({ token: r.body.data.accessToken }).get('/api/v1/employees');
    expect(blocked.status).toBe(403);
  });

  it('rejects a wrong password with a generic error and never returns hashes', async () => {
    const r = await loginEmployee(t.csa.username, 'wrong-password-123');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    const me = await as(t.csa).get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).not.toMatch(/password_hash|mfa_secret/);
  });

  it('locks the account after repeated failures', async () => {
    const u = await makeStaff('CASHIER');
    for (let i = 0; i < 5; i++) await loginEmployee(u.username, 'not-the-password');
    const r = await loginEmployee(u.username, PASSWORD);
    expect(r.status).toBe(423);
    expect(r.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('a customer cannot log in through the employee endpoint', async () => {
    const r = await loginEmployee('C0000001', PASSWORD);
    expect(r.status).toBe(401);
  });
});

describe('MFA', () => {
  it('Manager must enrol MFA before using the API, then logs in with a TOTP code', async () => {
    const username = uniq('mgr');
    await createStaff({ username, fullName: 'MFA Manager', role: 'MANAGER', designation: 'Manager', password: PASSWORD, mustChange: false });
    const first = await loginEmployee(username);
    expect(first.body.data.mfaEnrollmentRequired).toBe(true);
    const tok = { token: first.body.data.accessToken };
    expect((await as(tok).get('/api/v1/employees')).body.error.code).toBe('MFA_REQUIRED');

    const setup = await as(tok).post('/api/v1/auth/mfa/setup');
    const secret = setup.body.data.secret as string;
    expect((await as(tok).post('/api/v1/auth/mfa/enable', { code: '000000' })).status).toBe(400);
    expect((await as(tok).post('/api/v1/auth/mfa/enable', { code: totp(secret) })).status).toBe(200);
    expect((await as(tok).get('/api/v1/employees')).status).toBe(200);

    const second = await loginEmployee(username);
    expect(second.body.data.mfaRequired).toBe(true);
    expect(second.body.data.accessToken).toBeUndefined();
    const bad = await api().post('/api/v1/auth/mfa/verify').send({ mfaToken: second.body.data.mfaToken, code: '123456' });
    expect(bad.status).toBe(401);
    const good = await api().post('/api/v1/auth/mfa/verify').send({ mfaToken: second.body.data.mfaToken, code: totp(secret) });
    expect(good.status).toBe(200);
    expect(good.body.data.accessToken).toBeTruthy();
  });
});

describe('refresh token rotation', () => {
  it('rotates, requires CSRF, and revokes the family when an old token is replayed', async () => {
    const login = await loginEmployee(t.csa.username);
    const cookies = cookiesOf(login);
    const rt = cookieValue(cookies, 'sc_rt_admin')!;
    const csrf = cookieValue(cookies, 'sc_csrf')!;
    expect(rt).toBeTruthy();
    expect(cookies.find((c) => c.startsWith('sc_rt_admin='))).toMatch(/HttpOnly/i);

    const noCsrf = await api().post('/api/v1/auth/refresh').set('Cookie', [`sc_rt_admin=${rt}`, `sc_csrf=${csrf}`]).send({ audience: 'admin' });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('CSRF_TOKEN_INVALID');

    const r1 = await api().post('/api/v1/auth/refresh').set('Cookie', [`sc_rt_admin=${rt}`, `sc_csrf=${csrf}`]).set('X-CSRF-Token', csrf).send({ audience: 'admin' });
    expect(r1.status).toBe(200);
    const rt2 = cookieValue(cookiesOf(r1), 'sc_rt_admin')!;
    expect(rt2).not.toBe(rt);

    // replay of the already-rotated token → reuse detected → whole family revoked
    const replay = await api().post('/api/v1/auth/refresh').set('Cookie', [`sc_rt_admin=${rt}`, `sc_csrf=${csrf}`]).set('X-CSRF-Token', csrf).send({ audience: 'admin' });
    expect(replay.status).toBe(401);
    const after = await api().post('/api/v1/auth/refresh').set('Cookie', [`sc_rt_admin=${rt2}`, `sc_csrf=${csrf}`]).set('X-CSRF-Token', csrf).send({ audience: 'admin' });
    expect(after.status).toBe(401);
    // the access token of the revoked session no longer works either
    expect((await as({ token: r1.body.data.accessToken }).get('/api/v1/auth/me')).status).toBe(401);
  });

  it('logout revokes the session immediately', async () => {
    const login = await loginEmployee(t.csa.username);
    const cookies = cookiesOf(login);
    const rt = cookieValue(cookies, 'sc_rt_admin')!;
    const csrf = cookieValue(cookies, 'sc_csrf')!;
    const token = login.body.data.accessToken;
    expect((await as({ token }).get('/api/v1/auth/me')).status).toBe(200);
    const out = await api().post('/api/v1/auth/logout').set('Cookie', [`sc_rt_admin=${rt}`, `sc_csrf=${csrf}`]).set('X-CSRF-Token', csrf).send({ audience: 'admin' });
    expect(out.status).toBe(200);
    expect((await as({ token }).get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('password storage', () => {
  it('stores only argon2id hashes', async () => {
    const u = await prisma.users.findUniqueOrThrow({ where: { username: t.csa.username } });
    expect(u.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(u.password_hash).not.toContain(PASSWORD);
  });

  it('change-password enforces the policy and revokes other sessions', async () => {
    const u = await makeStaff('CASHIER');
    const other = await loginEmployee(u.username);
    const weak = await as(u).post('/api/v1/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    const ok = await as(u).post('/api/v1/auth/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-New9` });
    expect(ok.status).toBe(200);
    expect((await as({ token: other.body.data.accessToken }).get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('customer login and signup OTP', () => {
  it('supports mobile-first self-signup (Mobile -> OTP -> Details) and 2-step OTP login with resend', async () => {
    const mobile = '9876543210';

    // 1. Customer enters mobile number and requests SMS OTP
    const { result: reqOtp, otp: signupOtp } = await captureSmsOtp(() =>
      api().post('/api/v1/auth/customer/signup/request-otp').send({ mobile }),
    );
    expect(reqOtp.status).toBe(200);
    expect(reqOtp.body.data.sent).toBe(true);
    const signupOtpToken = reqOtp.body.data.otpToken as string;
    expect(signupOtpToken).toBeTruthy();

    // 2. Wrong OTP fails; valid OTP returns a signupToken
    const badSignupOtp = await api().post('/api/v1/auth/customer/signup/verify-otp').send({
      otpToken: signupOtpToken,
      code: signupOtp === '000000' ? '111111' : '000000',
    });
    expect(badSignupOtp.status).toBe(400);
    expect(badSignupOtp.body.error.code).toBe('CODE_INVALID_OR_EXPIRED');

    const goodSignupOtp = await api().post('/api/v1/auth/customer/signup/verify-otp').send({ otpToken: signupOtpToken, code: signupOtp });
    expect(goodSignupOtp.status).toBe(200);
    const signupToken = goodSignupOtp.body.data.signupToken as string;
    expect(signupToken).toBeTruthy();

    // 3. Customer fills further details + password to create customer and portal login
    const completeBody = {
      signupToken,
      fullName: 'Test Self Customer',
      dateOfBirth: '1994-05-12',
      gender: 'FEMALE',
      email: 'self@example.invalid',
      address: { line1: '42 MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
      password: PASSWORD,
    };
    const completed = await api().post('/api/v1/auth/customer/signup/complete').send(completeBody);
    expect(completed.status).toBe(201);
    expect(completed.body.data.registered).toBe(true);
    const custNo = completed.body.data.customerNo as string;
    expect(custNo).toMatch(/^C\d{7}$/);

    // Reusing signupToken is rejected
    expect((await api().post('/api/v1/auth/customer/signup/complete').send(completeBody)).status).toBe(401);

    // 4. Customer login requires OTP verification before issuing tokens
    const { result: step1, otp: loginOtp1 } = await captureSmsOtp(() =>
      api().post('/api/v1/auth/customer/login').send({ username: custNo, password: PASSWORD }),
    );
    expect(step1.status).toBe(200);
    expect(step1.body.data.otpRequired).toBe(true);
    expect(step1.body.data.accessToken).toBeUndefined();
    const otpToken = step1.body.data.otpToken as string;
    expect(otpToken).toBeTruthy();

    // Wrong OTP fails
    const badLoginOtp = await api().post('/api/v1/auth/customer/login/verify-otp').send({ otpToken, code: loginOtp1 === '000000' ? '111111' : '000000' });
    expect(badLoginOtp.status).toBe(400);
    expect(badLoginOtp.body.error.code).toBe('CODE_INVALID_OR_EXPIRED');

    // Resend invalidates previous OTP and sends a new one
    const { result: resent, otp: loginOtp2 } = await captureSmsOtp(() =>
      api().post('/api/v1/auth/customer/login/resend-otp').send({ otpToken }),
    );
    expect(resent.status).toBe(200);
    expect(resent.body.data.sent).toBe(true);
    if (loginOtp2 !== loginOtp1) {
      expect((await api().post('/api/v1/auth/customer/login/verify-otp').send({ otpToken, code: loginOtp1 })).status).toBe(400);
    }

    // Valid OTP issues access token and customer refresh cookie
    const verified = await api().post('/api/v1/auth/customer/login/verify-otp').send({ otpToken, code: loginOtp2 });
    expect(verified.status).toBe(200);
    expect(verified.body.data.accessToken).toBeTruthy();
    expect(cookieValue(cookiesOf(verified), 'sc_rt_customer')).toBeTruthy();

    const me = await as({ token: verified.body.data.accessToken }).get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.customer.customerNo).toBe(custNo);
  });
});
