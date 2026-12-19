import { prisma } from '../../database/prisma';
import { notFound } from '../../shared/errors';
import { D, ZERO } from '../../shared/money';
import { addDays, businessDate, dateOnly, fmtDate } from '../../shared/dates';

/**
 * Account statement derived purely from journal lines (the ledger is the
 * source of truth). Running balance is on the account's normal side.
 */
export async function accountStatement(accountId: number, fromStr?: string, toStr?: string) {
  const account = await prisma.accounts.findUnique({
    where: { id: accountId },
    include: { account_type: true, customer: { select: { id: true, customer_no: true, full_name: true } }, branch: true },
  });
  if (!account) throw notFound('ACCOUNT_NOT_FOUND');
  const to = toStr ? dateOnly(toStr) : businessDate();
  const from = fromStr ? dateOnly(fromStr) : addDays(to, -90);

  const ledgerId = (await prisma.ledger_mappings.findUniqueOrThrow({ where: { mapping_key: account.account_type.control_mapping_key } })).ledger_account_id;
  const ledger = await prisma.ledger_accounts.findUniqueOrThrow({ where: { id: ledgerId } });
  const sign = (debit: unknown, credit: unknown) => (ledger.normal_balance === 'CREDIT' ? D(String(credit)).minus(String(debit)) : D(String(debit)).minus(String(credit)));

  const openingAgg = await prisma.journal_lines.aggregate({
    where: { account_id: accountId, journal_entry: { business_date: { lt: from } } },
    _sum: { debit: true, credit: true },
  });
  const opening = sign(openingAgg._sum.debit ?? 0, openingAgg._sum.credit ?? 0);

  const lines = await prisma.journal_lines.findMany({
    where: { account_id: accountId, journal_entry: { business_date: { gte: from, lte: to } } },
    include: { journal_entry: { include: { transaction: { select: { txn_no: true, txn_type: true, channel: true, receipt_no: true, narration: true } } } } },
    orderBy: [{ journal_entry: { business_date: 'asc' } }, { journal_entry_id: 'asc' }, { line_no: 'asc' }],
  });
  let running = opening;
  const entries = lines.map((l) => {
    running = running.plus(sign(l.debit, l.credit));
    return {
      date: fmtDate(l.journal_entry.business_date),
      postedAt: l.journal_entry.posted_at,
      entryNo: l.journal_entry.entry_no,
      txnNo: l.journal_entry.transaction.txn_no,
      txnType: l.journal_entry.transaction.txn_type,
      channel: l.journal_entry.transaction.channel,
      narration: l.journal_entry.transaction.narration ?? l.narration,
      debit: D(l.debit).toFixed(2),
      credit: D(l.credit).toFixed(2),
      balance: running.toFixed(2),
    };
  });
  const totals = lines.reduce((acc, l) => ({ debit: acc.debit.plus(l.debit), credit: acc.credit.plus(l.credit) }), { debit: ZERO, credit: ZERO });
  return {
    account: { id: account.id, accountNo: account.account_no, product: account.account_type.code, productName: account.account_type.name_en, productNameMr: account.account_type.name_mr, status: account.status, branch: account.branch.name },
    customer: account.customer,
    normalSide: ledger.normal_balance,
    from: fmtDate(from),
    to: fmtDate(to),
    openingBalance: opening.toFixed(2),
    closingBalance: running.toFixed(2),
    totalDebit: totals.debit.toFixed(2),
    totalCredit: totals.credit.toFixed(2),
    entries,
  };
}
