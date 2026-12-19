-- ---------------------------------------------------------------------
-- Read-only reporting views. Balances are always derived from the ledger.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW `v_account_balances` AS
SELECT a.id AS account_id, a.account_no, at.code AS product_code, a.status, c.id AS customer_id, c.customer_no, c.full_name,
       COALESCE(b.ledger_balance, 0) AS ledger_balance,
       COALESCE(b.hold_amount, 0) AS hold_amount,
       COALESCE(b.ledger_balance, 0) - COALESCE(b.hold_amount, 0) AS available_balance
FROM accounts a
JOIN account_types at ON at.id = a.account_type_id
JOIN customers c ON c.id = a.customer_id
LEFT JOIN account_balances b ON b.account_id = a.id;

CREATE OR REPLACE VIEW `v_trial_balance` AS
SELECT la.id AS ledger_account_id, la.code, la.name, la.account_type, la.normal_balance,
       COALESCE(SUM(jl.debit), 0) AS total_debit,
       COALESCE(SUM(jl.credit), 0) AS total_credit,
       CASE WHEN la.normal_balance = 'DEBIT' THEN COALESCE(SUM(jl.debit), 0) - COALESCE(SUM(jl.credit), 0)
            ELSE COALESCE(SUM(jl.credit), 0) - COALESCE(SUM(jl.debit), 0) END AS balance
FROM ledger_accounts la
LEFT JOIN journal_lines jl ON jl.ledger_account_id = la.id
WHERE la.is_postable = 1
GROUP BY la.id, la.code, la.name, la.account_type, la.normal_balance;

-- Rows here mean the balance projection disagrees with the ledger (must always be empty).
CREATE OR REPLACE VIEW `v_balance_projection_mismatches` AS
SELECT a.id AS account_id, a.account_no, COALESCE(b.ledger_balance, 0) AS projected_balance, COALESCE(l.ledger_sum, 0) AS ledger_sum
FROM accounts a
LEFT JOIN account_balances b ON b.account_id = a.id
LEFT JOIN (
  SELECT jl.account_id,
         SUM(CASE WHEN la.normal_balance = 'CREDIT' THEN jl.credit - jl.debit ELSE jl.debit - jl.credit END) AS ledger_sum
  FROM journal_lines jl JOIN ledger_accounts la ON la.id = jl.ledger_account_id
  WHERE jl.account_id IS NOT NULL
  GROUP BY jl.account_id
) l ON l.account_id = a.id
WHERE COALESCE(b.ledger_balance, 0) <> COALESCE(l.ledger_sum, 0);

-- Rows here mean an unbalanced journal entry exists (must always be empty).
CREATE OR REPLACE VIEW `v_unbalanced_journal_entries` AS
SELECT je.id, je.entry_no, je.business_date, SUM(jl.debit) AS debit, SUM(jl.credit) AS credit
FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
GROUP BY je.id, je.entry_no, je.business_date
HAVING SUM(jl.debit) <> SUM(jl.credit);

CREATE OR REPLACE VIEW `v_daily_transaction_summary` AS
SELECT t.business_date, t.txn_type, t.channel, COUNT(*) AS txn_count, SUM(t.amount) AS total_amount
FROM transactions t
WHERE t.status IN ('POSTED', 'REVERSED')
GROUP BY t.business_date, t.txn_type, t.channel;

CREATE OR REPLACE VIEW `v_deposit_portfolio` AS
SELECT at.code AS product_code, at.category, COUNT(a.id) AS account_count, COALESCE(SUM(b.ledger_balance), 0) AS total_balance
FROM accounts a
JOIN account_types at ON at.id = a.account_type_id
LEFT JOIN account_balances b ON b.account_id = a.id
WHERE a.status IN ('ACTIVE', 'MATURED', 'DORMANT', 'FROZEN')
GROUP BY at.code, at.category;

CREATE OR REPLACE VIEW `v_loan_outstanding` AS
SELECT l.id AS loan_id, a.account_no, c.customer_no, c.full_name, l.principal, l.interest_rate, l.emi_amount, l.status,
       COALESCE(b.ledger_balance, 0) AS principal_outstanding,
       (SELECT COUNT(*) FROM loan_repayment_schedules s
         WHERE s.loan_id = l.id AND s.status IN ('DUE', 'PARTIAL', 'OVERDUE') AND s.due_date < CURRENT_DATE) AS overdue_installments
FROM loans l
JOIN accounts a ON a.id = l.account_id
JOIN customers c ON c.id = a.customer_id
LEFT JOIN account_balances b ON b.account_id = a.id;

CREATE OR REPLACE VIEW `v_pending_approvals` AS
SELECT r.id, r.request_no, r.entity_type, r.entity_id, r.summary, r.amount, r.created_at, s.role_code AS pending_role, s.name AS step_name
FROM approval_requests r
JOIN approval_steps s ON s.workflow_id = r.workflow_id AND s.step_order = r.current_step_order
WHERE r.status = 'PENDING';
