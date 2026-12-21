import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idParam, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { addDays, dateOnly } from '../../shared/dates';
import { revokeSession } from '../auth/auth.service';
import { auditReq, verifyChain } from './audit.service';

export const auditRouter = Router();
auditRouter.use(...staff, requirePermission('audit.read'));

const requireCeo = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth?.roles.includes('SUPER_ADMIN')) return next(forbidden('CEO_ONLY', 'Only the CEO can access this log'));
  next();
};

const LOGIN_ACTIONS = [
  'AUTH_LOGIN',
  'AUTH_LOGIN_FAILED',
  'AUTH_MFA_CHALLENGE',
  'AUTH_MFA_LOGIN',
  'AUTH_MFA_FAILED',
  'AUTH_MFA_ENABLED',
  'AUTH_LOGIN_OTP_SENT',
  'AUTH_LOGIN_OTP_FAILED',
  'AUTH_LOGOUT',
  'AUTH_PASSWORD_CHANGED',
  'AUTH_SESSION_REVOKED',
  'SESSION_REVOKED_BY_CEO',
  'STAFF_CREDENTIAL_VIEWED',
  'USER_PASSWORD_SET_CLI',
  'EMPLOYEE_PASSWORD_RESET',
  'EMPLOYEE_MFA_RESET',
  'SALES_MEMBER_PASSWORD_RESET',
];

auditRouter.get(
  '/',
  validate(paginationQuery.extend({ action: z.string().optional(), entityType: z.string().optional(), entityId: z.string().optional(), actorUserId: z.coerce.number().int().optional(), from: dateString.optional(), to: dateString.optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.audit_logsWhereInput = {
      ...(q.action ? { action: { contains: q.action } } : {}),
      ...(q.entityType ? { entity_type: q.entityType } : {}),
      ...(q.entityId ? { entity_id: q.entityId } : {}),
      ...(q.actorUserId ? { actor_user_id: q.actorUserId } : {}),
      ...(q.from || q.to ? { created_at: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lt: addDays(dateOnly(q.to), 1) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.audit_logs.findMany({ where, include: { actor: { select: { username: true, employee: { select: { full_name: true } } } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.audit_logs.count({ where }),
    ]);
    paged(res, items.map((a) => ({ ...a, details: a.details ? JSON.parse(a.details) : null })), total, q);
  }),
);

auditRouter.get('/verify-chain', ah(async (_req, res) => ok(res, await verifyChain())));

auditRouter.get('/document-access', validate(paginationQuery, 'query'), ah(async (req, res) => {
  const q = req.query as any;
  const [items, total] = await Promise.all([
    prisma.document_access_logs.findMany({ include: { user: { select: { username: true } }, document: { select: { doc_type: true, customer_id: true } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
    prisma.document_access_logs.count(),
  ]);
  paged(res, items, total, q);
}));

/** CEO-only view of all authentication, login failure, MFA, password, session and credential reveal events. */
auditRouter.get(
  '/logins',
  requireCeo,
  validate(paginationQuery.extend({ action: z.string().optional(), userType: z.enum(['EMPLOYEE', 'CUSTOMER']).optional(), from: dateString.optional(), to: dateString.optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.audit_logsWhereInput = {
      action: q.action ? { contains: q.action } : { in: LOGIN_ACTIONS },
      ...(q.userType ? { actor: { user_type: q.userType } } : {}),
      ...(q.search
        ? {
            OR: [
              { action: { contains: q.search } },
              { ip_address: { contains: q.search } },
              { details: { contains: q.search } },
              { actor: { username: { contains: q.search } } },
              { actor: { employee: { full_name: { contains: q.search } } } },
              { actor: { customer: { full_name: { contains: q.search } } } },
            ],
          }
        : {}),
      ...(q.from || q.to ? { created_at: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lt: addDays(dateOnly(q.to), 1) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.audit_logs.findMany({
        where,
        include: {
          actor: {
            select: {
              id: true,
              username: true,
              user_type: true,
              employee: { select: { id: true, employee_code: true, full_name: true } },
              customer: { select: { id: true, customer_no: true, full_name: true } },
              user_roles: { select: { role: { select: { code: true } } } },
            },
          },
        },
        ...pageArgs(q),
        orderBy: { id: 'desc' },
      }),
      prisma.audit_logs.count({ where }),
    ]);
    paged(
      res,
      items.map((a) => ({
        ...a,
        details: a.details ? JSON.parse(a.details) : null,
      })),
      total,
      q,
    );
  }),
);

/** CEO-only view of all active and historical login sessions across staff and customers. */
auditRouter.get(
  '/sessions',
  requireCeo,
  validate(paginationQuery.extend({ activeOnly: z.coerce.boolean().optional(), audience: z.enum(['admin', 'customer']).optional(), userType: z.enum(['EMPLOYEE', 'CUSTOMER']).optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.login_sessionsWhereInput = {
      ...(q.activeOnly ? { revoked_at: null } : {}),
      ...(q.audience ? { audience: q.audience } : {}),
      ...(q.userType ? { user: { user_type: q.userType } } : {}),
      ...(q.search
        ? {
            OR: [
              { ip_address: { contains: q.search } },
              { user: { username: { contains: q.search } } },
              { user: { employee: { full_name: { contains: q.search } } } },
              { user: { customer: { full_name: { contains: q.search } } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.login_sessions.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              user_type: true,
              status: true,
              employee: { select: { id: true, employee_code: true, full_name: true, designation: true } },
              customer: { select: { id: true, customer_no: true, full_name: true } },
              user_roles: { select: { role: { select: { code: true } } } },
            },
          },
        },
        ...pageArgs(q),
        orderBy: { id: 'desc' },
      }),
      prisma.login_sessions.count({ where }),
    ]);
    paged(
      res,
      items.map(({ session_uuid: _omit, ...s }) => ({
        ...s,
        isCurrent: s.id === req.auth!.sessionId,
        roles: s.user.user_roles.map((r) => r.role.code),
      })),
      total,
      q,
    );
  }),
);

auditRouter.post(
  '/sessions/:id/revoke',
  requireCeo,
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const s = await prisma.login_sessions.findUnique({ where: { id: Number(req.params.id) }, include: { user: { select: { username: true } } } });
    if (!s) throw notFound('SESSION_NOT_FOUND');
    if (s.id === req.auth!.sessionId) throw conflict('CANNOT_REVOKE_CURRENT_SESSION', 'Use Logout to close your active session');
    if (s.revoked_at) throw conflict('SESSION_ALREADY_REVOKED');
    await revokeSession(s.id, 'REVOKED_BY_CEO');
    await auditReq(req, 'SESSION_REVOKED_BY_CEO', 'LOGIN_SESSION', s.id, { targetUserId: s.user_id, username: s.user.username });
    ok(res, { revoked: true });
  }),
);

/** CEO-only view of all employee activity logs across departments. */
auditRouter.get(
  '/employee-activity',
  requireCeo,
  validate(paginationQuery.extend({ employeeId: z.coerce.number().int().positive().optional(), activity: z.string().optional(), from: dateString.optional(), to: dateString.optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.employee_activity_logsWhereInput = {
      ...(q.employeeId ? { employee_id: q.employeeId } : {}),
      ...(q.activity ? { activity: { contains: q.activity } } : {}),
      ...(q.search
        ? {
            OR: [
              { activity: { contains: q.search } },
              { entity_type: { contains: q.search } },
              { ip_address: { contains: q.search } },
              { employee: { full_name: { contains: q.search } } },
              { employee: { employee_code: { contains: q.search } } },
              { employee: { user: { username: { contains: q.search } } } },
            ],
          }
        : {}),
      ...(q.from || q.to ? { created_at: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lt: addDays(dateOnly(q.to), 1) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.employee_activity_logs.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              employee_code: true,
              full_name: true,
              designation: true,
              user: { select: { username: true, user_roles: { select: { role: { select: { code: true } } } } } },
            },
          },
        },
        ...pageArgs(q),
        orderBy: { id: 'desc' },
      }),
      prisma.employee_activity_logs.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);
