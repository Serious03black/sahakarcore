import { describe, expect, it, beforeAll } from 'vitest';
import { as, loginEmployee, makeStaff, PASSWORD, prisma, sessionFor, team, uniq, type Actor, type Team } from './helpers';
import { hashPassword } from '../src/modules/auth/auth.service';
import { currentPeriod } from '../src/modules/referrals/referrals.service';

let t: Team;
let leader: Actor;
let leader2: Actor;
const members: { id: number; userId: number; username: string; actor?: Actor }[] = [];
let otherTeamMember: { id: number };

const mobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

async function addMember(by: Actor, name: string) {
  const username = uniq('se');
  const r = await as(by).post('/api/v1/sales/team/members', { fullName: name, username, mobile: mobile() });
  if (r.status !== 201) throw new Error(`member ${r.status} ${JSON.stringify(r.body)}`);
  return { id: r.body.data.employee.id as number, userId: r.body.data.employee.user.id as number, username, temp: r.body.data.temporaryPassword as string };
}

/** Sign in as a leader-created member (test-only: set a known password instead of the temporary one). */
async function signIn(m: { id: number; userId: number; username: string }) {
  await prisma.users.update({ where: { id: m.userId }, data: { password_hash: await hashPassword(PASSWORD), must_change_password: false } });
  return sessionFor(m.username, m.userId, m.id);
}

beforeAll(async () => {
  t = await team();
  leader = await makeStaff('SALES_TEAM_LEADER');
  leader2 = await makeStaff('SALES_TEAM_LEADER');
});

describe('sales team leader manages their own team', () => {
  it('creates sales executive logins on their team, with a one-time temporary password', async () => {
    for (const name of ['Asha Patil', 'Bhavesh More', 'Chetan Joshi']) {
      const m = await addMember(leader, name);
      expect(m.temp.length).toBeGreaterThanOrEqual(10);
      const emp = await prisma.employees.findUniqueOrThrow({ where: { id: m.id }, include: { user: { include: { user_roles: { include: { role: true } } } } } });
      expect(emp.reports_to_id).toBe(leader.employeeId);
      expect(emp.user.must_change_password).toBe(true);
      expect(emp.user.user_roles.map((r) => r.role.code)).toEqual(['SALES_EXECUTIVE']);
      expect(emp.user.password_hash).not.toContain(m.temp);
      // the temporary password works once for sign-in
      expect((await loginEmployee(m.username, m.temp)).status).toBe(200);
      members.push(m);
    }
    otherTeamMember = await addMember(leader2, 'Other Team Person');
    // the team list never returns password material
    const list = await as(leader).get('/api/v1/sales/team');
    expect(list.status).toBe(200);
    expect(list.body.data.members.map((m: any) => m.id).sort()).toEqual(members.map((m) => m.id).sort());
    expect(JSON.stringify(list.body)).not.toMatch(/password_hash|temporaryPassword/);
  });

  it('refuses duplicate usernames and anyone who is not a team leader', async () => {
    const dup = await as(leader).post('/api/v1/sales/team/members', { fullName: 'Dup User', username: members[0].username, mobile: mobile() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('USERNAME_TAKEN');
    for (const actor of [t.sales, t.manager, t.csa]) {
      expect((await as(actor).post('/api/v1/sales/team/members', { fullName: 'X Person', username: uniq('x'), mobile: mobile() })).status).toBe(403);
    }
    // a leader has no general employee administration
    expect((await as(leader).get('/api/v1/employees')).status).toBe(403);
  });

  it('can only manage plain sales executives on their own team', async () => {
    for (const id of [t.manager.employeeId, t.ceo.employeeId, t.sales.employeeId, leader2.employeeId, otherTeamMember.id, leader.employeeId]) {
      expect((await as(leader).patch(`/api/v1/sales/team/members/${id}`, { fullName: 'Hijacked' })).status, `employee ${id}`).toBe(404);
      expect((await as(leader).post(`/api/v1/sales/team/members/${id}/reset-password`)).status).toBe(404);
      expect((await as(leader).post(`/api/v1/sales/team/members/${id}/status`, { status: 'SUSPENDED', reason: 'test' })).status).toBe(404);
    }
    const ceo = await prisma.employees.findUniqueOrThrow({ where: { id: t.ceo.employeeId! } });
    expect(ceo.full_name).not.toBe('Hijacked');
    // the existing rule still holds: a Manager cannot modify the CEO
    expect((await as(t.manager).patch(`/api/v1/employees/${t.ceo.employeeId}`, { fullName: 'Changed' })).status).toBe(403);
  });

  it('edits, suspends (signing the member out), re-activates and resets passwords', async () => {
    const m = members[2];
    expect((await as(leader).patch(`/api/v1/sales/team/members/${m.id}`, { fullName: 'Chetan R Joshi', designation: 'Senior Sales Executive' })).status).toBe(200);
    const session = await signIn(m);
    expect((await as(session).get('/api/v1/sales/leaderboard')).status).toBe(200);
    expect((await as(leader).post(`/api/v1/sales/team/members/${m.id}/status`, { status: 'SUSPENDED', reason: 'on leave' })).status).toBe(200);
    expect((await as(session).get('/api/v1/sales/leaderboard')).status).not.toBe(200);
    expect((await loginEmployee(m.username)).status).not.toBe(200);
    expect((await as(leader).post(`/api/v1/sales/team/members/${m.id}/status`, { status: 'ACTIVE', reason: 'back' })).status).toBe(200);
    const reset = await as(leader).post(`/api/v1/sales/team/members/${m.id}/reset-password`);
    expect(reset.status).toBe(200);
    expect((await loginEmployee(m.username, reset.body.data.temporaryPassword)).status).toBe(200);
    expect((await prisma.users.findUniqueOrThrow({ where: { id: m.userId } })).must_change_password).toBe(true);
    const audit = await prisma.audit_logs.count({ where: { action: { in: ['SALES_MEMBER_STATUS_CHANGED', 'SALES_MEMBER_PASSWORD_RESET'] }, entity_id: String(m.id) } });
    expect(audit).toBe(3);
  });
});

describe('monthly sales figures and leaderboard', () => {
  it('only the leader records figures, only for their team, never for a future month, money as strings', async () => {
    const p = currentPeriod();
    const put = (by: Actor, employeeId: number, customersAcquired: number, salesAmount: unknown, period = p) => as(by).put('/api/v1/sales/performance', { employeeId, period, customersAcquired, salesAmount });
    expect((await put(leader, members[0].id, 5, '50000.00')).status).toBe(200);
    expect((await put(leader, members[1].id, 3, '75000.50')).status).toBe(200);
    expect((await put(leader, members[2].id, 7, '50000.00')).status).toBe(200);
    // update replaces, with before/after in the audit log
    expect((await put(leader, members[2].id, 7, '50000')).status).toBe(200);
    expect(await prisma.audit_logs.count({ where: { action: 'SALES_FIGURES_UPDATED', entity_id: String(members[2].id) } })).toBe(1);

    expect((await put(leader, members[0].id, 1, 1000.5)).status).toBe(400); // JSON number
    expect((await put(leader, members[0].id, -1, '10.00')).status).toBe(400);
    const [y, mo] = p.split('-').map(Number);
    const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    expect((await put(leader, members[0].id, 1, '10.00', next)).body.error.code).toBe('PERIOD_IN_FUTURE');
    expect((await put(leader, otherTeamMember.id, 1, '10.00')).status).toBe(404);
    expect((await put(leader, leader.employeeId!, 1, '10.00')).status).toBe(404);
    for (const actor of [t.sales, t.manager, leader2]) {
      const r = await put(actor, members[0].id, 9, '999999.00');
      expect(r.status).not.toBe(200);
    }
    const row = await prisma.sales_performance.findUniqueOrThrow({ where: { employee_id_period: { employee_id: members[0].id, period: p } } });
    expect(row.sales_amount.toFixed(2)).toBe('50000.00');
  });

  it('every team member sees the whole team ranked by sales, highest first', async () => {
    members[1].actor = await signIn(members[1]);
    const r = await as(members[1].actor).get('/api/v1/sales/leaderboard');
    expect(r.status).toBe(200);
    const rows = r.body.data.rows as any[];
    expect(rows.map((x) => x.employeeId)).toEqual([members[1].id, members[2].id, members[0].id]);
    expect(rows.map((x) => x.rank)).toEqual([1, 2, 2]); // equal sales share a rank; more customers listed first
    expect(rows.map((x) => x.salesAmount)).toEqual(['75000.50', '50000.00', '50000.00']);
    expect(rows.find((x) => x.isMe).employeeId).toBe(members[1].id);
    expect(rows.some((x) => x.employeeId === leader.employeeId)).toBe(false);
    expect(r.body.data.totals.salesAmount).toBe('175000.50');
    expect(r.body.data.team.leaderId).toBe(leader.employeeId);
    // another team's figures are not visible
    expect(rows.some((x) => x.employeeId === otherTeamMember.id)).toBe(false);
    expect((await as(members[1].actor).get(`/api/v1/sales/leaderboard?leaderId=${leader2.employeeId}`)).status).toBe(403);
    // the leader sees the same ranking; a sales executive not on any team sees an empty board
    expect((await as(leader).get('/api/v1/sales/leaderboard')).body.data.rows.map((x: any) => x.employeeId)).toEqual(rows.map((x) => x.employeeId));
    expect((await as(t.sales).get('/api/v1/sales/leaderboard')).body.data.team).toBeNull();
    // members cannot read the leader-only figures endpoint
    expect((await as(members[1].actor).get('/api/v1/sales/performance')).status).toBe(403);
    // managers oversee any team (read-only) but must say which
    expect((await as(t.manager).get('/api/v1/sales/leaderboard')).status).toBe(400);
    expect((await as(t.manager).get(`/api/v1/sales/leaderboard?leaderId=${leader.employeeId}`)).body.data.rows).toHaveLength(3);
  });
});

describe('sales customer records', () => {
  it('executives keep their own records; leaders manage the team’s; managers only read', async () => {
    const a = members[0].actor ?? (members[0].actor = await signIn(members[0]));
    const b = members[1].actor!;
    const body = { fullName: 'Sunita Kale', mobile: mobile(), city: 'Pune', productInterest: 'CHIT_FUND', investmentAmount: '25000.00', acquiredOn: '2026-01-15', notes: 'Interested in 1L chit' };
    const created = await as(a).post('/api/v1/sales/customers', body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id as number;
    expect(created.body.data.owner_employee_id).toBe(members[0].id);
    expect((await as(a).post('/api/v1/sales/customers', body)).body.error.code).toBe('DUPLICATE_RECORD');
    expect((await as(a).post('/api/v1/sales/customers', { ...body, mobile: mobile(), investmentAmount: 25000 })).status).toBe(400);
    // an executive cannot file records under someone else
    expect((await as(a).post('/api/v1/sales/customers', { ...body, mobile: mobile(), ownerEmployeeId: members[1].id })).status).toBe(403);

    // another executive on the same team cannot see or touch it
    expect((await as(b).get(`/api/v1/sales/customers/${id}`)).status).toBe(404);
    expect((await as(b).patch(`/api/v1/sales/customers/${id}`, { notes: 'x' })).status).toBe(404);
    expect((await as(b).delete(`/api/v1/sales/customers/${id}`)).status).toBe(404);
    expect((await as(b).get('/api/v1/sales/customers')).body.data.some((r: any) => r.id === id)).toBe(false);

    // the leader sees and edits it, and can file a record for a team member — not for another team
    expect((await as(leader).get('/api/v1/sales/customers')).body.data.some((r: any) => r.id === id)).toBe(true);
    expect((await as(leader).patch(`/api/v1/sales/customers/${id}`, { notes: 'Visited branch' })).status).toBe(200);
    const forB = await as(leader).post('/api/v1/sales/customers', { ...body, mobile: mobile(), ownerEmployeeId: members[1].id });
    expect(forB.status).toBe(201);
    expect(forB.body.data.owner_employee_id).toBe(members[1].id);
    expect((await as(leader).post('/api/v1/sales/customers', { ...body, mobile: mobile(), ownerEmployeeId: otherTeamMember.id })).status).toBe(403);
    expect((await as(leader2).get(`/api/v1/sales/customers/${id}`)).status).toBe(404);

    // managers read across teams but cannot change anything
    expect((await as(t.manager).get(`/api/v1/sales/customers/${id}`)).status).toBe(200);
    expect((await as(t.manager).patch(`/api/v1/sales/customers/${id}`, { notes: 'x' })).status).toBe(403);
    expect((await as(t.csa).get('/api/v1/sales/customers')).status).toBe(403);

    // edit clears optional fields; delete is soft and audited
    const cleared = await as(a).patch(`/api/v1/sales/customers/${id}`, { investmentAmount: '', city: '' });
    expect(cleared.body.data.investment_amount).toBeNull();
    expect(cleared.body.data.city).toBeNull();
    expect((await as(a).delete(`/api/v1/sales/customers/${id}`)).status).toBe(200);
    expect((await as(a).get(`/api/v1/sales/customers/${id}`)).status).toBe(404);
    const row = await prisma.sales_customer_records.findUniqueOrThrow({ where: { id } });
    expect(row.deleted_at).not.toBeNull();
    expect(row.deleted_by).toBe(members[0].userId);
    expect(await prisma.audit_logs.count({ where: { action: 'SALES_RECORD_DELETED', entity_id: String(id) } })).toBe(1);
  });

  it('a team leader sees the team’s leads; executives only their own', async () => {
    const a = members[0].actor!;
    const lead = await as(a).post('/api/v1/crm/leads', { fullName: 'Lead Person', mobile: mobile(), productInterest: 'CHIT_FUND' });
    expect(lead.status).toBe(201);
    const id = lead.body.data.id;
    expect((await as(leader).get(`/api/v1/crm/leads/${id}`)).status).toBe(200);
    expect((await as(leader2).get(`/api/v1/crm/leads/${id}`)).status).toBe(404);
    expect((await as(members[1].actor!).get(`/api/v1/crm/leads/${id}`)).status).toBe(404);
    // leads can only be assigned within the team
    expect((await as(leader).patch(`/api/v1/crm/leads/${id}`, { assignedTo: members[1].id })).status).toBe(200);
    expect((await as(leader).patch(`/api/v1/crm/leads/${id}`, { assignedTo: otherTeamMember.id })).body.error.code).toBe('ASSIGNEE_NOT_IN_TEAM');
    expect((await as(a).post('/api/v1/crm/leads', { fullName: 'Lead Two', mobile: mobile(), assignedTo: t.sales.employeeId })).body.error.code).toBe('ASSIGNEE_NOT_IN_TEAM');
  });
});
