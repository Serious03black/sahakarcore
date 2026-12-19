import { z } from 'zod';
import type { Tx } from '../../database/prisma';
import { AppError, unprocessable } from '../../shared/errors';
import type { Dec } from '../../shared/money';
import { available, lockBalances, type PostLine } from '../ledger/ledger.service';
import { requireOpenCashSession } from './txn.service';

/**
 * Builds the "money side" of a product posting:
 *  CASH             -> the cashier's register ledger (requires an open cash session)
 *  SAVINGS_TRANSFER -> the customer's own active savings account (balance checked under lock)
 */
export const settlementMode = z.enum(['CASH', 'SAVINGS_TRANSFER']);
export type SettlementMode = z.infer<typeof settlementMode>;

async function savingsOf(tx: Tx, accountId: number | undefined, customerId: number) {
  if (!accountId) throw unprocessable('SAVINGS_ACCOUNT_REQUIRED');
  const acc = await tx.accounts.findFirst({ where: { id: accountId, customer_id: customerId, status: 'ACTIVE' }, include: { account_type: true } });
  if (!acc || acc.account_type.category !== 'SAVINGS') throw unprocessable('SAVINGS_ACCOUNT_INVALID');
  return acc;
}

/** Money coming IN to the institution for a product (debit side). */
export async function incomingLeg(tx: Tx, mode: SettlementMode, userId: number, customerId: number, amount: Dec, savingsAccountId?: number) {
  if (mode === 'CASH') {
    const session = await requireOpenCashSession(tx, userId);
    return { line: { ledgerAccountId: session.cash_register.ledger_account_id, debit: amount } as PostLine, cashSessionId: session.id, counterAccountId: null as number | null, channel: 'CASH' as const };
  }
  const acc = await savingsOf(tx, savingsAccountId, customerId);
  const bal = (await lockBalances(tx, [acc.id])).get(acc.id)!;
  if (available(bal, acc.minimum_balance).lessThan(amount)) throw unprocessable('INSUFFICIENT_BALANCE');
  return { line: { mappingKey: 'SAVINGS_DEPOSITS', accountId: acc.id, debit: amount } as PostLine, cashSessionId: null, counterAccountId: acc.id, channel: 'TRANSFER' as const };
}

/** Money going OUT to the customer (credit side). */
export async function outgoingLeg(tx: Tx, mode: SettlementMode, userId: number, customerId: number, amount: Dec, savingsAccountId?: number) {
  if (mode === 'CASH') {
    const session = await requireOpenCashSession(tx, userId);
    return { line: { ledgerAccountId: session.cash_register.ledger_account_id, credit: amount } as PostLine, cashSessionId: session.id, counterAccountId: null as number | null, channel: 'CASH' as const };
  }
  const acc = await savingsOf(tx, savingsAccountId, customerId);
  return { line: { mappingKey: 'SAVINGS_DEPOSITS', accountId: acc.id, credit: amount } as PostLine, cashSessionId: null, counterAccountId: acc.id, channel: 'TRANSFER' as const };
}

/** Lock an account's balance row and return the current ledger balance. */
export async function balanceOf(tx: Tx, accountId: number) {
  return (await lockBalances(tx, [accountId])).get(accountId)!.ledger_balance;
}

/** Cash legs additionally require the cashier permission (and an open session, checked at posting). */
export function assertModeAllowed(permissions: Set<string>, mode: SettlementMode | 'RENEW', direction: 'IN' | 'OUT') {
  if (mode !== 'CASH') return;
  const needed = direction === 'IN' ? 'cash.deposit' : 'cash.withdraw';
  if (!permissions.has(needed)) throw new AppError(403, 'CASH_PERMISSION_REQUIRED', `${needed} is required for cash settlement`);
}
