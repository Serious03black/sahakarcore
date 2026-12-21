import type { Request } from 'express';
import { prisma } from '../../database/prisma';
import { logger } from '../../config/logger';
import { sha256 } from '../../shared/crypto';

const SENSITIVE = /password|token|secret|otp|code|id_?number|pin|cvv/i;

/** Recursively masks sensitive keys before anything is persisted in the audit trail. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (value == null || depth > 5) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    if (typeof (value as any).toFixed === 'function' && (value as any).constructor?.name === 'Decimal') return (value as any).toString();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SENSITIVE.test(k) ? '[MASKED]' : sanitize(v, depth + 1);
    return out;
  }
  return value;
}

export interface AuditInput {
  actorUserId?: number | null;
  actorRole?: string | null;
  action: string;
  entityType?: string;
  entityId?: string | number;
  details?: unknown;
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

/**
 * Append a hash-chained audit record. Each row stores sha256(prev_hash + payload),
 * so any tampering with history breaks the chain (see verifyChain). Writes are
 * serialised with a row lock to keep the chain linear.
 */
export async function audit(input: AuditInput): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT IGNORE INTO number_sequences (name, next_value, updated_at) VALUES ('AUDIT_CHAIN', 1, NOW(3))`;
      await tx.$queryRaw`SELECT next_value FROM number_sequences WHERE name = 'AUDIT_CHAIN' FOR UPDATE`;
      const last = await tx.audit_logs.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } });
      const details = input.details === undefined ? null : JSON.stringify(sanitize(input.details));
      const createdAt = new Date();
      const payload = JSON.stringify([
        input.actorUserId ?? null,
        input.action,
        input.entityType ?? null,
        input.entityId != null ? String(input.entityId) : null,
        details,
        createdAt.toISOString(),
      ]);
      const prev = last?.hash ?? null;
      await tx.audit_logs.create({
        data: {
          actor_user_id: input.actorUserId ?? null,
          actor_role: input.actorRole ?? null,
          action: input.action,
          entity_type: input.entityType ?? null,
          entity_id: input.entityId != null ? String(input.entityId) : null,
          details,
          ip_address: input.ip?.slice(0, 45),
          user_agent: input.userAgent?.slice(0, 255),
          request_id: input.requestId,
          prev_hash: prev,
          hash: sha256((prev ?? '') + payload),
          created_at: createdAt,
        },
      });
      await tx.$executeRaw`UPDATE number_sequences SET next_value = next_value + 1 WHERE name = 'AUDIT_CHAIN'`;
    });
  } catch (err) {
    // Audit failures are logged loudly but never expose request data.
    logger.error({ err: String(err), action: input.action }, 'audit write failed');
  }
}

/** Writes a row into employee_activity_logs when an employee acts (including auth lifecycle). */
export async function logEmployeeActivity(input: {
  employeeId?: number | null;
  activity: string;
  entityType?: string;
  entityId?: string | number | null;
  ip?: string;
}) {
  if (!input.employeeId) return;
  await prisma.employee_activity_logs
    .create({
      data: {
        employee_id: input.employeeId,
        activity: input.activity,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId != null ? String(input.entityId) : null,
        ip_address: input.ip?.slice(0, 45) ?? null,
      },
    })
    .catch(() => undefined);
}

/** Convenience wrapper deriving actor + request metadata from an Express request. */
export function auditReq(req: Request, action: string, entityType?: string, entityId?: string | number, details?: unknown) {
  const a = req.auth;
  const p = audit({
    actorUserId: a?.userId,
    actorRole: a?.roles.join(','),
    action,
    entityType,
    entityId,
    details,
    ip: req.ctx?.ip,
    userAgent: req.ctx?.userAgent,
    requestId: req.ctx?.requestId,
  });
  void logEmployeeActivity({ employeeId: a?.employeeId, activity: action, entityType, entityId, ip: req.ctx?.ip });
  return p;
}

/** Recomputes the hash chain; returns the first broken row id, if any. */
export async function verifyChain(): Promise<{ ok: boolean; checked: number; brokenAt?: number }> {
  let prev: string | null = null;
  let checked = 0;
  let cursor = 0;
  for (;;) {
    const rows = await prisma.audit_logs.findMany({ where: { id: { gt: cursor } }, orderBy: { id: 'asc' }, take: 1000 });
    if (!rows.length) break;
    for (const r of rows) {
      const payload = JSON.stringify([r.actor_user_id, r.action, r.entity_type, r.entity_id, r.details, r.created_at.toISOString()]);
      if (r.prev_hash !== prev || sha256((prev ?? '') + payload) !== r.hash) return { ok: false, checked, brokenAt: r.id };
      prev = r.hash;
      checked++;
      cursor = r.id;
    }
  }
  return { ok: true, checked };
}
