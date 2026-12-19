import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, dateString, ok } from '../../shared/http';
import { badRequest, notFound } from '../../shared/errors';
import { clearSettingsCache } from '../../shared/settings';
import { dateOnly } from '../../shared/dates';
import { auditReq } from '../audit/audit.service';

export const settingsRouter = Router();

/** Public institution info (name, address) for login pages. */
settingsRouter.get('/public', ah(async (_req, res) => {
  const rows = await prisma.system_settings.findMany({ where: { is_public: true } });
  ok(res, Object.fromEntries(rows.map((r) => [r.setting_key, r.value])));
}));

settingsRouter.use(...staff);

settingsRouter.get('/', requirePermission('settings.read'), ah(async (_req, res) => ok(res, await prisma.system_settings.findMany({ orderBy: { setting_key: 'asc' } }))));

settingsRouter.put(
  '/:key',
  requirePermission('settings.manage'),
  validate(z.object({ value: z.string().max(1000) })),
  ah(async (req, res) => {
    const key = String(req.params.key);
    const row = await prisma.system_settings.findUnique({ where: { setting_key: key } });
    if (!row) throw notFound('SETTING_NOT_FOUND');
    const v = req.body.value;
    if (row.value_type === 'NUMBER' && !/^-?\d+(\.\d+)?$/.test(v)) throw badRequest('INVALID_NUMBER');
    if (row.value_type === 'BOOLEAN' && !['true', 'false'].includes(v)) throw badRequest('INVALID_BOOLEAN');
    const updated = await prisma.system_settings.update({ where: { setting_key: key }, data: { value: v, updated_by: req.auth!.userId } });
    clearSettingsCache(key);
    await auditReq(req, 'SETTING_CHANGED', 'SYSTEM_SETTING', key, { from: row.value, to: v });
    ok(res, updated);
  }),
);

settingsRouter.get('/transaction-limits', requirePermission('settings.read'), ah(async (_req, res) => ok(res, await prisma.transaction_limits.findMany({ orderBy: { id: 'asc' } }))));

const amountOrNull = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/).nullable();
settingsRouter.put(
  '/transaction-limits/:id',
  requirePermission('settings.manage'),
  validate(z.object({ approvalThreshold: amountOrNull, maxPerTxn: amountOrNull, dailyLimit: amountOrNull, approvalWorkflowCode: z.string().max(40).nullable(), isActive: z.boolean() })),
  ah(async (req, res) => {
    const b = req.body;
    if (b.approvalThreshold != null && !b.approvalWorkflowCode) throw badRequest('WORKFLOW_REQUIRED_FOR_THRESHOLD');
    if (b.approvalWorkflowCode && !(await prisma.approval_workflows.findFirst({ where: { code: b.approvalWorkflowCode, is_active: true } }))) throw badRequest('UNKNOWN_WORKFLOW');
    const before = await prisma.transaction_limits.findUniqueOrThrow({ where: { id: Number(req.params.id) } });
    const updated = await prisma.transaction_limits.update({
      where: { id: before.id },
      data: { approval_threshold: b.approvalThreshold, max_per_txn: b.maxPerTxn, daily_limit: b.dailyLimit, approval_workflow_code: b.approvalWorkflowCode, is_active: b.isActive },
    });
    await auditReq(req, 'TRANSACTION_LIMIT_CHANGED', 'TRANSACTION_LIMIT', before.id, { before, after: b });
    ok(res, updated);
  }),
);

settingsRouter.get('/branches', ah(async (_req, res) => ok(res, await prisma.branches.findMany({ where: { is_active: true } }))));

// ------------------------------------------------------------------ versioned schemes
/**
 * Schemes are never edited in place: publishing creates version N+1 and
 * closes the previous version (effective_to). Existing accounts keep the
 * terms they were opened with.
 */
const schemeTables = {
  fd: 'fd_schemes',
  rd: 'rd_schemes',
  dd: 'daily_deposit_schemes',
  loan: 'loan_schemes',
  chit: 'chit_schemes',
} as const;
type SchemeKind = keyof typeof schemeTables;

settingsRouter.get('/schemes/:kind', requirePermission('settings.read'), ah(async (req, res) => {
  const kind = req.params.kind as SchemeKind;
  if (!schemeTables[kind]) throw notFound();
  ok(res, await (prisma as any)[schemeTables[kind]].findMany({ orderBy: [{ code: 'asc' }, { version: 'desc' }] }));
}));

const rate = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/);
const amt = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/);
const schemeBodies: Record<SchemeKind, z.ZodTypeAny> = {
  fd: z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), name_en: z.string().min(3), name_mr: z.string().min(2), min_amount: amt, max_amount: amt.nullable().optional(), min_tenure_months: z.number().int().positive(), max_tenure_months: z.number().int().positive(), interest_rate: rate, senior_citizen_bonus: rate.default('0'), compounding: z.enum(['SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']), premature_penalty_rate: rate, min_lock_in_months: z.number().int().min(0), effective_from: dateString }),
  rd: z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), name_en: z.string().min(3), name_mr: z.string().min(2), min_installment: amt, installment_multiple: amt, min_tenure_months: z.number().int().positive(), max_tenure_months: z.number().int().positive(), interest_rate: rate, compounding: z.enum(['SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']), penalty_per_hundred: amt, grace_days: z.number().int().min(0), max_missed_installments: z.number().int().min(0), premature_penalty_rate: rate, effective_from: dateString }),
  dd: z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), name_en: z.string().min(3), name_mr: z.string().min(2), min_daily_amount: amt, tenure_months: z.number().int().positive(), interest_rate: rate, agent_commission_rate: rate, premature_penalty_rate: rate, min_lock_in_months: z.number().int().min(0), effective_from: dateString }),
  loan: z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), name_en: z.string().min(3), name_mr: z.string().min(2), loan_type: z.string().max(20), interest_rate: rate, interest_method: z.enum(['REDUCING_BALANCE', 'FLAT']), min_amount: amt, max_amount: amt, min_tenure_months: z.number().int().positive(), max_tenure_months: z.number().int().positive(), processing_fee_rate: rate, penal_rate: rate, foreclosure_charge_rate: rate, guarantors_required: z.number().int().min(0).max(5), effective_from: dateString }),
  chit: z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), name_en: z.string().min(3), name_mr: z.string().min(2), chit_value: amt, member_count: z.number().int().min(2), duration_months: z.number().int().min(2), installment_amount: amt, foreman_commission_rate: rate, max_discount_rate: rate, late_fee_per_installment: amt }),
};

settingsRouter.post('/schemes/:kind', requirePermission('schemes.manage'), ah(async (req, res) => {
  const kind = req.params.kind as SchemeKind;
  if (!schemeTables[kind]) throw notFound();
  const b = schemeBodies[kind].parse(req.body) as Record<string, any>;
  if (b.min_tenure_months && b.max_tenure_months && b.min_tenure_months > b.max_tenure_months) throw badRequest('INVALID_TENURE_RANGE');
  if (kind === 'chit' && Number(b.installment_amount) * b.member_count !== Number(b.chit_value)) throw badRequest('CHIT_VALUE_MISMATCH', 'installment x members must equal chit value');
  if (kind === 'chit' && b.member_count !== b.duration_months) throw badRequest('CHIT_DURATION_MISMATCH', 'duration must equal member count');
  const table = (prisma as any)[schemeTables[kind]];
  const latest = await table.findFirst({ where: { code: b.code }, orderBy: { version: 'desc' } });
  const data = { ...b, version: (latest?.version ?? 0) + 1, ...(b.effective_from ? { effective_from: dateOnly(b.effective_from) } : {}) };
  const created = await prisma.$transaction(async (tx) => {
    const t = (tx as any)[schemeTables[kind]];
    if (latest) {
      const close = b.effective_from ? { effective_to: new Date(dateOnly(b.effective_from).getTime() - 86_400_000) } : {};
      await t.updateMany({ where: { code: b.code, is_active: true }, data: kind === 'chit' ? { is_active: false } : close });
    }
    return t.create({ data });
  });
  await auditReq(req, 'SCHEME_VERSION_PUBLISHED', `${kind.toUpperCase()}_SCHEME`, created.id, { code: b.code, version: created.version });
  ok(res, created, 201);
}));

settingsRouter.post('/schemes/:kind/:id/deactivate', requirePermission('schemes.manage'), ah(async (req, res) => {
  const kind = req.params.kind as SchemeKind;
  if (!schemeTables[kind]) throw notFound();
  const updated = await (prisma as any)[schemeTables[kind]].update({ where: { id: Number(req.params.id) }, data: { is_active: false } });
  await auditReq(req, 'SCHEME_DEACTIVATED', `${kind.toUpperCase()}_SCHEME`, updated.id);
  ok(res, updated);
}));
