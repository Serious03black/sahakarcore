import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { prisma } from '../../database/prisma';
import { authenticate } from '../../middleware/auth';
import { authLimiter, csrfProtect, validate } from '../../middleware/common';
import { ah, ok } from '../../shared/http';
import { randomToken } from '../../shared/crypto';
import { notFound } from '../../shared/errors';
import { auditReq, audit, logEmployeeActivity } from '../audit/audit.service';
import * as svc from './auth.service';

export const authRouter = Router();

const cookieName = (aud: svc.Audience) => (aud === 'admin' ? 'sc_rt_admin' : 'sc_rt_customer');
const COOKIE_PATH = '/api/v1/auth';

function setAuthCookies(res: Response, aud: svc.Audience, refreshToken: string) {
  res.cookie(cookieName(aud), refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  });
  // Readable double-submit CSRF token for refresh / logout requests.
  res.cookie('sc_csrf', randomToken(24), { httpOnly: false, secure: env.COOKIE_SECURE, sameSite: 'strict', path: '/' });
}

const client = (req: Request) => ({ ip: req.ctx.ip, userAgent: req.ctx.userAgent });
const audienceOf = (v: unknown): svc.Audience => (v === 'customer' ? 'customer' : 'admin');

const loginBody = z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(128) });

async function handleLogin(req: Request, res: Response, aud: svc.Audience) {
  const typ = aud === 'admin' ? 'EMPLOYEE' : 'CUSTOMER';
  try {
    const result = await svc.login(aud, req.body.username, req.body.password, client(req));
    const user = await prisma.users.findFirst({
      where: { username: req.body.username, user_type: typ, deleted_at: null },
      include: { employee: { select: { id: true } }, user_roles: { select: { role: { select: { code: true } } } } },
    });
    const actorRole = user?.user_roles.map((r) => r.role.code).join(',') || undefined;
    if ('mfaRequired' in result && result.mfaRequired) {
      await audit({ actorUserId: user?.id, actorRole, action: 'AUTH_MFA_CHALLENGE', entityType: 'USER', entityId: user?.id, details: { audience: aud }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      await logEmployeeActivity({ employeeId: user?.employee?.id, activity: 'AUTH_MFA_CHALLENGE', entityType: 'USER', entityId: user?.id, ip: req.ctx.ip });
      return ok(res, { mfaRequired: true, mfaToken: result.mfaToken });
    }
    if ('otpRequired' in result && result.otpRequired) {
      await audit({ actorUserId: user?.id, actorRole, action: 'AUTH_LOGIN_OTP_SENT', entityType: 'USER', entityId: user?.id, details: { audience: aud }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      return ok(res, { otpRequired: true, otpToken: result.otpToken, maskedMobile: result.maskedMobile, maskedEmail: result.maskedEmail });
    }
    setAuthCookies(res, aud, result.refreshToken);
    await audit({ actorUserId: user?.id, actorRole, action: 'AUTH_LOGIN', entityType: 'USER', entityId: user?.id, details: { audience: aud }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
    await logEmployeeActivity({ employeeId: user?.employee?.id, activity: 'AUTH_LOGIN', entityType: 'USER', entityId: user?.id, ip: req.ctx.ip });
    return ok(res, {
      accessToken: result.accessToken,
      mfaRequired: false,
      mfaEnrollmentRequired: result.mfaEnrollmentRequired,
      mustChangePassword: result.mustChangePassword,
    });
  } catch (e: any) {
    const target = aud === 'admin'
      ? await prisma.users.findFirst({ where: { username: req.body.username, user_type: 'EMPLOYEE', deleted_at: null }, include: { employee: { select: { id: true } } } })
      : null;
    await audit({ actorUserId: target?.id, action: 'AUTH_LOGIN_FAILED', entityType: 'USER', entityId: target?.id, details: { username: req.body.username, audience: aud, reason: e?.code }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
    await logEmployeeActivity({ employeeId: target?.employee?.id, activity: 'AUTH_LOGIN_FAILED', entityType: 'USER', entityId: target?.id, ip: req.ctx.ip });
    throw e;
  }
}

authRouter.post('/employee/login', authLimiter, validate(loginBody), ah((req, res) => handleLogin(req, res, 'admin')));
authRouter.post('/customer/login', authLimiter, validate(loginBody), ah((req, res) => handleLogin(req, res, 'customer')));

authRouter.post(
  '/customer/login/verify-otp',
  authLimiter,
  validate(z.object({ otpToken: z.string().min(10), code: z.string().regex(/^\d{6}$/) })),
  ah(async (req, res) => {
    try {
      const result = await svc.verifyCustomerLoginOtp(req.body.otpToken, req.body.code, client(req));
      setAuthCookies(res, 'customer', result.refreshToken);
      await audit({ actorUserId: result.userId, action: 'AUTH_LOGIN', entityType: 'USER', entityId: result.userId, details: { audience: 'customer', otpVerified: true }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      ok(res, { accessToken: result.accessToken, otpRequired: false, mfaRequired: false, mfaEnrollmentRequired: false, mustChangePassword: result.mustChangePassword });
    } catch (e: any) {
      await audit({ action: 'AUTH_LOGIN_OTP_FAILED', entityType: 'USER', details: { audience: 'customer', reason: e?.code }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      throw e;
    }
  }),
);

authRouter.post(
  '/customer/login/resend-otp',
  authLimiter,
  validate(z.object({ otpToken: z.string().min(10) })),
  ah(async (req, res) => ok(res, await svc.resendCustomerLoginOtp(req.body.otpToken))),
);

authRouter.post(
  '/mfa/verify',
  authLimiter,
  validate(z.object({ mfaToken: z.string().min(10), code: z.string().regex(/^\d{6}$/) })),
  ah(async (req, res) => {
    try {
      const result = await svc.verifyMfaLogin(req.body.mfaToken, req.body.code, client(req));
      const user = await prisma.users.findUnique({ where: { id: result.userId }, include: { employee: { select: { id: true } }, user_roles: { select: { role: { select: { code: true } } } } } });
      const actorRole = user?.user_roles.map((r) => r.role.code).join(',') || undefined;
      setAuthCookies(res, 'admin', result.refreshToken);
      await audit({ actorUserId: result.userId, actorRole, action: 'AUTH_MFA_LOGIN', entityType: 'USER', entityId: result.userId, details: { audience: 'admin', mfaVerified: true }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      await logEmployeeActivity({ employeeId: user?.employee?.id, activity: 'AUTH_MFA_LOGIN', entityType: 'USER', entityId: result.userId, ip: req.ctx.ip });
      ok(res, { accessToken: result.accessToken, mfaRequired: false, mfaEnrollmentRequired: false, mustChangePassword: result.mustChangePassword });
    } catch (e: any) {
      await audit({ action: 'AUTH_MFA_FAILED', entityType: 'USER', details: { audience: 'admin', reason: e?.code }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      throw e;
    }
  }),
);

authRouter.post(
  '/refresh',
  csrfProtect,
  validate(z.object({ audience: z.enum(['admin', 'customer']) })),
  ah(async (req, res) => {
    const aud = audienceOf(req.body.audience);
    const result = await svc.refresh(req.cookies?.[cookieName(aud)], aud);
    setAuthCookies(res, aud, result.refreshToken);
    ok(res, { accessToken: result.accessToken });
  }),
);

authRouter.post(
  '/logout',
  csrfProtect,
  validate(z.object({ audience: z.enum(['admin', 'customer']) })),
  ah(async (req, res) => {
    const aud = audienceOf(req.body.audience);
    const ended = await svc.logoutByRefresh(req.cookies?.[cookieName(aud)]);
    res.clearCookie(cookieName(aud), { path: COOKIE_PATH });
    if (ended) {
      const user = await prisma.users.findUnique({ where: { id: ended.userId }, include: { employee: { select: { id: true } } } });
      await audit({ actorUserId: ended.userId, action: 'AUTH_LOGOUT', entityType: 'LOGIN_SESSION', entityId: ended.sessionId, details: { audience: aud }, ip: req.ctx.ip, userAgent: req.ctx.userAgent, requestId: req.ctx.requestId });
      await logEmployeeActivity({ employeeId: user?.employee?.id, activity: 'AUTH_LOGOUT', entityType: 'LOGIN_SESSION', entityId: ended.sessionId, ip: req.ctx.ip });
    }
    ok(res, { loggedOut: true });
  }),
);

authRouter.get('/me', authenticate, ah(async (req, res) => ok(res, await svc.me(req.auth!.userId))));

authRouter.post(
  '/change-password',
  authenticate,
  validate(z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(1).max(128) })),
  ah(async (req, res) => {
    await svc.changePassword(req.auth!.userId, req.auth!.sessionId, req.body.currentPassword, req.body.newPassword);
    await auditReq(req, 'AUTH_PASSWORD_CHANGED', 'USER', req.auth!.userId);
    ok(res, { changed: true });
  }),
);

authRouter.post('/mfa/setup', authenticate, ah(async (req, res) => ok(res, await svc.setupMfa(req.auth!.userId))));
authRouter.post(
  '/mfa/enable',
  authenticate,
  validate(z.object({ code: z.string().regex(/^\d{6}$/) })),
  ah(async (req, res) => {
    await svc.enableMfa(req.auth!.userId, req.auth!.sessionId, req.body.code);
    await auditReq(req, 'AUTH_MFA_ENABLED', 'USER', req.auth!.userId);
    ok(res, { enabled: true });
  }),
);

authRouter.put(
  '/language',
  authenticate,
  validate(z.object({ language: z.enum(['en', 'mr']) })),
  ah(async (req, res) => {
    await prisma.users.update({ where: { id: req.auth!.userId }, data: { preferred_language: req.body.language } });
    ok(res, { language: req.body.language });
  }),
);

authRouter.get(
  '/sessions',
  authenticate,
  ah(async (req, res) => {
    const sessions = await prisma.login_sessions.findMany({
      where: { user_id: req.auth!.userId, revoked_at: null },
      orderBy: { last_seen_at: 'desc' },
      select: { id: true, audience: true, ip_address: true, user_agent: true, created_at: true, last_seen_at: true, session_uuid: true },
    });
    ok(res, sessions.map(({ session_uuid, ...s }) => ({ ...s, current: session_uuid === req.auth!.sessionUuid })));
  }),
);

authRouter.delete(
  '/sessions/:id',
  authenticate,
  ah(async (req, res) => {
    const s = await prisma.login_sessions.findFirst({ where: { id: Number(req.params.id), user_id: req.auth!.userId } });
    if (!s) throw notFound();
    await svc.revokeSession(s.id, 'USER_REVOKED');
    await auditReq(req, 'AUTH_SESSION_REVOKED', 'LOGIN_SESSION', s.id);
    ok(res, { revoked: true });
  }),
);

// ---- customer self-service signup, activation and password reset (public, rate limited)
const customerNo = z.string().trim().min(3).max(20);
const mobile10 = z.string().trim().regex(/^\d{10}$/, 'INVALID_MOBILE');
const signupDetailsBody = z.object({
  signupToken: z.string().min(10),
  fullName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
  email: z.string().trim().email().max(160).optional().or(z.literal('').transform(() => undefined)),
  occupation: z.string().trim().max(80).optional().or(z.literal('').transform(() => undefined)),
  referralCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,12}$/, 'REFERRAL_CODE_INVALID').optional().or(z.literal('').transform(() => undefined)),
  address: z.object({
    line1: z.string().trim().min(3).max(160),
    line2: z.string().trim().max(160).optional().or(z.literal('').transform(() => undefined)),
    city: z.string().trim().min(2).max(80),
    district: z.string().trim().max(80).optional().or(z.literal('').transform(() => undefined)),
    state: z.string().trim().min(2).max(80).default('Maharashtra'),
    pincode: z.string().trim().regex(/^\d{6}$/),
  }),
  password: z.string().min(1).max(128),
});

authRouter.post(
  '/customer/signup/request-otp',
  authLimiter,
  validate(z.object({ mobile: mobile10 })),
  ah(async (req, res) => ok(res, await svc.requestMobileSignupOtp(req.body.mobile))),
);
authRouter.post(
  '/customer/signup/verify-otp',
  authLimiter,
  validate(z.object({ otpToken: z.string().min(10), code: z.string().regex(/^\d{6}$/) })),
  ah(async (req, res) => ok(res, await svc.verifyMobileSignupOtp(req.body.otpToken, req.body.code))),
);
authRouter.post(
  '/customer/signup/complete',
  authLimiter,
  validate(signupDetailsBody),
  ah(async (req, res) => {
    const { signupToken, ...details } = req.body as z.infer<typeof signupDetailsBody>;
    const r = await svc.completeMobileSignup(signupToken, details);
    await audit({ actorUserId: r.userId, action: 'CUSTOMER_SELF_REGISTERED', entityType: 'CUSTOMER', entityId: r.customerId, details: { customerNo: r.customerNo }, ip: req.ctx.ip, requestId: req.ctx.requestId });
    ok(res, { registered: true, customerNo: r.customerNo }, 201);
  }),
);
authRouter.post(
  '/customer/activate',
  authLimiter,
  validate(z.object({ customerNo, code: z.string().regex(/^\d{6}$/), newPassword: z.string().min(1).max(128) })),
  ah(async (req, res) => {
    await svc.activateCustomer(req.body.customerNo, req.body.code, req.body.newPassword);
    await audit({ action: 'CUSTOMER_PORTAL_ACTIVATED', entityType: 'CUSTOMER', entityId: req.body.customerNo, ip: req.ctx.ip, requestId: req.ctx.requestId });
    ok(res, { activated: true });
  }),
);
authRouter.post(
  '/customer/forgot-password',
  authLimiter,
  validate(z.object({ customerNo, mobile: mobile10 })),
  ah(async (req, res) => {
    await svc.requestCustomerReset(req.body.customerNo, req.body.mobile);
    ok(res, { message: 'IF_ACCOUNT_EXISTS_CODE_SENT' });
  }),
);
authRouter.post(
  '/customer/reset-password',
  authLimiter,
  validate(z.object({ customerNo, code: z.string().regex(/^\d{6}$/), newPassword: z.string().min(1).max(128) })),
  ah(async (req, res) => {
    await svc.resetCustomerPassword(req.body.customerNo, req.body.code, req.body.newPassword);
    await audit({ action: 'CUSTOMER_PASSWORD_RESET', entityType: 'CUSTOMER', entityId: req.body.customerNo, ip: req.ctx.ip, requestId: req.ctx.requestId });
    ok(res, { reset: true });
  }),
);
