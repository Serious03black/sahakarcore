import type { TxnChannel, TxnType } from '@prisma/client';
import type { Tx } from '../../database/prisma';
import { unprocessable } from '../../shared/errors';
import { D, type Dec } from '../../shared/money';
import { businessDate } from '../../shared/dates';

/**
 * Policy-based limits from `transaction_limits` (editable in Settings):
 *  - max_per_txn: hard ceiling -> rejected
 *  - daily_limit: per account per business day -> rejected
 *  - approval_threshold: above it the configured workflow must approve first
 * Not every withdrawal needs approval - only what the policy says.
 */
export async function evaluateLimits(tx: Tx, txnType: TxnType, channel: TxnChannel, accountId: number, amount: Dec) {
  const policy = await tx.transaction_limits.findUnique({ where: { txn_type_channel: { txn_type: txnType, channel } } });
  if (!policy || !policy.is_active) return { requiresApproval: false as const, workflowCode: null };
  if (policy.max_per_txn && amount.greaterThan(policy.max_per_txn)) {
    throw unprocessable('LIMIT_PER_TXN_EXCEEDED', `Maximum per transaction is ${policy.max_per_txn.toFixed(2)}`);
  }
  if (policy.daily_limit) {
    const agg = await tx.transactions.aggregate({
      where: { account_id: accountId, txn_type: txnType, business_date: businessDate(), status: { in: ['POSTED', 'APPROVED', 'PENDING_APPROVAL'] } },
      _sum: { amount: true },
    });
    if (D(agg._sum.amount ?? 0).plus(amount).greaterThan(policy.daily_limit)) {
      throw unprocessable('DAILY_LIMIT_EXCEEDED', `Daily limit is ${policy.daily_limit.toFixed(2)}`);
    }
  }
  const requiresApproval = policy.approval_threshold != null && amount.greaterThan(policy.approval_threshold) && !!policy.approval_workflow_code;
  return { requiresApproval, workflowCode: requiresApproval ? policy.approval_workflow_code : null };
}
