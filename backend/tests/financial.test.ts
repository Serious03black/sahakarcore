import { describe, expect, it, beforeAll } from 'vitest';
import { as, balance, deposit, ensureCashSession, fundedCustomer, idem, ledgerIsBalanced, prisma, team, type Team } from './helpers';

let t: Team;
beforeAll(async () => {
  t = await team();
  await ensureCashSession(t);
});

describe('cash deposits and withdrawals', () => {
  it('deposit posts a balanced journal, a receipt, and updates the balance', async () => {
    const { savingsId } = await fundedCustomer(t, '0');
    const txn = await deposit(t, savingsId, '1234.56');
    expect(txn.status).toBe('POSTED');
    expect(txn.receipt_no).toMatch(/^RCT/);
    expect((await balance(savingsId)).ledger).toBe('1234.56');
    const je = await prisma.journal_entries.findFirstOrThrow({ where: { transaction_id: txn.id }, include: { lines: true } });
    const dr = je.lines.reduce((s, l) => s + Number(l.debit), 0);
    const cr = je.lines.reduce((s, l) => s + Number(l.credit), 0);
    expect(dr).toBe(cr);
    const receipt = await as(t.cashier).get(`/api/v1/transactions/${txn.id}/receipt`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.data.amount).toBe('1234.56');
  });

  it('is idempotent: the same key returns the original transaction and posts once', async () => {
    const { savingsId } = await fundedCustomer(t, '0');
    const key = idem();
    const a = await as(t.cashier).post('/api/v1/cashier/deposits', { accountId: savingsId, amount: '500.00', idempotencyKey: key });
    const b = await as(t.cashier).post('/api/v1/cashier/deposits', { accountId: savingsId, amount: '500.00', idempotencyKey: key });
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(b.body.data.replayed).toBe(true);
    expect((await balance(savingsId)).ledger).toBe('500.00');
    const conflictingReuse = await as(t.cashier).post('/api/v1/cashier/deposits', { accountId: savingsId, amount: '999.00', idempotencyKey: key });
    expect(conflictingReuse.status).toBe(409);
  });

  it('concurrent deposits with the same key post exactly once', async () => {
    const { savingsId } = await fundedCustomer(t, '0');
    const key = idem();
    const rs = await Promise.all(Array.from({ length: 5 }, () => as(t.cashier).post('/api/v1/cashier/deposits', { accountId: savingsId, amount: '100.00', idempotencyKey: key })));
    expect(new Set(rs.filter((r) => r.status < 300).map((r) => r.body.data.id)).size).toBe(1);
    expect((await balance(savingsId)).ledger).toBe('100.00');
  });

  it('concurrent withdrawals can never overdraw the account', async () => {
    const { savingsId } = await fundedCustomer(t, '10500.00'); // min balance 500 → 10000 available
    const rs = await Promise.all(Array.from({ length: 6 }, () => as(t.cashier).post('/api/v1/cashier/withdrawals', { accountId: savingsId, amount: '3000.00', idempotencyKey: idem() })));
    expect(rs.filter((r) => r.status === 201).length).toBe(3);
    expect((await balance(savingsId)).ledger).toBe('1500.00');
    expect(await ledgerIsBalanced()).toBe(true);
  });

  it('respects the minimum balance', async () => {
    const { savingsId } = await fundedCustomer(t, '1000.00');
    const r = await as(t.cashier).post('/api/v1/cashier/withdrawals', { accountId: savingsId, amount: '600.00', idempotencyKey: idem() });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('INSUFFICIENT_BALANCE');
  });

  it('rejects float / malformed / negative amounts', async () => {
    const { savingsId } = await fundedCustomer(t, '0');
    for (const amount of [10.5, '10.555', '-5.00', '0.00', '1e3', 'abc']) {
      const r = await as(t.cashier).post('/api/v1/cashier/deposits', { accountId: savingsId, amount, idempotencyKey: idem() });
      expect(r.status, `amount ${amount}`).toBe(422);
    }
  });

  it('a CSA cannot post cash', async () => {
    const { savingsId } = await fundedCustomer(t, '0');
    const r = await as(t.csa).post('/api/v1/cashier/deposits', { accountId: savingsId, amount: '10.00', idempotencyKey: idem() });
    expect(r.status).toBe(403);
  });
});

describe('policy-based withdrawal approval', () => {
  it('above the threshold: pending + hold → Manager approval → cashier pays', async () => {
    const { savingsId } = await fundedCustomer(t, '300000.00');
    const w = await as(t.cashier).post('/api/v1/cashier/withdrawals', { accountId: savingsId, amount: '250000.00', idempotencyKey: idem() });
    expect(w.status).toBe(202);
    expect(w.body.data.status).toBe('PENDING_APPROVAL');
    expect(await balance(savingsId)).toEqual({ ledger: '300000.00', hold: '250000.00' });

    // the held money cannot be withdrawn twice meanwhile
    const again = await as(t.cashier).post('/api/v1/cashier/withdrawals', { accountId: savingsId, amount: '50000.00', idempotencyKey: idem() });
    expect(again.status).toBe(422);

    // cashier cannot pay before approval
    expect((await as(t.cashier).post(`/api/v1/cashier/withdrawals/${w.body.data.id}/pay`)).status).toBe(409);
    expect((await as(t.manager).post(`/api/v1/approvals/${w.body.data.approval_request_id}/approve`, {})).status).toBe(200);
    const paid = await as(t.cashier).post(`/api/v1/cashier/withdrawals/${w.body.data.id}/pay`);
    expect(paid.status).toBe(200);
    expect(paid.body.data.status).toBe('POSTED');
    expect(await balance(savingsId)).toEqual({ ledger: '50000.00', hold: '0.00' });
  });

  it('below the threshold: posts immediately without CEO/Manager', async () => {
    const { savingsId } = await fundedCustomer(t, '20000.00');
    const w = await as(t.cashier).post('/api/v1/cashier/withdrawals', { accountId: savingsId, amount: '5000.00', idempotencyKey: idem() });
    expect(w.status).toBe(201);
    expect(w.body.data.status).toBe('POSTED');
  });

  it('a rejected withdrawal releases the hold', async () => {
    const { savingsId } = await fundedCustomer(t, '300000.00');
    const w = await as(t.cashier).post('/api/v1/cashier/withdrawals', { accountId: savingsId, amount: '210000.00', idempotencyKey: idem() });
    expect((await as(t.manager).post(`/api/v1/approvals/${w.body.data.approval_request_id}/reject`, { comments: 'Verify identity' })).status).toBe(200);
    expect(await balance(savingsId)).toEqual({ ledger: '300000.00', hold: '0.00' });
  });
});

describe('reversals and ledger immutability', () => {
  it('reversal requires Manager approval and posts an opposite entry (original kept)', async () => {
    const { savingsId } = await fundedCustomer(t, '0');
    const txn = await deposit(t, savingsId, '700.00');
    const req = await as(t.cashier).post(`/api/v1/transactions/${txn.id}/reversal-request`, { reason: 'Wrong account keyed' });
    expect(req.status).toBe(201);
    expect((await balance(savingsId)).ledger).toBe('700.00');
    expect((await as(t.manager).post(`/api/v1/approvals/${req.body.data.approval_request_id ?? req.body.data.id}/approve`, {})).status).toBe(200);
    expect((await balance(savingsId)).ledger).toBe('0.00');
    const original = await prisma.transactions.findUniqueOrThrow({ where: { id: txn.id }, include: { reversed_by: true } });
    expect(original.status).toBe('REVERSED');
    expect(original.reversed_by?.status).toBe('POSTED');
    expect(await prisma.journal_entries.count({ where: { transaction_id: txn.id } })).toBe(1);
    expect(await ledgerIsBalanced()).toBe(true);
  });

  it('database triggers block UPDATE/DELETE of journal rows', async () => {
    const line = await prisma.journal_lines.findFirstOrThrow();
    await expect(prisma.$executeRaw`UPDATE journal_lines SET debit = debit + 1 WHERE id = ${line.id}`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM journal_lines WHERE id = ${line.id}`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM journal_entries WHERE id = ${line.journal_entry_id}`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM transactions WHERE id IS NOT NULL LIMIT 1`).rejects.toThrow();
  });

  it('CHECK constraints reject a two-sided journal line', async () => {
    const line = await prisma.journal_lines.findFirstOrThrow();
    await expect(
      prisma.$executeRaw`INSERT INTO journal_lines (journal_entry_id, ledger_account_id, debit, credit) VALUES (${line.journal_entry_id}, ${line.ledger_account_id}, 1, 1)`,
    ).rejects.toThrow();
  });

  it('trial balance and reconciliation agree after all of the above', async () => {
    const tb = await as(t.manager).get('/api/v1/ledger/trial-balance');
    expect(tb.status).toBe(200);
    expect(tb.body.data.balanced).toBe(true);
    expect(tb.body.data.totalDebit).toBe(tb.body.data.totalCredit);
    const rec = await as(t.manager).post('/api/v1/ledger/reconcile');
    expect(rec.status).toBe(200);
    expect(rec.body.data.status).toBe('OK');
  });
});
