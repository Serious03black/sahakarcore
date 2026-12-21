import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import type { AuthContext } from '../../middleware/auth';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { D } from '../../shared/money';
import { currentPeriod } from '../referrals/referrals.service';

/**
 * Sales teams: a team is the set of employees whose `reports_to_id` is a Sales Team Leader
 * and whose only role is SALES_EXECUTIVE. A leader manages only that team; a Manager / CEO
 * has read-only oversight (`sales_team.oversee`). Everything is enforced here, on the server.
 */

export const MEMBER_ROLE = 'SALES_EXECUTIVE';
export const MEMBER_ROLES = ['SALES_EXECUTIVE', 'TELECALLER'] as const;
export const LEADER_ROLE = 'SALES_TEAM_LEADER';

export const isLeader = (a: AuthContext) => a.roles.includes(LEADER_ROLE) && a.permissions.has('sales_team.manage');
export const canOversee = (a: AuthContext) => a.permissions.has('sales_team.oversee');

/** Employees on a leader's team (any status), only plain sales executives or telecallers. */
export const teamWhere = (leaderEmployeeId: number): Prisma.employeesWhereInput => ({
  reports_to_id: leaderEmployeeId,
  deleted_at: null,
  user: {
    user_roles: {
      some: { role: { code: { in: [...MEMBER_ROLES] } } },
      every: { role: { code: { in: [...MEMBER_ROLES] } } },
    },
  },
});

export async function teamMemberIds(leaderEmployeeId: number): Promise<number[]> {
  const rows = await prisma.employees.findMany({ where: teamWhere(leaderEmployeeId), select: { id: true } });
  return rows.map((r) => r.id);
}

/** Returns the team member or throws 404 (never reveals employees outside the team). */
export async function getTeamMember(leaderEmployeeId: number, employeeId: number) {
  const e = await prisma.employees.findFirst({ where: { id: employeeId, ...teamWhere(leaderEmployeeId) }, include: { user: true } });
  if (!e) throw notFound('TEAM_MEMBER_NOT_FOUND');
  return e;
}

export async function assertIsLeaderEmployee(employeeId: number) {
  const e = await prisma.employees.findFirst({
    where: { id: employeeId, deleted_at: null, user: { user_roles: { some: { role: { code: LEADER_ROLE } } } } },
    select: { id: true, full_name: true, employee_code: true },
  });
  if (!e) throw notFound('TEAM_LEADER_NOT_FOUND');
  return e;
}

/**
 * Which team's leader the caller may look at.
 *  - Leader: their own team (a leaderId for another team is refused).
 *  - Sales executive: the team they report to.
 *  - Oversight (Manager / CEO): any leader, `leaderId` is required.
 */
export async function resolveLeaderFor(a: AuthContext, leaderId?: number): Promise<number | null> {
  if (isLeader(a)) {
    if (leaderId && leaderId !== a.employeeId) throw forbidden('NOT_YOUR_TEAM');
    return a.employeeId!;
  }
  if (canOversee(a)) {
    if (!leaderId) throw badRequest('LEADER_ID_REQUIRED');
    await assertIsLeaderEmployee(leaderId);
    return leaderId;
  }
  if (a.permissions.has('sales_team.view')) {
    if (leaderId) throw forbidden('NOT_YOUR_TEAM');
    const me = await prisma.employees.findUnique({ where: { id: a.employeeId! }, select: { reports_to_id: true } });
    if (!me?.reports_to_id) return null;
    const leader = await prisma.employees.findFirst({
      where: { id: me.reports_to_id, deleted_at: null, user: { user_roles: { some: { role: { code: LEADER_ROLE } } } } },
      select: { id: true },
    });
    return leader?.id ?? null;
  }
  throw forbidden('PERMISSION_DENIED');
}

export function assertNotFuturePeriod(period: string) {
  if (period > currentPeriod()) throw badRequest('PERIOD_IN_FUTURE', 'Sales cannot be recorded for a future month');
}

export interface RankRow {
  employeeId: number;
  employeeCode: string;
  fullName: string;
  customersAcquired: number;
  salesAmount: string;
  updatedAt: Date | null;
  rank: number;
  isMe: boolean;
}

/**
 * Monthly ranking for a team: highest sales first; ties on sales share a rank
 * (1, 1, 3), shown by customers acquired then name. The leader is not ranked.
 */
export async function leaderboard(leaderEmployeeId: number, period: string, meEmployeeId?: number) {
  const members = await prisma.employees.findMany({
    where: {
      ...teamWhere(leaderEmployeeId),
      // Current members, plus anyone who has figures recorded for the month.
      OR: [{ status: 'ACTIVE' }, { sales_figures: { some: { period } } }],
    },
    select: { id: true, employee_code: true, full_name: true, sales_figures: { where: { period }, select: { customers_acquired: true, sales_amount: true, updated_at: true } } },
  });
  const rows = members.map((m) => {
    const f = m.sales_figures[0];
    return {
      employeeId: m.id,
      employeeCode: m.employee_code,
      fullName: m.full_name,
      customersAcquired: f?.customers_acquired ?? 0,
      sales: D(f?.sales_amount ?? 0),
      updatedAt: f?.updated_at ?? null,
    };
  });
  rows.sort((x, y) => y.sales.comparedTo(x.sales) || y.customersAcquired - x.customersAcquired || x.fullName.localeCompare(y.fullName));
  let total = D(0);
  let customers = 0;
  const ranked: RankRow[] = rows.map((r, _i) => {
    total = total.plus(r.sales);
    customers += r.customersAcquired;
    return {
      employeeId: r.employeeId,
      employeeCode: r.employeeCode,
      fullName: r.fullName,
      customersAcquired: r.customersAcquired,
      salesAmount: r.sales.toFixed(2),
      updatedAt: r.updatedAt,
      rank: 0,
      isMe: r.employeeId === meEmployeeId,
    };
  });
  for (let i = 0; i < ranked.length; i++) {
    ranked[i].rank = i > 0 && rows[i].sales.equals(rows[i - 1].sales) ? ranked[i - 1].rank : i + 1;
  }
  const lastUpdated = rows.reduce<Date | null>((acc, r) => (r.updatedAt && (!acc || r.updatedAt > acc) ? r.updatedAt : acc), null);
  return { period, rows: ranked, totals: { salesAmount: total.toFixed(2), customersAcquired: customers, members: ranked.length }, lastUpdated };
}
