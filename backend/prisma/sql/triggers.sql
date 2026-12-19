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
