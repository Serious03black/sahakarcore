import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff, type AuthContext } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, ok, paged, pageArgs, paginationQuery, orderBy } from '../../shared/http';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { decryptString, encryptString } from '../../shared/crypto';
import { nextValue } from '../../shared/sequences';
import { generateTempPassword, hashPassword, revokeAllSessions } from '../auth/auth.service';
import { auditReq } from '../audit/audit.service';
import { dateOnly } from '../../shared/dates';

export const employeesRouter = Router();
employeesRouter.use(...staff);

async function actorRank(a: AuthContext) {
  const roles = await prisma.roles.findMany({ where: { code: { in: a.roles } } });
  return Math.max(0, ...roles.map((r) => r.rank));
}

/** Actor must outrank every role being assigned (Manager cannot create / assign CEO or Manager). */
async function assertCanAssign(a: AuthContext, roleCodes: string[]) {
  const roles = await prisma.roles.findMany({ where: { code: { in: roleCodes } } });
  if (roles.length !== roleCodes.length) throw badRequest('UNKNOWN_ROLE');
  if (roles.some((r) => r.code === 'CUSTOMER')) throw badRequest('CUSTOMER_ROLE_NOT_ASSIGNABLE');
  const rank = await actorRank(a);
  if (roles.some((r) => r.rank >= rank)) throw forbidden('ROLE_ABOVE_ACTOR', 'You may only assign roles below your own');
  return roles;
}

/** Actor must outrank the target employee's current roles. */
async function assertCanManage(a: AuthContext, targetUserId: number) {
  if (targetUserId === a.userId) throw forbidden('CANNOT_MANAGE_SELF');
  const target = await prisma.user_roles.findMany({ where: { user_id: targetUserId }, include: { role: true } });
  const rank = await actorRank(a);
  if (target.some((ur) => ur.role.rank >= rank)) throw forbidden('TARGET_ABOVE_ACTOR', 'You cannot manage this employee');
}

const employeeInclude = {
  user: { select: { id: true, username: true, email: true, mobile: true, status: true, mfa_enabled: true, must_change_password: true, last_login_at: true, user_roles: { select: { role: { select: { code: true, name: true, rank: true } } } } } },
  branch: { select: { id: true, code: true, name: true } },
  reports_to: { select: { id: true, full_name: true } },
  profile: true,
} satisfies Prisma.employeesInclude;

const shape = (e: Prisma.employeesGetPayload<{ include: typeof employeeInclude }>) => {
  const { staff_password_enc: _omitEnc, ...rest } = e;
  return {
    ...rest,
    roles: e.user.user_roles.map((r) => r.role.code),
  };
};

function credentialTargetScope(a: AuthContext) {
  if (a.roles.includes('SUPER_ADMIN')) return { roles: ['MANAGER', 'CASHIER'], maxTargetRank: 99 };
  if (a.roles.includes('MANAGER')) return { roles: ['CASHIER'], maxTargetRank: 79 };
  throw forbidden('CREDENTIALS_ACCESS_DENIED', 'Only CEO or Manager can view staff credentials');
}

employeesRouter.get(
  '/',
  requirePermission('employees.read'),
  validate(paginationQuery.extend({ role: z.string().optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'EXITED']).optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.employeesWhereInput = {
      deleted_at: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.role ? { user: { user_roles: { some: { role: { code: q.role } } } } } : {}),
      ...(q.search ? { OR: [{ full_name: { contains: q.search } }, { employee_code: { contains: q.search } }, { user: { username: { contains: q.search } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.employees.findMany({ where, include: employeeInclude, ...pageArgs(q), orderBy: orderBy(q, ['id', 'full_name', 'employee_code', 'created_at']) }),
      prisma.employees.count({ where }),
    ]);
    paged(res, items.map(shape), total, q);
  }),
);

employeesRouter.get('/roles', requirePermission('employees.read'), ah(async (_req, res) => ok(res, await prisma.roles.findMany({ where: { code: { not: 'CUSTOMER' } }, orderBy: { rank: 'desc' } }))));
employeesRouter.get(
  '/permissions',
  requirePermission('employees.read'),
  ah(async (_req, res) => ok(res, await prisma.permissions.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }], include: { role_permissions: { include: { role: { select: { code: true } } } } } }))),
);

employeesRouter.get(
  '/activity',
  requirePermission('employees.activity'),
  validate(paginationQuery.extend({ employeeId: z.coerce.number().int().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where = q.employeeId ? { employee_id: q.employeeId } : {};
    const [items, total] = await Promise.all([
      prisma.employee_activity_logs.findMany({ where, include: { employee: { select: { full_name: true, employee_code: true } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.employee_activity_logs.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

employeesRouter.get(
  '/credentials',
  requirePermission('employees.read'),
  validate(paginationQuery.extend({ role: z.string().optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'EXITED']).optional() }), 'query'),
  ah(async (req, res) => {
    const scope = credentialTargetScope(req.auth!);
    const q = req.query as any;
    const roleFilters: Prisma.User_rolesListRelationFilter[] = [
      { some: { role: { code: { in: scope.roles } } } },
      { every: { role: { rank: { lte: scope.maxTargetRank } } } },
    ];
    if (q.role) {
      if (!scope.roles.includes(q.role)) throw forbidden('CREDENTIALS_ACCESS_DENIED', 'You cannot view credentials for this role');
      roleFilters.push({ some: { role: { code: q.role } } });
    }
    const where: Prisma.employeesWhereInput = {
      deleted_at: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ full_name: { contains: q.search } }, { employee_code: { contains: q.search } }, { user: { username: { contains: q.search } } }] } : {}),
      user: { AND: roleFilters.map((rf) => ({ user_roles: rf })) },
    };
    const [items, total] = await Promise.all([
      prisma.employees.findMany({ where, include: employeeInclude, ...pageArgs(q), orderBy: orderBy(q, ['id', 'full_name', 'employee_code', 'created_at']) }),
      prisma.employees.count({ where }),
    ]);
    paged(
      res,
      items.map((e) => ({
        id: e.id,
        employee_code: e.employee_code,
        full_name: e.full_name,
        designation: e.designation,
        status: e.status,
        branch: e.branch,
        roles: e.user.user_roles.map((r) => r.role.code),
        username: e.user.username,
        email: e.user.email,
        mobile: e.user.mobile,
        mfaEnabled: e.user.mfa_enabled,
        mustChangePassword: e.user.must_change_password,
        lastLoginAt: e.user.last_login_at,
        passwordAvailable: Boolean(e.staff_password_enc),
      })),
      total,
      q,
    );
  }),
);

employeesRouter.post(
  '/credentials/:id/reveal',
  requirePermission('employees.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const scope = credentialTargetScope(req.auth!);
    const emp = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null }, include: employeeInclude });
    if (!emp) throw notFound('EMPLOYEE_NOT_FOUND');
    const targetRoles = emp.user.user_roles.map((r) => r.role);
    const inScope =
      targetRoles.some((r) => scope.roles.includes(r.code)) &&
      targetRoles.every((r) => r.rank <= scope.maxTargetRank);
    if (!inScope) throw forbidden('CREDENTIALS_ACCESS_DENIED', 'You cannot view credentials for this role');
    if (!emp.staff_password_enc) {
      throw conflict('CREDENTIAL_NOT_CAPTURED', 'Password was not yet recorded in the credential vault. Reset password first.');
    }
    const password = decryptString(emp.staff_password_enc);
    await auditReq(req, 'STAFF_CREDENTIAL_VIEWED', 'EMPLOYEE', emp.id, {
      username: emp.user.username,
      roles: targetRoles.map((r) => r.code),
    });
    ok(res, {
      id: emp.id,
      employeeCode: emp.employee_code,
      fullName: emp.full_name,
      username: emp.user.username,
      roles: targetRoles.map((r) => r.code),
      password,
      mfaEnabled: emp.user.mfa_enabled,
      mustChangePassword: emp.user.must_change_password,
    });
  }),
);

employeesRouter.get(
  '/:id',
  requirePermission('employees.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const e = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null }, include: { ...employeeInclude, permission_overrides: { include: { permission: true } } } });
    if (!e) throw notFound('EMPLOYEE_NOT_FOUND');
    ok(res, { ...shape(e), permission_overrides: e.permission_overrides });
  }),
);

const createBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().min(4).max(60).regex(/^[a-z0-9._-]+$/i),
  email: z.string().trim().email().max(160).optional().or(z.literal('').transform(() => undefined)),
  mobile: z.string().trim().regex(/^\d{10}$/),
  designation: z.string().trim().max(80).optional(),
  branchId: z.coerce.number().int().positive(),
  reportsToId: z.coerce.number().int().positive().optional(),
  roleCodes: z.array(z.string()).min(1).max(3),
  joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(),
  address: z.string().trim().max(255).optional(),
});

employeesRouter.post(
  '/',
  requirePermission('employees.create'),
  validate(createBody),
  ah(async (req, res) => {
    const b = req.body as z.infer<typeof createBody>;
    const roles = await assertCanAssign(req.auth!, b.roleCodes);
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    const emp = await prisma.$transaction(async (tx) => {
      const user = await tx.users.create({
        data: {
          username: b.username.toLowerCase(),
          email: b.email,
          mobile: b.mobile,
          password_hash: passwordHash,
          user_type: 'EMPLOYEE',
          must_change_password: true,
          user_roles: { create: roles.map((r) => ({ role_id: r.id, assigned_by: req.auth!.userId })) },
        },
      });
      const code = `EMP${String(await nextValue(tx, 'EMPLOYEE')).padStart(4, '0')}`;
      return tx.employees.create({
        data: {
          user_id: user.id,
          employee_code: code,
          full_name: b.fullName,
          designation: b.designation,
          branch_id: b.branchId,
          reports_to_id: b.reportsToId,
          joined_on: b.joinedOn ? dateOnly(b.joinedOn) : null,
          staff_password_enc: encryptString(tempPassword),
          created_by: req.auth!.userId,
          profile: { create: { date_of_birth: b.dateOfBirth ? dateOnly(b.dateOfBirth) : null, gender: b.gender, address: b.address } },
        },
        include: employeeInclude,
      });
    });
    await auditReq(req, 'EMPLOYEE_CREATED', 'EMPLOYEE', emp.id, { username: b.username, roles: b.roleCodes });
    // The temporary password is returned exactly once and must be changed at first login.
    ok(res, { employee: shape(emp), temporaryPassword: tempPassword }, 201);
  }),
);

const updateBody = createBody.omit({ username: true }).partial();

employeesRouter.patch(
  '/:id',
  requirePermission('employees.update'),
  validate(idParam, 'params'),
  validate(updateBody),
  ah(async (req, res) => {
    const b = req.body as z.infer<typeof updateBody>;
    const emp = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null } });
    if (!emp) throw notFound('EMPLOYEE_NOT_FOUND');
    await assertCanManage(req.auth!, emp.user_id);
    const roles = b.roleCodes ? await assertCanAssign(req.auth!, b.roleCodes) : null;
    const updated = await prisma.$transaction(async (tx) => {
      if (roles) {
        await tx.user_roles.deleteMany({ where: { user_id: emp.user_id } });
        await tx.user_roles.createMany({ data: roles.map((r) => ({ user_id: emp.user_id, role_id: r.id, assigned_by: req.auth!.userId })) });
      }
      await tx.users.update({ where: { id: emp.user_id }, data: { email: b.email, mobile: b.mobile } });
      return tx.employees.update({
        where: { id: emp.id },
        data: {
          full_name: b.fullName,
          designation: b.designation,
          branch_id: b.branchId,
          reports_to_id: b.reportsToId,
          joined_on: b.joinedOn ? dateOnly(b.joinedOn) : undefined,
          profile: {
            upsert: {
              create: { date_of_birth: b.dateOfBirth ? dateOnly(b.dateOfBirth) : null, gender: b.gender, address: b.address },
              update: { date_of_birth: b.dateOfBirth ? dateOnly(b.dateOfBirth) : undefined, gender: b.gender, address: b.address },
            },
          },
        },
        include: employeeInclude,
      });
    });
    if (roles) await revokeAllSessions(emp.user_id, 'ROLES_CHANGED');
    await auditReq(req, 'EMPLOYEE_UPDATED', 'EMPLOYEE', emp.id, b);
    ok(res, shape(updated));
  }),
);

employeesRouter.post(
  '/:id/reset-password',
  requirePermission('employees.reset_password'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const emp = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null } });
    if (!emp) throw notFound('EMPLOYEE_NOT_FOUND');
    await assertCanManage(req.auth!, emp.user_id);
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    await prisma.$transaction([
      prisma.users.update({
        where: { id: emp.user_id },
        data: { password_hash: passwordHash, must_change_password: true, failed_login_count: 0, locked_until: null },
      }),
      prisma.employees.update({
        where: { id: emp.id },
        data: { staff_password_enc: encryptString(tempPassword) },
      }),
    ]);
    await revokeAllSessions(emp.user_id, 'PASSWORD_RESET_BY_ADMIN');
    await auditReq(req, 'EMPLOYEE_PASSWORD_RESET', 'EMPLOYEE', emp.id);
    ok(res, { temporaryPassword: tempPassword });
  }),
);

employeesRouter.post(
  '/:id/reset-mfa',
  requirePermission('employees.reset_password'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const emp = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null } });
    if (!emp) throw notFound('EMPLOYEE_NOT_FOUND');
    await assertCanManage(req.auth!, emp.user_id);
    await prisma.users.update({ where: { id: emp.user_id }, data: { mfa_enabled: false, mfa_secret_enc: null } });
    await revokeAllSessions(emp.user_id, 'MFA_RESET_BY_ADMIN');
    await auditReq(req, 'EMPLOYEE_MFA_RESET', 'EMPLOYEE', emp.id);
    ok(res, { reset: true });
  }),
);

employeesRouter.post(
  '/:id/status',
  requirePermission('employees.update'),
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'EXITED']), reason: z.string().trim().min(3).max(255) })),
  ah(async (req, res) => {
    const emp = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null } });
    if (!emp) throw notFound('EMPLOYEE_NOT_FOUND');
    await assertCanManage(req.auth!, emp.user_id);
    const updated = await prisma.employees.update({ where: { id: emp.id }, data: { status: req.body.status } });
    await prisma.users.update({ where: { id: emp.user_id }, data: { status: req.body.status === 'ACTIVE' ? 'ACTIVE' : 'DISABLED' } });
    if (req.body.status !== 'ACTIVE') await revokeAllSessions(emp.user_id, `EMPLOYEE_${req.body.status}`);
    await auditReq(req, 'EMPLOYEE_STATUS_CHANGED', 'EMPLOYEE', emp.id, req.body);
    ok(res, updated);
  }),
);

employeesRouter.put(
  '/:id/permissions',
  requirePermission('employees.permissions'),
  validate(idParam, 'params'),
  validate(z.object({ overrides: z.array(z.object({ permissionCode: z.string(), effect: z.enum(['GRANT', 'DENY']) })).max(100) })),
  ah(async (req, res) => {
    const emp = await prisma.employees.findFirst({ where: { id: Number(req.params.id), deleted_at: null } });
    if (!emp) throw notFound('EMPLOYEE_NOT_FOUND');
    await assertCanManage(req.auth!, emp.user_id);
    const overrides = req.body.overrides as { permissionCode: string; effect: 'GRANT' | 'DENY' }[];
    // No privilege escalation: you can only grant what you hold yourself.
    for (const o of overrides) {
      if (o.effect === 'GRANT' && !req.auth!.permissions.has(o.permissionCode)) throw forbidden('CANNOT_GRANT_UNHELD_PERMISSION', o.permissionCode);
      if (o.permissionCode === 'customer.self') throw badRequest('INVALID_PERMISSION');
    }
    const perms = await prisma.permissions.findMany({ where: { code: { in: overrides.map((o) => o.permissionCode) } } });
    if (perms.length !== new Set(overrides.map((o) => o.permissionCode)).size) throw badRequest('UNKNOWN_PERMISSION');
    await prisma.$transaction([
      prisma.employee_permissions.deleteMany({ where: { employee_id: emp.id } }),
      prisma.employee_permissions.createMany({
        data: overrides.map((o) => ({ employee_id: emp.id, permission_id: perms.find((p) => p.code === o.permissionCode)!.id, effect: o.effect, granted_by: req.auth!.userId })),
      }),
    ]);
    await auditReq(req, 'EMPLOYEE_PERMISSIONS_CHANGED', 'EMPLOYEE', emp.id, overrides);
    ok(res, { updated: overrides.length });
  }),
);
