import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requireAnyPermission, requirePermission, staff, type AuthContext } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, idParam, ok, paged, pageArgs, paginationQuery, orderBy } from '../../shared/http';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { nextValue } from '../../shared/sequences';
import { encryptString } from '../../shared/crypto';
import { dateOnly, todayStr } from '../../shared/dates';
import { generateTempPassword, hashPassword, revokeAllSessions } from '../auth/auth.service';
import { auditReq } from '../audit/audit.service';
import { currentPeriod } from '../referrals/referrals.service';
import {
  LEADER_ROLE, MEMBER_ROLES, assertNotFuturePeriod, canOversee, getTeamMember, isLeader, leaderboard, resolveLeaderFor, teamMemberIds, teamWhere,
} from './sales.service';

/**
 * Sales team module:
 *  - /team/*        Sales Team Leader creates and manages the sales executives on their own team.
 *  - /performance   Leader records each member's customers acquired and sales for a month.
 *  - /leaderboard   Monthly ranking, visible to the team (and to Manager/CEO oversight).
 *  - /customers/*   Reference notes about customers a sales executive acquired.
 */
export const salesRouter = Router();
salesRouter.use(...staff);

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'INVALID_PERIOD');
/** Non-negative money as a decimal string (zero allowed: a month with no sales). */
const amountOrZero = z
  .string({ invalid_type_error: 'AMOUNT_MUST_BE_DECIMAL_STRING' })
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'INVALID_AMOUNT');
const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? undefined : v)).optional();
const auth = (req: Request) => req.auth as AuthContext;

// ------------------------------------------------------------------ team members

const memberSelect = {
  id: true,
  employee_code: true,
  full_name: true,
  designation: true,
  status: true,
  joined_on: true,
  created_at: true,
  branch: { select: { id: true, code: true, name: true } },
  user: { select: { id: true, username: true, email: true, mobile: true, status: true, last_login_at: true, must_change_password: true, user_roles: { select: { role: { select: { code: true } } } } } },
} satisfies Prisma.employeesSelect;

salesRouter.get(
  '/leaders',
  requirePermission('sales_team.oversee'),
  ah(async (_req, res) => {
    const leaders = await prisma.employees.findMany({
      where: { deleted_at: null, user: { user_roles: { some: { role: { code: LEADER_ROLE } } } } },
      select: { id: true, employee_code: true, full_name: true, status: true, branch: { select: { name: true } } },
      orderBy: { full_name: 'asc' },
    });
    const counts = await Promise.all(leaders.map((l) => prisma.employees.count({ where: { ...teamWhere(l.id), status: 'ACTIVE' } })));
    ok(res, leaders.map((l, i) => ({ ...l, activeMembers: counts[i] })));
  }),
);

salesRouter.get(
  '/team',
  requireAnyPermission('sales_team.manage', 'sales_team.oversee'),
  validate(z.object({ leaderId: z.coerce.number().int().positive().optional() }), 'query'),
  ah(async (req, res) => {
    const leaderId = (await resolveLeaderFor(auth(req), (req.query as any).leaderId))!;
    const p = currentPeriod();
    const [leader, members] = await Promise.all([
      prisma.employees.findUniqueOrThrow({ where: { id: leaderId }, select: { id: true, employee_code: true, full_name: true, branch: { select: { name: true } } } }),
      prisma.employees.findMany({
        where: teamWhere(leaderId),
        select: { ...memberSelect, sales_figures: { where: { period: p }, select: { customers_acquired: true, sales_amount: true } } },
        orderBy: [{ status: 'asc' }, { full_name: 'asc' }],
      }),
    ]);
    ok(res, {
      leader,
      period: p,
      canManage: isLeader(auth(req)) && leaderId === auth(req).employeeId,
      members: members.map(({ sales_figures, ...m }) => ({
        ...m,
        roles: m.user.user_roles.map((r) => r.role.code),
        currentMonth: { customersAcquired: sales_figures[0]?.customers_acquired ?? 0, salesAmount: (sales_figures[0]?.sales_amount ?? 0).toString() },
      })),
    });
  }),
);

const memberBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().min(4).max(60).regex(/^[a-z0-9._-]+$/i, 'INVALID_USERNAME'),
  email: z.string().trim().email().max(160).optional().or(z.literal('').transform(() => undefined)),
  mobile: z.string().trim().regex(/^\d{10}$/, 'INVALID_MOBILE'),
  designation: optText(80),
  joinedOn: dateString.optional(),
  roleCode: z.enum(MEMBER_ROLES).default('SALES_EXECUTIVE'),
});

/** Leader creates a sales executive or telecaller login on their own team, in their own branch. */
salesRouter.post(
  '/team/members',
  requirePermission('sales_team.manage'),
  validate(memberBody),
  ah(async (req, res) => {
    const a = auth(req);
    if (!isLeader(a)) throw forbidden('TEAM_LEADERS_ONLY');
    const b = req.body as z.infer<typeof memberBody>;
    const username = b.username.toLowerCase();
    if (await prisma.users.findUnique({ where: { username } })) throw conflict('USERNAME_TAKEN', 'This username is already in use');
    const role = await prisma.roles.findUniqueOrThrow({ where: { code: b.roleCode } });
    const leader = await prisma.employees.findUniqueOrThrow({ where: { id: a.employeeId! }, select: { branch_id: true } });
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    const emp = await prisma.$transaction(async (tx) => {
      const user = await tx.users.create({
        data: {
          username,
          email: b.email,
          mobile: b.mobile,
          password_hash: passwordHash,
          user_type: 'EMPLOYEE',
          must_change_password: true,
          user_roles: { create: [{ role_id: role.id, assigned_by: a.userId }] },
        },
      });
      const code = `EMP${String(await nextValue(tx, 'EMPLOYEE')).padStart(4, '0')}`;
      return tx.employees.create({
        data: {
          user_id: user.id,
          employee_code: code,
          full_name: b.fullName,
          designation: b.designation ?? (b.roleCode === 'TELECALLER' ? 'Telecaller' : 'Sales Executive'),
          branch_id: leader.branch_id,
          reports_to_id: a.employeeId!,
          joined_on: dateOnly(b.joinedOn ?? todayStr()),
          staff_password_enc: encryptString(tempPassword),
          created_by: a.userId,
          profile: { create: {} },
        },
        select: memberSelect,
      });
    });
    await auditReq(req, 'SALES_MEMBER_CREATED', 'EMPLOYEE', emp.id, { username, role: b.roleCode, reportsTo: a.employeeId });
    // Shown once; the employee must change it at first login.
    ok(res, { employee: emp, temporaryPassword: tempPassword }, 201);
  }),
);

const memberUpdate = memberBody.omit({ username: true, joinedOn: true, roleCode: true }).partial();

salesRouter.patch(
  '/team/members/:id',
  requirePermission('sales_team.manage'),
  validate(idParam, 'params'),
  validate(memberUpdate),
  ah(async (req, res) => {
    const a = auth(req);
    if (!isLeader(a)) throw forbidden('TEAM_LEADERS_ONLY');
    const m = await getTeamMember(a.employeeId!, Number(req.params.id));
    const b = req.body as z.infer<typeof memberUpdate>;
    const updated = await prisma.$transaction(async (tx) => {
      if (b.email !== undefined || b.mobile !== undefined) await tx.users.update({ where: { id: m.user_id }, data: { email: b.email, mobile: b.mobile } });
      return tx.employees.update({ where: { id: m.id }, data: { full_name: b.fullName, designation: b.designation }, select: memberSelect });
    });
    await auditReq(req, 'SALES_MEMBER_UPDATED', 'EMPLOYEE', m.id, b);
    ok(res, updated);
  }),
);

salesRouter.post(
  '/team/members/:id/status',
  requirePermission('sales_team.manage'),
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(3).max(255) })),
  ah(async (req, res) => {
    const a = auth(req);
    if (!isLeader(a)) throw forbidden('TEAM_LEADERS_ONLY');
    const m = await getTeamMember(a.employeeId!, Number(req.params.id));
    if (m.status === 'EXITED') throw badRequest('EMPLOYEE_EXITED', 'An exited employee can only be changed by a manager');
    const status = req.body.status as 'ACTIVE' | 'SUSPENDED';
    await prisma.$transaction([
      prisma.employees.update({ where: { id: m.id }, data: { status } }),
      prisma.users.update({ where: { id: m.user_id }, data: { status: status === 'ACTIVE' ? 'ACTIVE' : 'DISABLED' } }),
    ]);
    if (status !== 'ACTIVE') await revokeAllSessions(m.user_id, 'EMPLOYEE_SUSPENDED_BY_TEAM_LEADER');
    await auditReq(req, 'SALES_MEMBER_STATUS_CHANGED', 'EMPLOYEE', m.id, { from: m.status, to: status, reason: req.body.reason });
    ok(res, { id: m.id, status });
  }),
);

salesRouter.post(
  '/team/members/:id/reset-password',
  requirePermission('sales_team.manage'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const a = auth(req);
    if (!isLeader(a)) throw forbidden('TEAM_LEADERS_ONLY');
    const m = await getTeamMember(a.employeeId!, Number(req.params.id));
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    await prisma.$transaction([
      prisma.users.update({
        where: { id: m.user_id },
        data: { password_hash: passwordHash, must_change_password: true, failed_login_count: 0, locked_until: null },
      }),
      prisma.employees.update({
        where: { id: m.id },
        data: { staff_password_enc: encryptString(tempPassword) },
      }),
    ]);
    await revokeAllSessions(m.user_id, 'PASSWORD_RESET_BY_TEAM_LEADER');
    await auditReq(req, 'SALES_MEMBER_PASSWORD_RESET', 'EMPLOYEE', m.id);
    ok(res, { temporaryPassword: tempPassword });
  }),
);

// ------------------------------------------------------------------ monthly figures

salesRouter.get(
  '/performance',
  requireAnyPermission('sales_team.manage', 'sales_team.oversee'),
  validate(z.object({ period: period.optional(), leaderId: z.coerce.number().int().positive().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as { period?: string; leaderId?: number };
    const leaderId = (await resolveLeaderFor(auth(req), q.leaderId))!;
    const p = q.period ?? currentPeriod();
    const members = await prisma.employees.findMany({
      where: { ...teamWhere(leaderId), OR: [{ status: 'ACTIVE' }, { sales_figures: { some: { period: p } } }] },
      select: {
        id: true, employee_code: true, full_name: true, status: true,
        sales_figures: { where: { period: p }, include: { recorder: { select: { username: true } } } },
      },
      orderBy: { full_name: 'asc' },
    });
    ok(res, {
      period: p,
      editable: isLeader(auth(req)) && leaderId === auth(req).employeeId && p <= currentPeriod(),
      rows: members.map((m) => {
        const f = m.sales_figures[0];
        return {
          employeeId: m.id, employeeCode: m.employee_code, fullName: m.full_name, status: m.status,
          recorded: !!f,
          customersAcquired: f?.customers_acquired ?? 0,
          salesAmount: (f?.sales_amount ?? 0).toString(),
          notes: f?.notes ?? null,
          updatedAt: f?.updated_at ?? null,
          recordedBy: f?.recorder.username ?? null,
        };
      }),
    });
  }),
);

const figuresBody = z.object({
  employeeId: z.coerce.number().int().positive(),
  period,
  customersAcquired: z.coerce.number().int().min(0).max(100000),
  salesAmount: amountOrZero,
  notes: optText(255),
});

/** Leader records (or corrects) one member's figures for a month. Before/after go to the audit log. */
salesRouter.put(
  '/performance',
  requirePermission('sales_team.manage'),
  validate(figuresBody),
  ah(async (req, res) => {
    const a = auth(req);
    if (!isLeader(a)) throw forbidden('TEAM_LEADERS_ONLY');
    const b = req.body as z.infer<typeof figuresBody>;
    assertNotFuturePeriod(b.period);
    const m = await getTeamMember(a.employeeId!, b.employeeId);
    const key = { employee_id_period: { employee_id: m.id, period: b.period } };
    const before = await prisma.sales_performance.findUnique({ where: key });
    const row = await prisma.sales_performance.upsert({
      where: key,
      create: { employee_id: m.id, period: b.period, customers_acquired: b.customersAcquired, sales_amount: b.salesAmount, notes: b.notes ?? null, recorded_by: a.userId },
      update: { customers_acquired: b.customersAcquired, sales_amount: b.salesAmount, notes: b.notes ?? null, recorded_by: a.userId },
    });
    await auditReq(req, before ? 'SALES_FIGURES_UPDATED' : 'SALES_FIGURES_RECORDED', 'EMPLOYEE', m.id, {
      period: b.period,
      before: before ? { customersAcquired: before.customers_acquired, salesAmount: before.sales_amount.toString() } : null,
      after: { customersAcquired: row.customers_acquired, salesAmount: row.sales_amount.toString() },
    });
    ok(res, { ...row, sales_amount: row.sales_amount.toString() });
  }),
);

// ------------------------------------------------------------------ leaderboard

salesRouter.get(
  '/leaderboard',
  requireAnyPermission('sales_team.view', 'sales_team.oversee'),
  validate(z.object({ period: period.optional(), leaderId: z.coerce.number().int().positive().optional() }), 'query'),
  ah(async (req, res) => {
    const a = auth(req);
    const q = req.query as { period?: string; leaderId?: number };
    const p = q.period ?? currentPeriod();
    if (p > currentPeriod()) throw badRequest('PERIOD_IN_FUTURE');
    const leaderId = await resolveLeaderFor(a, q.leaderId);
    if (!leaderId) { ok(res, { period: p, team: null, rows: [], totals: { salesAmount: '0.00', customersAcquired: 0, members: 0 }, lastUpdated: null }); return; }
    const leader = await prisma.employees.findUniqueOrThrow({ where: { id: leaderId }, select: { id: true, full_name: true, employee_code: true } });
    const board = await leaderboard(leaderId, p, a.employeeId);
    ok(res, { ...board, team: { leaderId: leader.id, leaderName: leader.full_name, leaderCode: leader.employee_code } });
  }),
);

// ------------------------------------------------------------------ customer records

const PRODUCTS = ['SAVINGS', 'FD', 'RD', 'DAILY_DEPOSIT', 'CHIT_FUND', 'LOAN', 'OTHER'] as const;

interface RecordScope {
  /** null = every owner (oversight). */
  ownerIds: number[] | null;
  canWrite: boolean;
}

/**
 * Sales executive: own records. Leader: own + every team member's (current or former).
 * Oversight (Manager / CEO): read everything, change nothing.
 */
async function recordScope(a: AuthContext): Promise<RecordScope> {
  if (isLeader(a)) return { ownerIds: [a.employeeId!, ...(await teamMemberIds(a.employeeId!))], canWrite: true };
  if (a.permissions.has('sales_records.manage')) return { ownerIds: [a.employeeId!], canWrite: true };
  if (canOversee(a)) return { ownerIds: null, canWrite: false };
  throw forbidden('PERMISSION_DENIED');
}

const scopeWhere = (s: RecordScope): Prisma.sales_customer_recordsWhereInput => ({
  deleted_at: null,
  ...(s.ownerIds ? { owner_employee_id: { in: s.ownerIds } } : {}),
});

const recordInclude = {
  owner: { select: { id: true, employee_code: true, full_name: true } },
  creator: { select: { username: true } },
} satisfies Prisma.sales_customer_recordsInclude;

async function findRecord(s: RecordScope, id: number) {
  const r = await prisma.sales_customer_records.findFirst({ where: { id, ...scopeWhere(s) }, include: recordInclude });
  if (!r) throw notFound('RECORD_NOT_FOUND');
  return r;
}

const recordBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  mobile: z.string().trim().regex(/^\d{10}$/, 'INVALID_MOBILE'),
  email: z.string().trim().email().max(160).optional().or(z.literal('').transform(() => undefined)),
  address: optText(255),
  city: optText(80),
  productInterest: z.enum(PRODUCTS).optional(),
  investmentAmount: amountOrZero.optional().or(z.literal('').transform(() => undefined)),
  acquiredOn: dateString.optional().or(z.literal('').transform(() => undefined)),
  customerRef: z.string().trim().max(20).regex(/^[A-Za-z0-9-]*$/, 'INVALID_CUSTOMER_REF').optional().or(z.literal('').transform(() => undefined)),
  notes: optText(1000),
  /** Leader only: file the record under one of their team members. */
  ownerEmployeeId: z.coerce.number().int().positive().optional(),
});
const recordUpdate = recordBody.partial();

function recordData(b: Partial<z.infer<typeof recordBody>>) {
  if (b.acquiredOn && b.acquiredOn > todayStr()) throw badRequest('ACQUIRED_ON_IN_FUTURE');
  const data: Prisma.sales_customer_recordsUncheckedUpdateInput = {};
  if (b.fullName !== undefined) data.full_name = b.fullName;
  if (b.mobile !== undefined) data.mobile = b.mobile;
  if ('email' in b) data.email = b.email ?? null;
  if ('address' in b) data.address = b.address ?? null;
  if ('city' in b) data.city = b.city ?? null;
  if ('productInterest' in b) data.product_interest = b.productInterest ?? null;
  if ('investmentAmount' in b) data.investment_amount = b.investmentAmount ?? null;
  if ('acquiredOn' in b) data.acquired_on = b.acquiredOn ? dateOnly(b.acquiredOn) : null;
  if ('customerRef' in b) data.customer_ref = b.customerRef?.toUpperCase() ?? null;
  if ('notes' in b) data.notes = b.notes ?? null;
  return data;
}

async function resolveOwner(a: AuthContext, s: RecordScope, ownerEmployeeId?: number) {
  if (!ownerEmployeeId || ownerEmployeeId === a.employeeId) return a.employeeId!;
  if (!isLeader(a) || !s.ownerIds?.includes(ownerEmployeeId)) throw forbidden('OWNER_NOT_IN_TEAM');
  return ownerEmployeeId;
}

salesRouter.get(
  '/customers',
  requireAnyPermission('sales_records.manage', 'sales_team.oversee'),
  validate(paginationQuery.extend({ ownerId: z.coerce.number().int().positive().optional(), productInterest: z.enum(PRODUCTS).optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const s = await recordScope(auth(req));
    if (q.ownerId && s.ownerIds && !s.ownerIds.includes(q.ownerId)) throw forbidden('NOT_YOUR_TEAM');
    const where: Prisma.sales_customer_recordsWhereInput = {
      ...scopeWhere(s),
      ...(q.ownerId ? { owner_employee_id: q.ownerId } : {}),
      ...(q.productInterest ? { product_interest: q.productInterest } : {}),
      ...(q.search ? { OR: [{ full_name: { contains: q.search } }, { mobile: { contains: q.search } }, { city: { contains: q.search } }, { customer_ref: { contains: q.search } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.sales_customer_records.findMany({ where, include: recordInclude, ...pageArgs(q), orderBy: orderBy(q, ['id', 'full_name', 'acquired_on', 'created_at', 'updated_at']) }),
      prisma.sales_customer_records.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

salesRouter.get(
  '/customers/:id',
  requireAnyPermission('sales_records.manage', 'sales_team.oversee'),
  validate(idParam, 'params'),
  ah(async (req, res) => ok(res, await findRecord(await recordScope(auth(req)), Number(req.params.id)))),
);

salesRouter.post(
  '/customers',
  requirePermission('sales_records.manage'),
  validate(recordBody),
  ah(async (req, res) => {
    const a = auth(req);
    const s = await recordScope(a);
    const b = req.body as z.infer<typeof recordBody>;
    const owner = await resolveOwner(a, s, b.ownerEmployeeId);
    const dup = await prisma.sales_customer_records.findFirst({ where: { owner_employee_id: owner, mobile: b.mobile, deleted_at: null }, select: { id: true } });
    if (dup) throw conflict('DUPLICATE_RECORD', 'A record with this mobile number already exists', { id: dup.id });
    const created = await prisma.sales_customer_records.create({
      data: { ...(recordData(b) as Prisma.sales_customer_recordsUncheckedCreateInput), owner_employee_id: owner, full_name: b.fullName, mobile: b.mobile, created_by: a.userId },
      include: recordInclude,
    });
    await auditReq(req, 'SALES_RECORD_CREATED', 'SALES_CUSTOMER_RECORD', created.id, { owner });
    ok(res, created, 201);
  }),
);

salesRouter.patch(
  '/customers/:id',
  requirePermission('sales_records.manage'),
  validate(idParam, 'params'),
  validate(recordUpdate),
  ah(async (req, res) => {
    const a = auth(req);
    const s = await recordScope(a);
    const before = await findRecord(s, Number(req.params.id));
    const b = req.body as z.infer<typeof recordUpdate>;
    const data = recordData(b);
    if (b.ownerEmployeeId !== undefined) data.owner_employee_id = await resolveOwner(a, s, b.ownerEmployeeId);
    const updated = await prisma.sales_customer_records.update({ where: { id: before.id }, data: { ...data, updated_by: a.userId }, include: recordInclude });
    const changed = Object.keys(data);
    await auditReq(req, 'SALES_RECORD_UPDATED', 'SALES_CUSTOMER_RECORD', before.id, { fields: changed, ownerBefore: before.owner_employee_id, ownerAfter: updated.owner_employee_id });
    ok(res, updated);
  }),
);

/** Soft delete: the row stays for audit, hidden from every list. */
salesRouter.delete(
  '/customers/:id',
  requirePermission('sales_records.manage'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const a = auth(req);
    const r = await findRecord(await recordScope(a), Number(req.params.id));
    await prisma.sales_customer_records.update({ where: { id: r.id }, data: { deleted_at: new Date(), deleted_by: a.userId } });
    await auditReq(req, 'SALES_RECORD_DELETED', 'SALES_CUSTOMER_RECORD', r.id, { owner: r.owner_employee_id });
    ok(res, { deleted: true });
  }),
);
