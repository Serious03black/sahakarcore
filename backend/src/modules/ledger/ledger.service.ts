import type { journal_entries } from '@prisma/client';
import type { Tx } from '../../database/prisma';
import { badRequest, conflict, unprocessable } from '../../shared/errors';
import { D, r2, ZERO, type Dec } from '../../shared/money';
import { dailyNumber } from '../../shared/sequences';
import { fmtDate } from '../../shared/dates';

/**
 * DOUBLE-ENTRY LEDGER ENGINE
 * --------------------------
 * The only code path that changes money. Guarantees, inside the caller's DB
 * transaction:
 *  1. every entry has >= 2 lines, each line is one-sided and positive
 *  2. total debit == total credit (also enforced by a CHECK constraint)
 *  3. the business date lies in an OPEN financial year and is not day-closed
 *  4. customer sub-ledger lines hit the product's control ledger only
 *  5. affected account_balances rows are locked (FOR UPDATE, in id order to
 *     avoid deadlocks) and updated in the same transaction as the journal
 *  6. a deposit account can never go below its active holds / zero
 * Journal rows are immutable (DB triggers); corrections are reversal entries.
 */

export interface PostLine {
  mappingKey?: string;
  ledgerAccountId?: number;
  accountId?: number | null;
  debit?: Dec | string | number;
  credit?: Dec | string | number;
  narration?: string;
}

export interface PostJournalInput {
  transactionId: number;
  businessDate: Date;
  narration: string;
  lines: PostLine[];
  postedBy: number;
  reversalOfEntryId?: number;
  /** allow the balance to fall below active holds (used when consuming a hold) */
  allowHoldBreach?: boolean;
}

const mappingCache = new Map<string, { id: number; at: number }>();

export async function ledgerIdFor(tx: Tx, mappingKey: string): Promise<number> {
  const hit = mappingCache.get(mappingKey);
  if (hit && Date.now() - hit.at < 30_000) return hit.id;
  const m = await tx.ledger_mappings.findUnique({ where: { mapping_key: mappingKey } });
  if (!m) throw unprocessable('LEDGER_MAPPING_MISSING', `No ledger mapping for ${mappingKey}`);
  mappingCache.set(mappingKey, { id: m.ledger_account_id, at: Date.now() });
  return m.ledger_account_id;
}
export const clearMappingCache = () => mappingCache.clear();

export interface LockedBalance {
  account_id: number;
  ledger_balance: Dec;
  hold_amount: Dec;
}

/** Lock balance rows (creating missing rows) in ascending id order. */
export async function lockBalances(tx: Tx, accountIds: number[]): Promise<Map<number, LockedBalance>> {
  const ids = [...new Set(accountIds)].sort((a, b) => a - b);
  const out = new Map<number, LockedBalance>();
  for (const id of ids) {
    await tx.$executeRaw`INSERT IGNORE INTO account_balances (account_id, ledger_balance, hold_amount, version, updated_at) VALUES (${id}, 0, 0, 0, NOW(3))`;
    const rows = await tx.$queryRaw<{ account_id: number; ledger_balance: unknown; hold_amount: unknown }[]>`
      SELECT account_id, ledger_balance, hold_amount FROM account_balances WHERE account_id = ${id} FOR UPDATE`;
    out.set(id, { account_id: id, ledger_balance: D(String(rows[0].ledger_balance)), hold_amount: D(String(rows[0].hold_amount)) });
  }
  return out;
}

export async function assertPostingDateOpen(tx: Tx, businessDate: Date) {
  const fy = await tx.financial_years.findFirst({ where: { start_date: { lte: businessDate }, end_date: { gte: businessDate } } });
  if (!fy) throw unprocessable('FINANCIAL_YEAR_NOT_FOUND', `No financial year covers ${fmtDate(businessDate)}`);
  if (fy.status !== 'OPEN') throw unprocessable('FINANCIAL_YEAR_CLOSED');
  const closed = await tx.day_closings.findUnique({ where: { business_date: businessDate } });
  if (closed && closed.status === 'CLOSED') throw unprocessable('BUSINESS_DATE_CLOSED', `Business date ${fmtDate(businessDate)} is closed`);
  return fy;
}

export async function postJournal(tx: Tx, input: PostJournalInput): Promise<journal_entries> {
  if (input.lines.length < 2) throw badRequest('JOURNAL_TOO_FEW_LINES');

  // 1. normalise lines
  const lines = [] as { ledgerAccountId: number; accountId: number | null; debit: Dec; credit: Dec; narration?: string }[];
  for (const l of input.lines) {
    const ledgerAccountId = l.ledgerAccountId ?? (l.mappingKey ? await ledgerIdFor(tx, l.mappingKey) : undefined);
    if (!ledgerAccountId) throw badRequest('JOURNAL_LINE_NO_LEDGER');
    const debit = r2(l.debit ?? 0);
    const credit = r2(l.credit ?? 0);
    if (debit.isNegative() || credit.isNegative()) throw badRequest('JOURNAL_NEGATIVE_AMOUNT');
    if (debit.isZero() === credit.isZero()) throw badRequest('JOURNAL_LINE_ONE_SIDED', 'Each line must have exactly one of debit / credit');
    lines.push({ ledgerAccountId, accountId: l.accountId ?? null, debit, credit, narration: l.narration });
  }
  const totalDebit = lines.reduce((a, l) => a.plus(l.debit), ZERO);
  const totalCredit = lines.reduce((a, l) => a.plus(l.credit), ZERO);
  if (!totalDebit.equals(totalCredit)) throw unprocessable('JOURNAL_NOT_BALANCED', `Debit ${totalDebit} != credit ${totalCredit}`);

  // 2. ledger accounts must exist, be postable and active
  const ledgerIds = [...new Set(lines.map((l) => l.ledgerAccountId))];
  const ledgers = await tx.ledger_accounts.findMany({ where: { id: { in: ledgerIds } } });
  if (ledgers.length !== ledgerIds.length || ledgers.some((g) => !g.is_postable || !g.is_active)) {
    throw unprocessable('LEDGER_ACCOUNT_NOT_POSTABLE');
  }
  const ledgerById = new Map(ledgers.map((g) => [g.id, g]));

  // 3. date controls
  const fy = await assertPostingDateOpen(tx, input.businessDate);

  // 4. sub-ledger lines must hit the account's product control ledger
  const accountIds = [...new Set(lines.filter((l) => l.accountId).map((l) => l.accountId!))];
  if (accountIds.length) {
    const accounts = await tx.accounts.findMany({ where: { id: { in: accountIds } }, include: { account_type: true } });
    if (accounts.length !== accountIds.length) throw unprocessable('ACCOUNT_NOT_FOUND');
    for (const acc of accounts) {
      const control = await ledgerIdFor(tx, acc.account_type.control_mapping_key);
      for (const l of lines.filter((x) => x.accountId === acc.id)) {
        if (l.ledgerAccountId !== control) throw unprocessable('SUBLEDGER_CONTROL_MISMATCH', `Account ${acc.account_no} must post to its control ledger`);
      }
    }
  }

  // 5. lock and compute new balances
  const locked = await lockBalances(tx, accountIds);
  const deltas = new Map<number, Dec>();
  for (const l of lines.filter((x) => x.accountId)) {
    const g = ledgerById.get(l.ledgerAccountId)!;
    const effect = g.normal_balance === 'CREDIT' ? l.credit.minus(l.debit) : l.debit.minus(l.credit);
    deltas.set(l.accountId!, (deltas.get(l.accountId!) ?? ZERO).plus(effect));
  }
  for (const [accountId, delta] of deltas) {
    const b = locked.get(accountId)!;
    const next = b.ledger_balance.plus(delta);
    if (next.isNegative()) throw unprocessable('INSUFFICIENT_BALANCE');
    if (delta.isNegative() && !input.allowHoldBreach && next.lessThan(b.hold_amount)) throw unprocessable('INSUFFICIENT_BALANCE', 'Funds are under hold');
  }

  // 6. write journal (immutable) + update projection
  const entry = await tx.journal_entries.create({
    data: {
      entry_no: await dailyNumber(tx, 'JE'),
      transaction_id: input.transactionId,
      financial_year_id: fy.id,
      business_date: input.businessDate,
      narration: input.narration.slice(0, 255),
      total_debit: totalDebit,
      total_credit: totalCredit,
      reversal_of_entry_id: input.reversalOfEntryId ?? null,
      posted_by: input.postedBy,
    },
  });
  await tx.journal_lines.createMany({
    data: lines.map((l, i) => ({
      journal_entry_id: entry.id,
      line_no: i + 1,
      ledger_account_id: l.ledgerAccountId,
      account_id: l.accountId,
      debit: l.debit,
      credit: l.credit,
      narration: (l.narration ?? input.narration).slice(0, 255),
    })),
  });
  for (const [accountId, delta] of deltas) {
    if (delta.isZero()) continue;
    await tx.$executeRaw`UPDATE account_balances SET ledger_balance = ledger_balance + ${delta.toFixed(2)}, last_entry_id = ${entry.id}, version = version + 1, updated_at = NOW(3) WHERE account_id = ${accountId}`;
  }
  return entry;
}

/** Builds mirrored lines for a reversal of an existing entry. */
export async function reversalLines(tx: Tx, entryId: number): Promise<PostLine[]> {
  const existing = await tx.journal_entries.findUnique({ where: { reversal_of_entry_id: entryId } });
  if (existing) throw conflict('ALREADY_REVERSED');
  const lines = await tx.journal_lines.findMany({ where: { journal_entry_id: entryId }, orderBy: { line_no: 'asc' } });
  return lines.map((l) => ({
    ledgerAccountId: l.ledger_account_id,
    accountId: l.account_id,
    debit: l.credit,
    credit: l.debit,
    narration: `Reversal: ${l.narration ?? ''}`.slice(0, 255),
  }));
}

/** Available balance = ledger balance - active holds (- minimum balance for withdrawals). */
export function available(b: LockedBalance, minimumBalance: Dec = ZERO): Dec {
  return b.ledger_balance.minus(b.hold_amount).minus(minimumBalance);
}
