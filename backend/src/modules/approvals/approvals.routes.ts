import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { badRequest } from '../../shared/errors';
import { auditReq } from '../audit/audit.service';
import { act, getRequest, runFulfilment } from './approval.engine';

export const approvalsRouter = Router();
approvalsRouter.use(...staff);

/**
 * GET /approvals?scope=inbox   -> pending requests the caller may act on now
 * GET /approvals?scope=all     -> everything (filterable)
 */
approvalsRouter.get(
  '/',
  requirePermission('approvals.read'),
  validate(paginationQuery.extend({ scope: z.enum(['inbox', 'all', 'mine']).default('inbox'), status: z.string().optional(), entityType: z.string().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const a = req.auth!;
    let where: Prisma.approval_requestsWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.entityType ? { entity_type: q.entityType } : {}),
      ...(q.search ? { OR: [{ request_no: { contains: q.search } }, { summary: { contains: q.search } }] } : {}),
    };
    if (q.scope === 'mine') where = { ...where, maker_user_id: a.userId };
    if (q.scope === 'inbox') {
      // pending requests whose current step role is one of mine, excluding my own and ones I already approved
      const steps = await prisma.approval_steps.findMany({ where: { role_code: { in: a.roles } }, select: { workflow_id: true, step_order: true } });
      if (!steps.length) {
        paged(res, [], 0, q);
        return;
      }
      where = {
        ...where,
        status: 'PENDING',
        maker_user_id: { not: a.userId },
        NOT: { actions: { some: { action: 'APPROVE', action_by: a.userId } } },
        AND: [{ OR: steps.map((s) => ({ workflow_id: s.workflow_id, current_step_order: s.step_order })) }],
      };
    }
    const [items, total] = await Promise.all([
      prisma.approval_requests.findMany({
        where,
        include: {
          workflow: { select: { code: true, name: true, steps: { orderBy: { step_order: 'asc' } } } },
          maker: { select: { username: true, employee: { select: { full_name: true } }, customer: { select: { full_name: true } } } },
        },
        ...pageArgs(q),
        orderBy: { id: q.sortDir ?? 'desc' },
      }),
      prisma.approval_requests.count({ where }),
    ]);
    paged(
      res,
      items.map((r) => ({ ...r, pending_role: r.status === 'PENDING' ? r.workflow.steps.find((s) => s.step_order === r.current_step_order)?.role_code : null })),
      total,
      q,
    );
  }),
);

approvalsRouter.get('/:id', requirePermission('approvals.read'), validate(idParam, 'params'), ah(async (req, res) => ok(res, await getRequest(Number(req.params.id)))));

const decisionBody = z.object({ comments: z.string().trim().max(500).optional() });
for (const [path, decision] of [['approve', 'APPROVE'], ['reject', 'REJECT'], ['return', 'RETURN']] as const) {
  approvalsRouter.post(
    `/:id/${path}`,
    requirePermission('approvals.act'),
    validate(idParam, 'params'),
    validate(decisionBody),
    ah(async (req, res) => {
      const result = await act(Number(req.params.id), req.auth!, decision, req.body.comments);
      await auditReq(req, `APPROVAL_${decision}`, result.entity_type, result.entity_id, { requestNo: result.request_no, comments: req.body.comments });
      ok(res, result);
    }),
  );
}

approvalsRouter.post(
  '/:id/fulfil',
  requirePermission('approvals.act'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    await runFulfilment(Number(req.params.id), req.auth!.userId);
    await auditReq(req, 'APPROVAL_FULFILMENT_RETRIED', 'APPROVAL', req.params.id);
    ok(res, await getRequest(Number(req.params.id)));
  }),
);

// ------------------------------------------------------------------ workflow configuration
approvalsRouter.get(
  '/config/workflows',
  requirePermission('settings.read'),
  ah(async (_req, res) => ok(res, await prisma.approval_workflows.findMany({ include: { steps: { orderBy: { step_order: 'asc' } } }, orderBy: [{ code: 'asc' }, { version: 'desc' }] }))),
);

/** Publishing a workflow creates a NEW version; in-flight requests keep the version they started with. */
approvalsRouter.post(
  '/config/workflows',
  requirePermission('workflows.manage'),
  validate(
    z.object({
      code: z.string().regex(/^[A-Z_]{3,40}$/),
      name: z.string().min(3).max(120),
      entityType: z.enum(['ACCOUNT_APPLICATION', 'LOAN_APPLICATION', 'TRANSACTION', 'TRANSACTION_REVERSAL', 'PAYMENT_REQUEST']),
      minAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
      maxAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
      steps: z
        .array(z.object({ name: z.string().min(2).max(80), roleCode: z.string(), pendingStatus: z.string().max(30), approvedStatus: z.string().max(30), slaHours: z.number().int().positive().optional() }))
        .min(1)
        .max(5),
    }),
  ),
  ah(async (req, res) => {
    const b = req.body;
    const roles = await prisma.roles.findMany({ where: { code: { in: b.steps.map((s: any) => s.roleCode) } } });
    if (roles.length !== new Set(b.steps.map((s: any) => s.roleCode)).size) throw badRequest('UNKNOWN_ROLE');
    // Step statuses must be valid states of the target entity's state machine.
    const allowed: Record<string, string[]> = {
      ACCOUNT_APPLICATION: ['MANAGER_PENDING', 'MANAGER_APPROVED', 'CEO_PENDING', 'CEO_APPROVED', 'SUBMITTED'],
      LOAN_APPLICATION: ['UNDER_VERIFICATION', 'VERIFIED', 'CEO_PENDING', 'SANCTIONED', 'SUBMITTED'],
      TRANSACTION: ['PENDING_APPROVAL', 'APPROVED'],
      TRANSACTION_REVERSAL: ['PENDING_APPROVAL', 'APPROVED'],
      PAYMENT_REQUEST: ['PENDING_APPROVAL', 'APPROVED'],
    };
    for (const s of b.steps) {
      if (!allowed[b.entityType].includes(s.pendingStatus) || !allowed[b.entityType].includes(s.approvedStatus)) throw badRequest('INVALID_STEP_STATUS', `${s.pendingStatus}/${s.approvedStatus}`);
    }
    const last = b.steps[b.steps.length - 1];
    const finalStatus: Record<string, string> = { ACCOUNT_APPLICATION: 'CEO_APPROVED', LOAN_APPLICATION: 'SANCTIONED', TRANSACTION: 'APPROVED', TRANSACTION_REVERSAL: 'APPROVED', PAYMENT_REQUEST: 'APPROVED' };
    if (last.approvedStatus !== finalStatus[b.entityType]) throw badRequest('INVALID_FINAL_STATUS', `Last step must end in ${finalStatus[b.entityType]}`);
    const latest = await prisma.approval_workflows.findFirst({ where: { code: b.code }, orderBy: { version: 'desc' } });
    const wf = await prisma.$transaction(async (tx) => {
      await tx.approval_workflows.updateMany({ where: { code: b.code }, data: { is_active: false } });
      return tx.approval_workflows.create({
        data: {
          code: b.code,
          version: (latest?.version ?? 0) + 1,
          name: b.name,
          entity_type: b.entityType,
          min_amount: b.minAmount,
          max_amount: b.maxAmount,
          steps: {
            create: b.steps.map((s: any, i: number) => ({ step_order: i + 1, name: s.name, role_code: s.roleCode, pending_status: s.pendingStatus, approved_status: s.approvedStatus, sla_hours: s.slaHours })),
          },
        },
        include: { steps: true },
      });
    });
    await auditReq(req, 'WORKFLOW_PUBLISHED', 'APPROVAL_WORKFLOW', wf.id, { code: wf.code, version: wf.version });
    ok(res, wf, 201);
  }),
);
