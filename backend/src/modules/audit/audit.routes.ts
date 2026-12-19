import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { addDays, dateOnly } from '../../shared/dates';
import { verifyChain } from './audit.service';

export const auditRouter = Router();
auditRouter.use(...staff, requirePermission('audit.read'));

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
