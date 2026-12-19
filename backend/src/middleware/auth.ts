import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { prisma } from '../database/prisma';
import { forbidden, unauthorized } from '../shared/errors';
import { getBoolSetting, getSetting } from '../shared/settings';

export interface AuthContext {
  userId: number;
  userType: 'EMPLOYEE' | 'CUSTOMER';
  sessionId: number;
  sessionUuid: string;
  roles: string[];
  permissions: Set<string>;
  mfaVerified: boolean;
  mfaRequired: boolean;
  mustChangePassword: boolean;
  employeeId?: number;
  branchId?: number;
  customerId?: number;
  username: string;
}

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  typ: 'EMPLOYEE' | 'CUSTOMER';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
      ctx: { requestId: string; ip: string; userAgent: string };
    }
  }
}

/** Resolve effective permissions = role permissions + GRANT overrides - DENY overrides. */
export async function resolvePermissions(userId: number, employeeId?: number) {
  const userRoles = await prisma.user_roles.findMany({
    where: { user_id: userId },
    include: { role: { include: { role_permissions: { include: { permission: true } } } } },
  });
  const roles = userRoles.map((ur) => ur.role.code);
  const perms = new Set<string>();
  userRoles.forEach((ur) => ur.role.role_permissions.forEach((rp) => perms.add(rp.permission.code)));
  if (employeeId) {
    const overrides = await prisma.employee_permissions.findMany({ where: { employee_id: employeeId }, include: { permission: true } });
    overrides.filter((o) => o.effect === 'GRANT').forEach((o) => perms.add(o.permission.code));
    overrides.filter((o) => o.effect === 'DENY').forEach((o) => perms.delete(o.permission.code));
  }
  return { roles, permissions: perms };
}

export async function isMfaRequiredFor(roles: string[]): Promise<boolean> {
  if (!(await getBoolSetting('security.enforce_mfa', true))) return false;
  const mfaRoles = (await getSetting('security.mfa_roles', 'SUPER_ADMIN,MANAGER')).split(',').map((s) => s.trim());
  return roles.some((r) => mfaRoles.includes(r));
}

/** Verifies the bearer access token AND that its login session is still live (revocation). */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized('AUTH_REQUIRED');
    let payload: AccessTokenPayload;
    try {
      payload = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: 'sahakarcore' }) as AccessTokenPayload;
    } catch (e: any) {
      throw unauthorized(e?.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID');
    }
    const session = await prisma.login_sessions.findUnique({
      where: { session_uuid: payload.sid },
      include: { user: { include: { employee: true, customer: true } } },
    });
    if (!session || session.revoked_at || session.user_id !== Number(payload.sub)) throw unauthorized('SESSION_REVOKED');
    const user = session.user;
    if (user.status !== 'ACTIVE' || user.deleted_at) throw unauthorized('ACCOUNT_DISABLED');
    if (user.employee && user.employee.status !== 'ACTIVE') throw unauthorized('ACCOUNT_DISABLED');

    const { roles, permissions } = await resolvePermissions(user.id, user.employee?.id);
    const mfaRequired = user.user_type === 'EMPLOYEE' && (await isMfaRequiredFor(roles));
    req.auth = {
      userId: user.id,
      userType: user.user_type,
      sessionId: session.id,
      sessionUuid: session.session_uuid,
      roles,
      permissions,
      mfaVerified: session.mfa_verified,
      mfaRequired,
      mustChangePassword: user.must_change_password,
      employeeId: user.employee?.id,
      branchId: user.employee?.branch_id,
      customerId: user.customer?.id,
      username: user.username,
    };
    // Touch session at most once a minute.
    if (Date.now() - session.last_seen_at.getTime() > 60_000) {
      prisma.login_sessions.update({ where: { id: session.id }, data: { last_seen_at: new Date() } }).catch(() => undefined);
    }
    next();
  } catch (e) {
    next(e);
  }
}

/**
 * Blocks privileged users who have not completed MFA (or must change their
 * password) from everything except the auth endpoints that let them do so.
 */
export function enforceAccountSecurity(req: Request, _res: Response, next: NextFunction) {
  const a = req.auth;
  if (!a) return next(unauthorized());
  if (a.mustChangePassword) return next(forbidden('PASSWORD_CHANGE_REQUIRED'));
  if (a.mfaRequired && !a.mfaVerified) return next(forbidden('MFA_REQUIRED'));
  next();
}

/** Require ALL listed permissions. */
export const requirePermission =
  (...codes: string[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const a = req.auth;
    if (!a) return next(unauthorized());
    if (!codes.every((c) => a.permissions.has(c))) return next(forbidden('PERMISSION_DENIED'));
    next();
  };

/** Require ANY of the listed permissions. */
export const requireAnyPermission =
  (...codes: string[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const a = req.auth;
    if (!a) return next(unauthorized());
    if (!codes.some((c) => a.permissions.has(c))) return next(forbidden('PERMISSION_DENIED'));
    next();
  };

export function requireEmployee(req: Request, _res: Response, next: NextFunction) {
  if (req.auth?.userType !== 'EMPLOYEE' || !req.auth.employeeId) return next(forbidden('EMPLOYEES_ONLY'));
  next();
}

export function requireCustomer(req: Request, _res: Response, next: NextFunction) {
  if (req.auth?.userType !== 'CUSTOMER' || !req.auth.customerId || !req.auth.permissions.has('customer.self')) {
    return next(forbidden('CUSTOMERS_ONLY'));
  }
  next();
}

export const staff = [authenticate, requireEmployee, enforceAccountSecurity];
export const customer = [authenticate, requireCustomer, enforceAccountSecurity];
