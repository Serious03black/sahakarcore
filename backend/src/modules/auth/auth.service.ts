import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { prisma, type Tx } from '../../database/prisma';
import { badRequest, conflict, forbidden, unauthorized, AppError } from '../../shared/errors';
import { decryptString, encryptString, maskEmail, maskMobile, randomDigits, randomToken, safeEqual, sha256, uuid } from '../../shared/crypto';
import { ageOn, businessDate, dateOnly } from '../../shared/dates';
import { nextValue } from '../../shared/sequences';
import { getNumberSetting } from '../../shared/settings';
import { generateSecret, otpauthUrl, verifyTotp } from '../../shared/totp';
import { isMfaRequiredFor, resolvePermissions } from '../../middleware/auth';
import { sendSecretMessage } from '../notifications/notification.service';
import { ensureReferralCode, linkReferrer } from '../referrals/referrals.service';

export type Audience = 'admin' | 'customer';
export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (pw: string) => argon2.hash(pw, ARGON_OPTS);
export const verifyPassword = (hash: string, pw: string) => argon2.verify(hash, pw).catch(() => false);

// A dummy hash so that unknown usernames take as long as wrong passwords (no user enumeration by timing).
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword(randomToken(16)));

export async function validatePasswordPolicy(pw: string) {
  const minLen = await getNumberSetting('security.password_min_length', 10);
  if (pw.length < minLen || pw.length > 128) throw badRequest('PASSWORD_POLICY', `Password must be ${minLen}-128 characters`);
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw badRequest('PASSWORD_POLICY', 'Password must contain letters and digits');
}

/** Temporary passwords issued by managers: readable, policy compliant, single use (must change). */
export function generateTempPassword(): string {
  return `Tmp-${randomToken(6)}${randomDigits(2)}`;
}

function signAccess(userId: number, sessionUuid: string, typ: 'EMPLOYEE' | 'CUSTOMER') {
  return jwt.sign({ sub: String(userId), sid: sessionUuid, typ }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
    issuer: 'sahakarcore',
  });
}

async function issueRefresh(userId: number, sessionId: number, familyId: string) {
  const raw = randomToken(48);
  const row = await prisma.refresh_tokens.create({
    data: {
      user_id: userId,
      session_id: sessionId,
      token_hash: sha256(raw),
      family_id: familyId,
      expires_at: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    },
  });
  return { raw, row };
}

export interface LoginTokens {
  accessToken: string;
  refreshToken: string;
  sessionUuid: string;
}

async function createSession(userId: number, typ: 'EMPLOYEE' | 'CUSTOMER', audience: Audience, mfaVerified: boolean, client: ClientInfo): Promise<LoginTokens> {
  const session = await prisma.login_sessions.create({
    data: {
      session_uuid: uuid(),
      user_id: userId,
      audience,
      ip_address: client.ip?.slice(0, 45),
      user_agent: client.userAgent?.slice(0, 255),
      mfa_verified: mfaVerified,
    },
  });
  const { raw } = await issueRefresh(userId, session.id, uuid());
  await prisma.users.update({ where: { id: userId }, data: { last_login_at: new Date(), failed_login_count: 0, locked_until: null } });
  return { accessToken: signAccess(userId, session.session_uuid, typ), refreshToken: raw, sessionUuid: session.session_uuid };
}

async function checkCredentials(user: { id: number; password_hash: string; locked_until: Date | null; failed_login_count: number } | null, password: string) {
  if (!user) {
    await verifyPassword(await getDummyHash(), password);
    throw unauthorized('INVALID_CREDENTIALS');
  }
  if (user.locked_until && user.locked_until > new Date()) throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked');
  if (!(await verifyPassword(user.password_hash, password))) {
    const max = await getNumberSetting('security.max_failed_logins', 5);
    const mins = await getNumberSetting('security.lockout_minutes', 15);
    const failed = user.failed_login_count + 1;
    await prisma.users.update({
      where: { id: user.id },
      data: { failed_login_count: failed, locked_until: failed >= max ? new Date(Date.now() + mins * 60_000) : null },
    });
    throw unauthorized('INVALID_CREDENTIALS');
  }
}

export type LoginResult =
  | ({ mfaRequired: false; otpRequired?: false; mfaEnrollmentRequired: boolean; mustChangePassword: boolean } & LoginTokens)
  | { mfaRequired: true; mfaToken: string }
  | { otpRequired: true; otpToken: string; maskedMobile: string | null; maskedEmail: string | null };

export async function login(audience: Audience, username: string, password: string, client: ClientInfo): Promise<LoginResult> {
  const typ = audience === 'admin' ? 'EMPLOYEE' : 'CUSTOMER';
  const user = await prisma.users.findFirst({
    where: { username, user_type: typ, deleted_at: null },
    include: { employee: true, customer: true },
  });
  await checkCredentials(user, password);
  const u = user!;
  if (u.status === 'PENDING_ACTIVATION') throw forbidden('ACCOUNT_NOT_ACTIVATED');
  if (u.status !== 'ACTIVE') throw forbidden('ACCOUNT_DISABLED');
  if (u.employee && u.employee.status !== 'ACTIVE') throw forbidden('ACCOUNT_DISABLED');

  if (audience === 'customer') {
    await issueCustomerCode(u.id, 'LOGIN_OTP');
    const otpToken = jwt.sign({ sub: String(u.id), aud: 'customer', purpose: 'login_otp' }, env.JWT_MFA_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
    return {
      otpRequired: true,
      otpToken,
      maskedMobile: u.mobile ? maskMobile(u.mobile) : null,
      maskedEmail: u.email ? maskEmail(u.email) : null,
    };
  }

  if (u.mfa_enabled) {
    const mfaToken = jwt.sign({ sub: String(u.id), aud: audience, purpose: 'mfa' }, env.JWT_MFA_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
    return { mfaRequired: true, mfaToken };
  }
  const { roles } = await resolvePermissions(u.id, u.employee?.id);
  const enrollment = typ === 'EMPLOYEE' && (await isMfaRequiredFor(roles));
  const tokens = await createSession(u.id, typ, audience, false, client);
  return { mfaRequired: false, mfaEnrollmentRequired: enrollment, mustChangePassword: u.must_change_password, ...tokens };
}

function verifyScopedToken(token: string, expectedPurpose: string, errCode: string): { sub: string; aud: Audience; purpose: string } {
  let payload: { sub: string; aud: Audience; purpose: string };
  try {
    payload = jwt.verify(token, env.JWT_MFA_SECRET, { algorithms: ['HS256'] }) as typeof payload;
  } catch {
    throw unauthorized(errCode);
  }
  if (payload.purpose !== expectedPurpose) throw unauthorized(errCode);
  return payload;
}

export async function verifyCustomerLoginOtp(otpToken: string, code: string, client: ClientInfo) {
  const payload = verifyScopedToken(otpToken, 'login_otp', 'OTP_TOKEN_INVALID');
  if (payload.aud !== 'customer') throw unauthorized('OTP_TOKEN_INVALID');
  const user = await prisma.users.findFirst({ where: { id: Number(payload.sub), user_type: 'CUSTOMER', status: 'ACTIVE', deleted_at: null } });
  if (!user) throw unauthorized('OTP_TOKEN_INVALID');
  if (user.locked_until && user.locked_until > new Date()) throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked');
  try {
    await consumeCode(user.id, 'LOGIN_OTP', code);
  } catch (err) {
    const max = await getNumberSetting('security.max_failed_logins', 5);
    const mins = await getNumberSetting('security.lockout_minutes', 15);
    const failed = user.failed_login_count + 1;
    await prisma.users.update({
      where: { id: user.id },
      data: { failed_login_count: failed, locked_until: failed >= max ? new Date(Date.now() + mins * 60_000) : null },
    });
    throw err;
  }
  const tokens = await createSession(user.id, 'CUSTOMER', 'customer', true, client);
  return { userId: user.id, mfaRequired: false as const, mfaEnrollmentRequired: false, mustChangePassword: user.must_change_password, ...tokens };
}

export async function resendCustomerLoginOtp(otpToken: string) {
  const payload = verifyScopedToken(otpToken, 'login_otp', 'OTP_TOKEN_INVALID');
  if (payload.aud !== 'customer') throw unauthorized('OTP_TOKEN_INVALID');
  const user = await prisma.users.findFirst({ where: { id: Number(payload.sub), user_type: 'CUSTOMER', status: 'ACTIVE', deleted_at: null } });
  if (!user) throw unauthorized('OTP_TOKEN_INVALID');
  if (user.locked_until && user.locked_until > new Date()) throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked');
  await issueCustomerCode(user.id, 'LOGIN_OTP');
  return { sent: true, maskedMobile: user.mobile ? maskMobile(user.mobile) : null, maskedEmail: user.email ? maskEmail(user.email) : null };
}

export async function verifyMfaLogin(mfaToken: string, code: string, client: ClientInfo) {
  let payload: { sub: string; aud: Audience; purpose: string };
  try {
    payload = jwt.verify(mfaToken, env.JWT_MFA_SECRET, { algorithms: ['HS256'] }) as typeof payload;
  } catch {
    throw unauthorized('MFA_TOKEN_INVALID');
  }
  if (payload.purpose !== 'mfa') throw unauthorized('MFA_TOKEN_INVALID');
  const user = await prisma.users.findUnique({ where: { id: Number(payload.sub) } });
  if (!user || !user.mfa_enabled || !user.mfa_secret_enc || user.status !== 'ACTIVE') throw unauthorized('MFA_TOKEN_INVALID');
  if (user.locked_until && user.locked_until > new Date()) throw new AppError(423, 'ACCOUNT_LOCKED');
  if (!verifyTotp(decryptString(user.mfa_secret_enc), code)) {
    const max = await getNumberSetting('security.max_failed_logins', 5);
    const failed = user.failed_login_count + 1;
    await prisma.users.update({
      where: { id: user.id },
      data: { failed_login_count: failed, locked_until: failed >= max ? new Date(Date.now() + 15 * 60_000) : null },
    });
    throw unauthorized('MFA_CODE_INVALID');
  }
  const tokens = await createSession(user.id, user.user_type, payload.aud, true, client);
  return { userId: user.id, mfaRequired: false as const, mfaEnrollmentRequired: false, mustChangePassword: user.must_change_password, ...tokens };
}

/** Starts MFA enrolment: stores an encrypted pending secret and returns it once for the authenticator app. */
export async function setupMfa(userId: number) {
  const user = await prisma.users.findUniqueOrThrow({ where: { id: userId } });
  if (user.mfa_enabled) throw badRequest('MFA_ALREADY_ENABLED');
  const secret = generateSecret();
  await prisma.users.update({ where: { id: userId }, data: { mfa_secret_enc: encryptString(secret) } });
  return { secret, otpauthUrl: otpauthUrl(secret, user.username, 'SahakarCore') };
}

export async function enableMfa(userId: number, sessionId: number, code: string) {
  const user = await prisma.users.findUniqueOrThrow({ where: { id: userId } });
  if (user.mfa_enabled) throw badRequest('MFA_ALREADY_ENABLED');
  if (!user.mfa_secret_enc) throw badRequest('MFA_SETUP_REQUIRED');
  if (!verifyTotp(decryptString(user.mfa_secret_enc), code)) throw badRequest('MFA_CODE_INVALID');
  await prisma.$transaction([
    prisma.users.update({ where: { id: userId }, data: { mfa_enabled: true } }),
    prisma.login_sessions.update({ where: { id: sessionId }, data: { mfa_verified: true } }),
  ]);
}

/** Refresh-token rotation with reuse detection: replaying a used token revokes the whole family. */
export async function refresh(raw: string | undefined, audience: Audience) {
  if (!raw) throw unauthorized('REFRESH_TOKEN_MISSING');
  const token = await prisma.refresh_tokens.findUnique({ where: { token_hash: sha256(raw) }, include: { session: true, user: true } });
  if (!token || token.session.audience !== audience) throw unauthorized('REFRESH_TOKEN_INVALID');
  if (token.used_at || token.revoked_at) {
    await revokeSession(token.session_id, 'REFRESH_TOKEN_REUSE');
    throw unauthorized('REFRESH_TOKEN_REUSED');
  }
  if (token.expires_at < new Date() || token.session.revoked_at) throw unauthorized('REFRESH_TOKEN_EXPIRED');
  if (token.user.status !== 'ACTIVE' || token.user.deleted_at) throw unauthorized('ACCOUNT_DISABLED');

  // Mark used atomically; a concurrent refresh with the same token loses the race.
  const claimed = await prisma.refresh_tokens.updateMany({ where: { id: token.id, used_at: null }, data: { used_at: new Date() } });
  if (claimed.count !== 1) {
    await revokeSession(token.session_id, 'REFRESH_TOKEN_REUSE');
    throw unauthorized('REFRESH_TOKEN_REUSED');
  }
  const next = await issueRefresh(token.user_id, token.session_id, token.family_id);
  await prisma.refresh_tokens.update({ where: { id: token.id }, data: { replaced_by_id: next.row.id } });
  return {
    accessToken: signAccess(token.user_id, token.session.session_uuid, token.user.user_type),
    refreshToken: next.raw,
  };
}

export async function revokeSession(sessionId: number, reason: string) {
  await prisma.$transaction([
    prisma.login_sessions.updateMany({ where: { id: sessionId, revoked_at: null }, data: { revoked_at: new Date(), revoke_reason: reason } }),
    prisma.refresh_tokens.updateMany({ where: { session_id: sessionId, revoked_at: null }, data: { revoked_at: new Date() } }),
  ]);
}

export async function revokeAllSessions(userId: number, reason: string, exceptSessionId?: number) {
  const sessions = await prisma.login_sessions.findMany({ where: { user_id: userId, revoked_at: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
  for (const s of sessions) await revokeSession(s.id, reason);
}

export async function logoutByRefresh(raw: string | undefined) {
  if (!raw) return null;
  const token = await prisma.refresh_tokens.findUnique({ where: { token_hash: sha256(raw) } });
  if (!token) return null;
  await revokeSession(token.session_id, 'LOGOUT');
  return { userId: token.user_id, sessionId: token.session_id };
}

export async function changePassword(userId: number, sessionId: number, current: string, next: string) {
  const user = await prisma.users.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(user.password_hash, current))) throw badRequest('CURRENT_PASSWORD_INVALID');
  if (current === next) throw badRequest('PASSWORD_REUSE');
  await validatePasswordPolicy(next);
  const hash = await hashPassword(next);
  await prisma.$transaction(async (tx) => {
    await tx.users.update({
      where: { id: userId },
      data: { password_hash: hash, must_change_password: false, password_changed_at: new Date() },
    });
    if (user.user_type === 'EMPLOYEE') {
      await tx.employees.updateMany({ where: { user_id: userId }, data: { staff_password_enc: encryptString(next) } });
    } else if (user.user_type === 'CUSTOMER') {
      const cust = await tx.customers.findUnique({ where: { user_id: userId }, select: { id: true } });
      if (cust) {
        const apps = await tx.account_applications.findMany({ where: { customer_id: cust.id }, select: { id: true, product_params: true } });
        for (const a of apps) {
          if (!a.product_params || !a.product_params.includes('portalTempPasswordEnc')) continue;
          const p = JSON.parse(a.product_params) as Record<string, unknown>;
          delete p.portalTempPasswordEnc;
          await tx.account_applications.update({ where: { id: a.id }, data: { product_params: JSON.stringify(p) } });
        }
      }
    }
  });
  await revokeAllSessions(userId, 'PASSWORD_CHANGED', sessionId);
}

// ------------------------------------------------------------------ customer activation / signup / reset

export type CustomerCodePurpose = 'ACTIVATION' | 'RESET' | 'LOGIN_OTP';

const codeHash = (userId: number, purpose: string, code: string) => sha256(`${userId}:${purpose}:${code}`);

const CODE_TTL_MS: Record<CustomerCodePurpose, number> = {
  ACTIVATION: 72 * 3600_000,
  RESET: 15 * 60_000,
  LOGIN_OTP: 5 * 60_000,
};

const CODE_EVENT: Record<CustomerCodePurpose, string> = {
  ACTIVATION: 'ACCOUNT_ACTIVATION_CODE',
  RESET: 'PASSWORD_RESET_CODE',
  LOGIN_OTP: 'LOGIN_OTP_CODE',
};

/** Ensures a customer has an active portal user with a one-time temporary password (must change on first login). */
export async function ensureCustomerPortalUser(tx: Tx, customerId: number): Promise<{ userId: number; created: boolean; tempPassword: string | null }> {
  const c = await tx.customers.findUniqueOrThrow({ where: { id: customerId } });
  if (c.user_id) {
    const existing = await tx.users.findUnique({ where: { id: c.user_id } });
    if (existing && existing.status === 'PENDING_ACTIVATION') {
      const tempPassword = generateTempPassword();
      await tx.users.update({
        where: { id: existing.id },
        data: {
          password_hash: await hashPassword(tempPassword),
          status: 'ACTIVE',
          must_change_password: true,
        },
      });
      return { userId: existing.id, created: true, tempPassword };
    }
    return { userId: c.user_id, created: false, tempPassword: null };
  }
  const role = await tx.roles.findUniqueOrThrow({ where: { code: 'CUSTOMER' } });
  const tempPassword = generateTempPassword();
  const user = await tx.users.create({
    data: {
      username: c.customer_no,
      email: c.email,
      mobile: c.mobile,
      password_hash: await hashPassword(tempPassword),
      user_type: 'CUSTOMER',
      status: 'ACTIVE',
      must_change_password: true,
      user_roles: { create: { role_id: role.id } },
    },
  });
  await tx.customers.update({ where: { id: customerId }, data: { user_id: user.id } });
  return { userId: user.id, created: true, tempPassword };
}

/** Issues a one-time code and sends it to the customer's registered contacts. Returns the code only for tests/internal callers. */
export async function issueCustomerCode(userId: number, purpose: CustomerCodePurpose) {
  const user = await prisma.users.findUniqueOrThrow({ where: { id: userId }, include: { customer: true } });
  const code = randomDigits(6);
  const ttl = CODE_TTL_MS[purpose];
  await prisma.$transaction([
    prisma.password_reset_tokens.deleteMany({ where: { user_id: userId, purpose } }),
    prisma.password_reset_tokens.create({
      data: { user_id: userId, purpose, token_hash: codeHash(userId, purpose, code), expires_at: new Date(Date.now() + ttl) },
    }),
  ]);
  await sendSecretMessage(
    { mobile: user.mobile, email: user.email, lang: user.preferred_language },
    CODE_EVENT[purpose],
    { code, customerNo: user.customer?.customer_no ?? user.username },
  );
  return code;
}

async function consumeCode(userId: number, purpose: CustomerCodePurpose, code: string) {
  const tokens = await prisma.password_reset_tokens.findMany({
    where: { user_id: userId, purpose, used_at: null, expires_at: { gt: new Date() } },
    orderBy: { id: 'desc' },
    take: 1,
  });
  const t = tokens[0];
  if (!t || t.attempts >= 5) throw badRequest('CODE_INVALID_OR_EXPIRED');
  if (t.token_hash !== codeHash(userId, purpose, code)) {
    await prisma.password_reset_tokens.update({ where: { id: t.id }, data: { attempts: { increment: 1 } } });
    throw badRequest('CODE_INVALID_OR_EXPIRED');
  }
  await prisma.password_reset_tokens.update({ where: { id: t.id }, data: { used_at: new Date() } });
}

async function findCustomerUser(customerNo: string) {
  const c = await prisma.customers.findFirst({ where: { customer_no: customerNo.trim().toUpperCase(), deleted_at: null }, include: { user: true } });
  return c?.user ?? null;
}

export async function requestMobileSignupOtp(mobile: string) {
  const code = randomDigits(6);
  const jti = uuid();
  const codeHashVal = sha256(`${mobile}:${code}:${jti}`);
  await prisma.mobile_otp_challenges.deleteMany({ where: { expires_at: { lt: new Date() } } });
  await prisma.mobile_otp_challenges.create({
    data: {
      challenge_uuid: jti,
      mobile,
      purpose: 'SIGNUP_MOBILE',
      code_hash: codeHashVal,
      expires_at: new Date(Date.now() + 5 * 60_000),
    },
  });
  const otpToken = jwt.sign({ mobile, jti, purpose: 'signup_mobile_otp' }, env.JWT_MFA_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
  await sendSecretMessage({ mobile }, 'SIGNUP_OTP_CODE', { code });
  return { sent: true as const, otpToken, maskedMobile: maskMobile(mobile) };
}

export async function verifyMobileSignupOtp(otpToken: string, code: string) {
  let payload: { mobile: string; jti: string; purpose: string };
  try {
    payload = jwt.verify(otpToken, env.JWT_MFA_SECRET, { algorithms: ['HS256'] }) as typeof payload;
  } catch {
    throw badRequest('CODE_INVALID_OR_EXPIRED');
  }
  if (payload.purpose !== 'signup_mobile_otp' || !payload.jti) throw badRequest('CODE_INVALID_OR_EXPIRED');

  const ch = await prisma.mobile_otp_challenges.findUnique({ where: { challenge_uuid: payload.jti } });
  if (!ch || ch.purpose !== 'SIGNUP_MOBILE' || ch.verified_at || ch.completed_at || ch.expires_at <= new Date() || ch.attempts >= 5) {
    throw badRequest('CODE_INVALID_OR_EXPIRED');
  }
  const expected = sha256(`${ch.mobile}:${code}:${ch.challenge_uuid}`);
  if (!safeEqual(ch.code_hash, expected)) {
    await prisma.mobile_otp_challenges.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
    throw badRequest('CODE_INVALID_OR_EXPIRED');
  }
  await prisma.mobile_otp_challenges.update({
    where: { id: ch.id },
    data: { verified_at: new Date(), expires_at: new Date(Date.now() + 15 * 60_000) },
  });
  const signupToken = jwt.sign({ mobile: ch.mobile, jti: ch.challenge_uuid, purpose: 'signup_mobile_complete' }, env.JWT_MFA_SECRET, { algorithm: 'HS256', expiresIn: '15m' });
  return { verified: true as const, signupToken, mobile: ch.mobile };
}

export interface MobileSignupDetails {
  fullName: string;
  dateOfBirth: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  email?: string;
  occupation?: string;
  referralCode?: string;
  address: { line1: string; line2?: string; city: string; district?: string; state: string; pincode: string };
  password: string;
}

export async function completeMobileSignup(signupToken: string, input: MobileSignupDetails) {
  let payload: { mobile: string; jti: string; purpose: string };
  try {
    payload = jwt.verify(signupToken, env.JWT_MFA_SECRET, { algorithms: ['HS256'] }) as typeof payload;
  } catch {
    throw unauthorized('SIGNUP_TOKEN_INVALID');
  }
  if (payload.purpose !== 'signup_mobile_complete' || !payload.jti) throw unauthorized('SIGNUP_TOKEN_INVALID');

  const ch = await prisma.mobile_otp_challenges.findUnique({ where: { challenge_uuid: payload.jti } });
  if (!ch || !ch.verified_at || ch.completed_at || ch.expires_at <= new Date()) throw unauthorized('SIGNUP_TOKEN_INVALID');

  const dob = dateOnly(input.dateOfBirth);
  if (dob > businessDate() || ageOn(dob, businessDate()) > 120) throw conflict('INVALID_DATE_OF_BIRTH');
  await validatePasswordPolicy(input.password);
  const passwordHash = await hashPassword(input.password);

  const created = await prisma.$transaction(async (tx) => {
    const claimed = await tx.mobile_otp_challenges.updateMany({
      where: { id: ch.id, completed_at: null, verified_at: { not: null } },
      data: { completed_at: new Date() },
    });
    if (claimed.count !== 1) throw unauthorized('SIGNUP_TOKEN_INVALID');

    const branch = await tx.branches.findFirstOrThrow({ where: { is_active: true }, orderBy: { id: 'asc' } });
    const role = await tx.roles.findUniqueOrThrow({ where: { code: 'CUSTOMER' } });
    const customerNo = `C${String(await nextValue(tx, 'CUSTOMER')).padStart(7, '0')}`;
    const user = await tx.users.create({
      data: {
        username: customerNo,
        email: input.email,
        mobile: ch.mobile,
        password_hash: passwordHash,
        user_type: 'CUSTOMER',
        status: 'ACTIVE',
        password_changed_at: new Date(),
        must_change_password: false,
        user_roles: { create: { role_id: role.id } },
      },
    });
    const customer = await tx.customers.create({
      data: {
        customer_no: customerNo,
        user_id: user.id,
        branch_id: branch.id,
        full_name: input.fullName,
        date_of_birth: dob,
        gender: input.gender,
        mobile: ch.mobile,
        email: input.email,
        occupation: input.occupation,
        status: 'REGISTERED',
        kyc_status: 'PENDING',
        created_by: user.id,
        addresses: {
          create: {
            address_type: 'PERMANENT',
            line1: input.address.line1,
            line2: input.address.line2,
            city: input.address.city,
            district: input.address.district,
            state: input.address.state,
            pincode: input.address.pincode,
            is_primary: true,
          },
        },
      },
    });
    if (input.referralCode) await linkReferrer(tx, customer.id, input.referralCode);
    await ensureReferralCode(customer.id, tx);
    return { customerNo, customerId: customer.id, userId: user.id };
  });

  return { registered: true as const, ...created };
}

export async function activateCustomer(customerNo: string, code: string, newPassword: string) {
  const user = await findCustomerUser(customerNo);
  if (!user || user.status !== 'PENDING_ACTIVATION') throw badRequest('CODE_INVALID_OR_EXPIRED');
  await validatePasswordPolicy(newPassword);
  await consumeCode(user.id, 'ACTIVATION', code);
  await prisma.users.update({
    where: { id: user.id },
    data: { password_hash: await hashPassword(newPassword), status: 'ACTIVE', password_changed_at: new Date(), must_change_password: false },
  });
}

export async function requestCustomerReset(customerNo: string, mobile: string) {
  const user = await findCustomerUser(customerNo);
  // Same response whether or not the customer exists (prevents enumeration).
  if (!user || user.status !== 'ACTIVE' || user.mobile !== mobile) return;
  await issueCustomerCode(user.id, 'RESET');
}

export async function resetCustomerPassword(customerNo: string, code: string, newPassword: string) {
  const user = await findCustomerUser(customerNo);
  if (!user || user.status !== 'ACTIVE') throw badRequest('CODE_INVALID_OR_EXPIRED');
  await validatePasswordPolicy(newPassword);
  await consumeCode(user.id, 'RESET', code);
  await prisma.users.update({
    where: { id: user.id },
    data: { password_hash: await hashPassword(newPassword), password_changed_at: new Date(), failed_login_count: 0, locked_until: null },
  });
  await revokeAllSessions(user.id, 'PASSWORD_RESET');
}

export async function me(userId: number) {
  const user = await prisma.users.findUniqueOrThrow({
    where: { id: userId },
    include: { employee: { include: { branch: true } }, customer: true },
  });
  const { roles, permissions } = await resolvePermissions(user.id, user.employee?.id);
  return {
    id: user.id,
    username: user.username,
    userType: user.user_type,
    email: user.email,
    mobile: user.mobile,
    preferredLanguage: user.preferred_language,
    mfaEnabled: user.mfa_enabled,
    mfaRequired: user.user_type === 'EMPLOYEE' && (await isMfaRequiredFor(roles)),
    mustChangePassword: user.must_change_password,
    roles,
    permissions: [...permissions].sort(),
    employee: user.employee
      ? { id: user.employee.id, code: user.employee.employee_code, fullName: user.employee.full_name, designation: user.employee.designation, branch: user.employee.branch.name }
      : null,
    customer: user.customer ? { id: user.customer.id, customerNo: user.customer.customer_no, fullName: user.customer.full_name } : null,
  };
}
