-- Generated from prisma/sql/checks.sql, triggers.sql and views.sql (npm run db:sql keeps database/*.sql in sync).
-- ---------------------------------------------------------------------
-- CHECK constraints (MySQL 8.0.16+ / MariaDB 10.2+ enforce them).
-- Last line of defence; the application validates the same rules first.
-- ---------------------------------------------------------------------
ALTER TABLE `journal_lines` ADD CONSTRAINT `chk_jl_one_side` CHECK ((`debit` > 0 AND `credit` = 0) OR (`credit` > 0 AND `debit` = 0));
ALTER TABLE `journal_entries` ADD CONSTRAINT `chk_je_balanced` CHECK (`total_debit` = `total_credit` AND `total_debit` > 0);
ALTER TABLE `transactions` ADD CONSTRAINT `chk_txn_amount_positive` CHECK (`amount` > 0);
ALTER TABLE `account_balances` ADD CONSTRAINT `chk_ab_non_negative` CHECK (`ledger_balance` >= 0 AND `hold_amount` >= 0);
ALTER TABLE `account_holds` ADD CONSTRAINT `chk_hold_amount_positive` CHECK (`amount` > 0);
ALTER TABLE `nominees` ADD CONSTRAINT `chk_nominee_share` CHECK (`share_percent` > 0 AND `share_percent` <= 100);
ALTER TABLE `fd_accounts` ADD CONSTRAINT `chk_fd_principal` CHECK (`principal` > 0 AND `tenure_months` > 0);
ALTER TABLE `rd_accounts` ADD CONSTRAINT `chk_rd_installment` CHECK (`installment_amount` > 0 AND `tenure_months` > 0);
ALTER TABLE `rd_installments` ADD CONSTRAINT `chk_rdi_amounts` CHECK (`amount` > 0 AND `paid_amount` >= 0 AND `penalty_amount` >= 0);
ALTER TABLE `daily_deposit_accounts` ADD CONSTRAINT `chk_dd_amount` CHECK (`daily_amount` > 0);
ALTER TABLE `deposit_collection_entries` ADD CONSTRAINT `chk_dce_amount` CHECK (`amount` > 0);
ALTER TABLE `chit_installments` ADD CONSTRAINT `chk_ci_amounts` CHECK (`gross_amount` > 0 AND `net_amount` >= 0 AND `paid_amount` >= 0);
ALTER TABLE `chit_bids` ADD CONSTRAINT `chk_bid_discount` CHECK (`discount_amount` >= 0);
ALTER TABLE `loans` ADD CONSTRAINT `chk_loan_amounts` CHECK (`principal` > 0 AND `tenure_months` > 0 AND `emi_amount` > 0);
ALTER TABLE `loan_applications` ADD CONSTRAINT `chk_la_amount` CHECK (`amount_requested` > 0 AND `tenure_months` > 0);
ALTER TABLE `loan_repayments` ADD CONSTRAINT `chk_lr_amount` CHECK (`amount` > 0);
ALTER TABLE `payment_requests` ADD CONSTRAINT `chk_pr_amount` CHECK (`amount` > 0);
ALTER TABLE `cash_sessions` ADD CONSTRAINT `chk_cs_opening` CHECK (`opening_balance` >= 0);
ALTER TABLE `cash_movements` ADD CONSTRAINT `chk_cm_amount` CHECK (`amount` > 0);
ALTER TABLE `approval_steps` ADD CONSTRAINT `chk_step_order` CHECK (`step_order` > 0);
ALTER TABLE `employee_permissions` ADD CONSTRAINT `chk_ep_effect` CHECK (`effect` IN ('GRANT', 'DENY'));
ALTER TABLE `users` ADD CONSTRAINT `chk_user_language` CHECK (`preferred_language` IN ('en', 'mr'));
ALTER TABLE `account_holders` ADD CONSTRAINT `chk_holder_type` CHECK (`holder_type` IN ('PRIMARY', 'JOINT'));

-- ---------------------------------------------------------------------
-- Database-level immutability safeguards.
-- Posted journal entries / lines, approval actions and audit logs can
-- never be updated or deleted: corrections are made with reversal
-- entries. Business rules themselves live in the application layer.
-- Each trigger is a single statement (no DELIMITER needed).
-- ---------------------------------------------------------------------
CREATE TRIGGER `trg_journal_entries_no_update` BEFORE UPDATE ON `journal_entries` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'journal_entries are immutable: post a reversal entry instead';
CREATE TRIGGER `trg_journal_entries_no_delete` BEFORE DELETE ON `journal_entries` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'journal_entries cannot be deleted';
CREATE TRIGGER `trg_journal_lines_no_update` BEFORE UPDATE ON `journal_lines` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'journal_lines are immutable: post a reversal entry instead';
CREATE TRIGGER `trg_journal_lines_no_delete` BEFORE DELETE ON `journal_lines` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'journal_lines cannot be deleted';
CREATE TRIGGER `trg_approval_actions_no_update` BEFORE UPDATE ON `approval_actions` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'approval_actions are append-only';
CREATE TRIGGER `trg_approval_actions_no_delete` BEFORE DELETE ON `approval_actions` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'approval_actions are append-only';
CREATE TRIGGER `trg_audit_logs_no_update` BEFORE UPDATE ON `audit_logs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs are append-only';
CREATE TRIGGER `trg_audit_logs_no_delete` BEFORE DELETE ON `audit_logs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs are append-only';
CREATE TRIGGER `trg_transactions_no_delete` BEFORE DELETE ON `transactions` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'financial transactions cannot be deleted';
CREATE TRIGGER `trg_day_closings_no_delete` BEFORE DELETE ON `day_closings` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'day closings cannot be deleted';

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
