import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { forbidden, notFound } from '../../shared/errors';
import { nextValue } from '../../shared/sequences';
import { auditReq } from '../audit/audit.service';
import { notifyUser } from '../notifications/notification.service';
import { isLeader, teamMemberIds } from '../sales/sales.service';

/** Sales leads / follow-ups and customer service requests. */
export const crmRouter = Router();
crmRouter.use(...staff);

const seesAllLeads = (req: any) => req.auth.roles.some((r: string) => ['SUPER_ADMIN', 'MANAGER'].includes(r));

/** Employees whose leads the caller may work: self, plus the team for a Sales Team Leader. */
async function leadEmployeeIds(req: any): Promise<number[]> {
  return isLeader(req.auth) ? [req.auth.employeeId, ...(await teamMemberIds(req.auth.employeeId))] : [req.auth.employeeId];
}

/** Sales executives see their own leads, a team leader also the team's; managers / CEO see all. */
async function leadScope(req: any): Promise<Prisma.leadsWhereInput> {
  if (seesAllLeads(req)) return {};
  return { OR: [{ assigned_to: { in: await leadEmployeeIds(req) } }, { created_by: req.auth.userId }] };
}

/** A lead may only be assigned within the caller's own scope (managers: anyone). */
async function assertAssignable(req: any, employeeId?: number) {
  if (!employeeId || seesAllLeads(req)) return;
  if (!(await leadEmployeeIds(req)).includes(employeeId)) throw forbidden('ASSIGNEE_NOT_IN_TEAM');
}

crmRouter.get(
  '/leads',
  requirePermission('leads.read'),
  validate(paginationQuery.extend({ status: z.string().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.leadsWhereInput = {
      AND: [await leadScope(req), q.status ? { status: q.status } : {}, q.search ? { OR: [{ full_name: { contains: q.search } }, { mobile: { contains: q.search } }, { lead_no: { contains: q.search } }] } : {}],
    };
    const [items, total] = await Promise.all([
      prisma.leads.findMany({ where, include: { assignee: { select: { full_name: true } }, followups: { where: { completed_at: null }, orderBy: { scheduled_at: 'asc' }, take: 1 } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.leads.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

const leadBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  mobile: z.string().regex(/^\d{10}$/),
  email: z.string().email().optional().or(z.literal('').transform(() => undefined)),
  source: z.string().max(40).optional(),
  productInterest: z.string().max(40).optional(),
  notes: z.string().max(1000).optional(),
  assignedTo: z.coerce.number().int().positive().optional(),
});

crmRouter.post('/leads', requirePermission('leads.manage'), validate(leadBody), ah(async (req, res) => {
  const b = req.body;
  await assertAssignable(req, b.assignedTo);
  const lead = await prisma.$transaction(async (tx) =>
    tx.leads.create({
      data: { lead_no: `L${String(await nextValue(tx, 'LEAD')).padStart(6, '0')}`, full_name: b.fullName, mobile: b.mobile, email: b.email, source: b.source, product_interest: b.productInterest, notes: b.notes, assigned_to: b.assignedTo ?? req.auth!.employeeId, created_by: req.auth!.userId },
    }),
  );
  await auditReq(req, 'LEAD_CREATED', 'LEAD', lead.id);
  ok(res, lead, 201);
}));

async function ownedLead(req: any, id: number) {
  const lead = await prisma.leads.findFirst({ where: { AND: [{ id }, await leadScope(req)] } });
  if (!lead) throw notFound('LEAD_NOT_FOUND');
  return lead;
}

crmRouter.get('/leads/:id', requirePermission('leads.read'), validate(idParam, 'params'), ah(async (req, res) => {
  await ownedLead(req, Number(req.params.id));
  ok(res, await prisma.leads.findUnique({ where: { id: Number(req.params.id) }, include: { followups: { orderBy: { scheduled_at: 'desc' } }, assignee: { select: { full_name: true } }, converted_customer: { select: { id: true, customer_no: true, full_name: true } } } }));
}));

crmRouter.patch(
  '/leads/:id',
  requirePermission('leads.manage'),
  validate(idParam, 'params'),
  validate(leadBody.partial().extend({ status: z.enum(['NEW', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'LOST']).optional(), convertedCustomerId: z.coerce.number().int().positive().optional() })),
  ah(async (req, res) => {
    await ownedLead(req, Number(req.params.id));
    const b = req.body;
    await assertAssignable(req, b.assignedTo);
    const lead = await prisma.leads.update({
      where: { id: Number(req.params.id) },
      data: { full_name: b.fullName, mobile: b.mobile, email: b.email, source: b.source, product_interest: b.productInterest, notes: b.notes, assigned_to: b.assignedTo, status: b.status, converted_customer_id: b.convertedCustomerId },
    });
    await auditReq(req, 'LEAD_UPDATED', 'LEAD', lead.id, { status: b.status });
    ok(res, lead);
  }),
);

crmRouter.post(
  '/leads/:id/followups',
  requirePermission('leads.manage'),
  validate(idParam, 'params'),
  validate(z.object({ scheduledAt: z.string().datetime({ offset: true }), notes: z.string().max(500).optional() })),
  ah(async (req, res) => {
    const lead = await ownedLead(req, Number(req.params.id));
    const f = await prisma.lead_followups.create({ data: { lead_id: lead.id, scheduled_at: new Date(req.body.scheduledAt), notes: req.body.notes, created_by: req.auth!.userId } });
    if (lead.status === 'NEW') await prisma.leads.update({ where: { id: lead.id }, data: { status: 'FOLLOW_UP' } });
    ok(res, f, 201);
  }),
);

crmRouter.post(
  '/followups/:id/complete',
  requirePermission('leads.manage'),
  validate(idParam, 'params'),
  validate(z.object({ outcome: z.string().trim().min(2).max(255) })),
  ah(async (req, res) => {
    const f = await prisma.lead_followups.findUnique({ where: { id: Number(req.params.id) } });
    if (!f) throw notFound();
    await ownedLead(req, f.lead_id);
    ok(res, await prisma.lead_followups.update({ where: { id: f.id }, data: { completed_at: new Date(), outcome: req.body.outcome } }));
  }),
);

// ------------------------------------------------------------------ service requests (staff side)
crmRouter.get(
  '/service-requests',
  requirePermission('service_requests.read'),
  validate(paginationQuery.extend({ status: z.string().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where: Prisma.service_requestsWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.search ? { OR: [{ request_no: { contains: q.search } }, { subject: { contains: q.search } }] } : {}) };
    const [items, total] = await Promise.all([
      prisma.service_requests.findMany({ where, include: { customer: { select: { customer_no: true, full_name: true, mobile: true } } }, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.service_requests.count({ where }),
    ]);
    paged(res, items, total, q);
  }),
);

crmRouter.patch(
  '/service-requests/:id',
  requirePermission('service_requests.manage'),
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED']), resolution: z.string().max(1000).optional() })),
  ah(async (req, res) => {
    const sr = await prisma.service_requests.findUnique({ where: { id: Number(req.params.id) }, include: { customer: true } });
    if (!sr) throw notFound();
    if (['CLOSED'].includes(sr.status)) throw forbidden('REQUEST_CLOSED');
    const updated = await prisma.service_requests.update({
      where: { id: sr.id },
      data: { status: req.body.status, resolution: req.body.resolution, assigned_to: req.auth!.userId, resolved_at: ['RESOLVED', 'CLOSED', 'REJECTED'].includes(req.body.status) ? new Date() : null },
    });
    await auditReq(req, 'SERVICE_REQUEST_UPDATED', 'SERVICE_REQUEST', sr.id, req.body);
    await notifyUser(sr.customer.user_id, 'SERVICE_REQUEST_UPDATED', { requestNo: sr.request_no, status: req.body.status });
    ok(res, updated);
  }),
);
