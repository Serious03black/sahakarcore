import type { approval_requests, approval_steps } from '@prisma/client';
import { prisma, withTransaction, type Tx } from '../../database/prisma';
import { logger } from '../../config/logger';
import type { AuthContext } from '../../middleware/auth';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../../shared/errors';
import { D, type Dec } from '../../shared/money';
import { dailyNumber } from '../../shared/sequences';

/**
 * CENTRALISED APPROVAL ENGINE
 * ---------------------------
 * Workflows (approval_workflows + approval_steps) are data, not code. Each
 * step names the role that must act and the entity status while pending /
 * after approval. Entity modules register a handler that applies status
 * changes and performs the *fulfilment* (account creation / posting) once
 * the request is fully approved.
 *
 * Controls: maker cannot approve; each step must be approved by a different
 * person; the actor must hold the step's role AND the approvals.act
 * permission; rejection / return need comments; every action is recorded
 * immutably in approval_actions with previous and new status.
 *
 * Approval and fulfilment are separate phases: if fulfilment fails (e.g.
 * insufficient funds at posting time) the request stays APPROVED with
 * fulfilment_status FAILED and can be retried safely - handlers are idempotent.
 */

export interface ActionCtx {
  actorUserId: number;
  comments?: string;
}

export interface ApprovalHandler {
  entityType: string;
  /** apply an entity status (e.g. MANAGER_PENDING) inside the approval transaction */
  onStatus(tx: Tx, entityId: number, status: string, ctx: ActionCtx): Promise<void>;
  onRejected(tx: Tx, entityId: number, ctx: ActionCtx): Promise<void>;
  onReturned(tx: Tx, entityId: number, ctx: ActionCtx): Promise<void>;
  /** idempotent post-approval work in its own DB transaction */
  fulfil(entityId: number, ctx: ActionCtx & { requestId: number }): Promise<void>;
  /** human-readable entity reference for listings */
  describe?(entityId: number): Promise<Record<string, unknown> | null>;
}

const handlers = new Map<string, ApprovalHandler>();
export function registerHandler(h: ApprovalHandler) {
  handlers.set(h.entityType, h);
}
function handlerFor(entityType: string) {
  const h = handlers.get(entityType);
  if (!h) throw new Error(`No approval handler for ${entityType}`);
  return h;
}

/** Pick the latest active version of a workflow code whose amount band matches. */
export async function resolveWorkflow(tx: Tx, code: string, amount?: Dec | null) {
  const candidates = await tx.approval_workflows.findMany({
    where: { code, is_active: true },
    include: { steps: { orderBy: { step_order: 'asc' } } },
    orderBy: { version: 'desc' },
  });
  const amt = amount ?? null;
  const wf = candidates.find(
    (w) => (!w.min_amount || !amt || amt.greaterThanOrEqualTo(w.min_amount)) && (!w.max_amount || !amt || amt.lessThanOrEqualTo(w.max_amount)),
  );
  if (!wf || !wf.steps.length) throw unprocessable('WORKFLOW_NOT_CONFIGURED', `No active workflow ${code}`);
  return wf;
}

export async function startApproval(
  tx: Tx,
  input: { workflowCode: string; entityType: string; entityId: number; summary: string; amount?: Dec | null; makerUserId: number },
): Promise<approval_requests> {
  const wf = await resolveWorkflow(tx, input.workflowCode, input.amount);
  if (wf.entity_type !== input.entityType) throw unprocessable('WORKFLOW_ENTITY_MISMATCH');
  const open = await tx.approval_requests.findFirst({ where: { entity_type: input.entityType, entity_id: input.entityId, status: 'PENDING' } });
  if (open) throw conflict('APPROVAL_ALREADY_PENDING');
  const first = wf.steps[0];
  const req = await tx.approval_requests.create({
    data: {
      request_no: await dailyNumber(tx, 'APR'),
      workflow_id: wf.id,
      entity_type: input.entityType,
      entity_id: input.entityId,
      summary: input.summary.slice(0, 255),
      amount: input.amount ?? null,
      maker_user_id: input.makerUserId,
      current_step_order: first.step_order,
    },
  });
  await tx.approval_actions.create({
    data: {
      approval_request_id: req.id,
      step_order: 0,
      action: 'SUBMIT',
      action_by: input.makerUserId,
      role_code: 'MAKER',
      previous_status: 'DRAFT',
      new_status: first.pending_status,
    },
  });
  await handlerFor(input.entityType).onStatus(tx, input.entityId, first.pending_status, { actorUserId: input.makerUserId });
  return req;
}

/** Cancels a still-pending approval request when the maker withdraws the underlying application. */
export async function cancelApproval(tx: Tx, requestId: number, actorUserId: number, comments?: string) {
  await tx.$queryRaw`SELECT id FROM approval_requests WHERE id = ${requestId} FOR UPDATE`;
  const req = await tx.approval_requests.findUnique({ where: { id: requestId }, include: { workflow: { include: { steps: true } } } });
  if (!req || req.status !== 'PENDING') return;
  const curStep = req.workflow.steps.find((s) => s.step_order === req.current_step_order);
  await tx.approval_actions.create({
    data: {
      approval_request_id: req.id,
      step_order: req.current_step_order,
      action: 'CANCEL',
      action_by: actorUserId,
      role_code: 'MAKER',
      previous_status: curStep?.pending_status ?? 'PENDING',
      new_status: 'CANCELLED',
      comments,
    },
  });
  await tx.approval_requests.update({ where: { id: req.id }, data: { status: 'CANCELLED', completed_at: new Date() } });
}

export type Decision = 'APPROVE' | 'REJECT' | 'RETURN';

export async function act(requestId: number, actor: AuthContext, decision: Decision, comments?: string) {
  if (!actor.permissions.has('approvals.act')) throw forbidden('PERMISSION_DENIED');
  if (decision !== 'APPROVE' && !comments?.trim()) throw badRequest('COMMENTS_REQUIRED', 'A reason is required to reject or return');

  const result = await withTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM approval_requests WHERE id = ${requestId} FOR UPDATE`;
    const req = await tx.approval_requests.findUnique({
      where: { id: requestId },
      include: { workflow: { include: { steps: { orderBy: { step_order: 'asc' } } } }, actions: true },
    });
    if (!req) throw notFound('APPROVAL_NOT_FOUND');
    if (req.status !== 'PENDING') throw conflict('APPROVAL_NOT_PENDING');
    const step = req.workflow.steps.find((s) => s.step_order === req.current_step_order) as approval_steps;
    if (!actor.roles.includes(step.role_code)) throw forbidden('APPROVAL_ROLE_MISMATCH', `Step requires ${step.role_code}`);
    if (req.maker_user_id === actor.userId) throw forbidden('SELF_APPROVAL_NOT_ALLOWED');
    if (req.actions.some((a) => a.action === 'APPROVE' && a.action_by === actor.userId)) throw forbidden('SAME_APPROVER_MULTIPLE_STEPS');

    const h = handlerFor(req.entity_type);
    const ctx = { actorUserId: actor.userId, comments };
    const record = (action: Decision, newStatus: string) =>
      tx.approval_actions.create({
        data: {
          approval_request_id: req.id,
          step_order: step.step_order,
          action,
          action_by: actor.userId,
          role_code: step.role_code,
          comments: comments?.slice(0, 500),
          previous_status: step.pending_status,
          new_status: newStatus,
        },
      });

    if (decision === 'REJECT') {
      await record('REJECT', 'REJECTED');
      await tx.approval_requests.update({ where: { id: req.id }, data: { status: 'REJECTED', completed_at: new Date(), fulfilment_status: 'NOT_REQUIRED' } });
      await h.onRejected(tx, req.entity_id, ctx);
      return { final: false, status: 'REJECTED' };
    }
    if (decision === 'RETURN') {
      await record('RETURN', 'RETURNED_FOR_CORRECTION');
      await tx.approval_requests.update({ where: { id: req.id }, data: { status: 'RETURNED', completed_at: new Date(), fulfilment_status: 'NOT_REQUIRED' } });
      await h.onReturned(tx, req.entity_id, ctx);
      return { final: false, status: 'RETURNED' };
    }

    // APPROVE
    await record('APPROVE', step.approved_status);
    await h.onStatus(tx, req.entity_id, step.approved_status, ctx);
    const next = req.workflow.steps.find((s) => s.step_order > step.step_order);
    if (next) {
      await tx.approval_requests.update({ where: { id: req.id }, data: { current_step_order: next.step_order } });
      await h.onStatus(tx, req.entity_id, next.pending_status, ctx);
      return { final: false, status: next.pending_status };
    }
    await tx.approval_requests.update({ where: { id: req.id }, data: { status: 'APPROVED', completed_at: new Date(), fulfilment_status: 'PENDING' } });
    return { final: true, status: step.approved_status };
  });

  if (result.final) await runFulfilment(requestId, actor.userId);
  return getRequest(requestId);
}

/** Executes (or retries) the post-approval fulfilment. Never throws to the approver. */
export async function runFulfilment(requestId: number, actorUserId: number) {
  const req = await prisma.approval_requests.findUniqueOrThrow({ where: { id: requestId } });
  if (req.status !== 'APPROVED') throw conflict('APPROVAL_NOT_APPROVED');
  if (req.fulfilment_status === 'DONE') return;
  try {
    await handlerFor(req.entity_type).fulfil(req.entity_id, { actorUserId, requestId });
    await prisma.approval_requests.update({ where: { id: requestId }, data: { fulfilment_status: 'DONE', fulfilment_error: null } });
  } catch (e: any) {
    logger.warn({ requestId, code: e?.code, msg: e?.message }, 'approval fulfilment failed');
    await prisma.approval_requests.update({
      where: { id: requestId },
      data: { fulfilment_status: 'FAILED', fulfilment_error: String(e?.code ?? e?.message ?? e).slice(0, 500) },
    });
  }
}

export async function getRequest(id: number) {
  const r = await prisma.approval_requests.findUnique({
    where: { id },
    include: {
      workflow: { include: { steps: { orderBy: { step_order: 'asc' } } } },
      maker: { select: { id: true, username: true, employee: { select: { full_name: true } }, customer: { select: { full_name: true } } } },
      actions: {
        orderBy: { id: 'asc' },
        include: { actor: { select: { id: true, username: true, employee: { select: { full_name: true } }, customer: { select: { full_name: true } } } } },
      },
    },
  });
  if (!r) throw notFound('APPROVAL_NOT_FOUND');
  const h = handlers.get(r.entity_type);
  const entity = h?.describe ? await h.describe(r.entity_id) : null;
  const pendingStep = r.status === 'PENDING' ? r.workflow.steps.find((s) => s.step_order === r.current_step_order) : null;
  return { ...r, amount: r.amount ? D(r.amount).toFixed(2) : null, pending_role: pendingStep?.role_code ?? null, entity };
}

/** Timeline of all approval requests for an entity (used on application screens). */
export async function timelineFor(entityType: string, entityId: number) {
  return prisma.approval_requests.findMany({
    where: { entity_type: entityType, entity_id: entityId },
    orderBy: { id: 'asc' },
    include: {
      workflow: { select: { code: true, name: true, steps: { orderBy: { step_order: 'asc' } } } },
      actions: {
        orderBy: { id: 'asc' },
        include: { actor: { select: { username: true, employee: { select: { full_name: true } }, customer: { select: { full_name: true } } } } },
      },
    },
  });
}
