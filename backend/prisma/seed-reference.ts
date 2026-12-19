import type { PrismaClient } from '@prisma/client';
import {
  ACCOUNT_TYPES, BRANCHES, CASH_REGISTERS, CHIT_SCHEMES, DD_SCHEMES, FD_SCHEMES, FINANCIAL_YEARS, LEDGER_ACCOUNTS,
  LEDGER_MAPPINGS, LOAN_SCHEMES, PERMISSIONS, RD_SCHEMES, ROLE_PERMISSIONS, ROLES, SYSTEM_SETTINGS, TRANSACTION_LIMITS, WORKFLOWS,
} from './reference-data';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/**
 * Idempotent: safe to run repeatedly. Existing rows are left alone where the
 * institution may have changed them at runtime (settings, limits, mappings,
 * schemes); only missing rows are inserted. Roles and permissions are synced.
 */
export async function seedReference(db: PrismaClient) {
  for (const r of ROLES) {
    await db.roles.upsert({ where: { code: r.code }, create: { code: r.code, name: r.name, rank: r.rank, description: r.description }, update: { name: r.name, rank: r.rank, description: r.description } });
  }
  for (const p of PERMISSIONS) {
    await db.permissions.upsert({ where: { code: p.code }, create: p, update: { module: p.module, description: p.description } });
  }
  const roles = new Map((await db.roles.findMany()).map((r) => [r.code, r.id]));
  const perms = new Map((await db.permissions.findMany()).map((p) => [p.code, p.id]));
  for (const [role, codes] of Object.entries(ROLE_PERMISSIONS)) {
    const roleId = roles.get(role)!;
    await db.role_permissions.createMany({
      data: codes.map((c) => {
        const permission_id = perms.get(c);
        if (!permission_id) throw new Error(`Unknown permission ${c} in ROLE_PERMISSIONS.${role}`);
        return { role_id: roleId, permission_id };
      }),
      skipDuplicates: true,
    });
  }

  for (const b of BRANCHES) await db.branches.upsert({ where: { code: b.code }, create: b, update: {} });

  // Chart of accounts: parents first (array order guarantees this).
  for (const a of LEDGER_ACCOUNTS) {
    const parent = a.parent ? await db.ledger_accounts.findUniqueOrThrow({ where: { code: a.parent } }) : null;
    await db.ledger_accounts.upsert({
      where: { code: a.code },
      create: { code: a.code, name: a.name, name_mr: a.name_mr, account_type: a.account_type, normal_balance: a.normal_balance, is_postable: a.is_postable, parent_id: parent?.id },
      update: {},
    });
  }
  const ledgers = new Map((await db.ledger_accounts.findMany()).map((l) => [l.code, l.id]));
  for (const m of LEDGER_MAPPINGS) {
    await db.ledger_mappings.upsert({ where: { mapping_key: m.mapping_key }, create: { mapping_key: m.mapping_key, ledger_account_id: ledgers.get(m.code)!, description: m.description }, update: {} });
  }

  for (const t of ACCOUNT_TYPES) await db.account_types.upsert({ where: { code: t.code }, create: { ...t }, update: {} });

  for (const w of WORKFLOWS) {
    const exists = await db.approval_workflows.findUnique({ where: { code_version: { code: w.code, version: w.version } } });
    if (!exists) {
      await db.approval_workflows.create({ data: { code: w.code, version: w.version, name: w.name, entity_type: w.entity_type, steps: { create: w.steps } } });
    }
  }

  for (const l of TRANSACTION_LIMITS) {
    await db.transaction_limits.upsert({ where: { txn_type_channel: { txn_type: l.txn_type, channel: l.channel } }, create: { ...l }, update: {} });
  }

  for (const s of SYSTEM_SETTINGS) await db.system_settings.upsert({ where: { setting_key: s.setting_key }, create: { ...s, is_public: s.is_public ?? false }, update: {} });

  for (const s of FD_SCHEMES) {
    if (!(await db.fd_schemes.findFirst({ where: { code: s.code, version: s.version } }))) await db.fd_schemes.create({ data: { ...s, effective_from: day(s.effective_from) } as any });
  }
  for (const s of RD_SCHEMES) {
    if (!(await db.rd_schemes.findFirst({ where: { code: s.code, version: s.version } }))) await db.rd_schemes.create({ data: { ...s, effective_from: day(s.effective_from) } as any });
  }
  for (const s of DD_SCHEMES) {
    if (!(await db.daily_deposit_schemes.findFirst({ where: { code: s.code, version: s.version } }))) await db.daily_deposit_schemes.create({ data: { ...s, effective_from: day(s.effective_from) } });
  }
  for (const s of CHIT_SCHEMES) {
    if (!(await db.chit_schemes.findFirst({ where: { code: s.code, version: s.version } }))) await db.chit_schemes.create({ data: { ...s } });
  }
  for (const s of LOAN_SCHEMES) {
    if (!(await db.loan_schemes.findFirst({ where: { code: s.code, version: s.version } }))) await db.loan_schemes.create({ data: { ...s, effective_from: day(s.effective_from) } as any });
  }

  for (const fy of FINANCIAL_YEARS) {
    await db.financial_years.upsert({ where: { code: fy.code }, create: { code: fy.code, start_date: day(fy.start_date), end_date: day(fy.end_date) }, update: {} });
  }

  for (const c of CASH_REGISTERS) {
    const branch = await db.branches.findUniqueOrThrow({ where: { code: c.branch } });
    await db.cash_registers.upsert({ where: { code: c.code }, create: { code: c.code, name: c.name, branch_id: branch.id, ledger_account_id: ledgers.get(c.ledger)! }, update: {} });
  }
}
