-- ---------------------------------------------------------------------
-- Stored procedures: READ-ONLY reporting helpers only.
-- All posting logic stays in the application ledger engine so it is
-- tested in one place. Run with the mysql CLI (uses DELIMITER).
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_trial_balance`;
DROP PROCEDURE IF EXISTS `sp_verify_ledger_integrity`;
DROP PROCEDURE IF EXISTS `sp_account_statement`;

DELIMITER $$

-- Trial balance as at a business date (inclusive).
CREATE PROCEDURE `sp_trial_balance`(IN p_as_of DATE)
BEGIN
  SELECT la.code, la.name, la.account_type, la.normal_balance,
         COALESCE(SUM(jl.debit), 0)  AS total_debit,
         COALESCE(SUM(jl.credit), 0) AS total_credit
  FROM ledger_accounts la
  LEFT JOIN journal_lines jl ON jl.ledger_account_id = la.id
  LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id
  WHERE la.is_postable = 1 AND (je.id IS NULL OR je.business_date <= p_as_of)
  GROUP BY la.id, la.code, la.name, la.account_type, la.normal_balance
  ORDER BY la.code;
END$$

-- Returns three result sets that must all be empty on a healthy ledger.
CREATE PROCEDURE `sp_verify_ledger_integrity`()
BEGIN
  SELECT 'UNBALANCED_ENTRIES' AS check_name, v.* FROM v_unbalanced_journal_entries v;
  SELECT 'PROJECTION_MISMATCHES' AS check_name, v.* FROM v_balance_projection_mismatches v;
  SELECT 'GLOBAL_TOTALS' AS check_name, SUM(debit) AS total_debit, SUM(credit) AS total_credit,
         SUM(debit) - SUM(credit) AS difference
  FROM journal_lines
  HAVING SUM(debit) <> SUM(credit);
END$$

-- Customer account statement between two dates with running balance.
CREATE PROCEDURE `sp_account_statement`(IN p_account_id INT, IN p_from DATE, IN p_to DATE)
BEGIN
  SELECT je.business_date, je.entry_no, t.txn_no, t.txn_type, jl.narration, jl.debit, jl.credit,
         SUM(CASE WHEN la.normal_balance = 'CREDIT' THEN jl.credit - jl.debit ELSE jl.debit - jl.credit END)
           OVER (ORDER BY je.business_date, je.id, jl.line_no) AS running_balance
  FROM journal_lines jl
  JOIN journal_entries je ON je.id = jl.journal_entry_id
  JOIN transactions t ON t.id = je.transaction_id
  JOIN ledger_accounts la ON la.id = jl.ledger_account_id
  WHERE jl.account_id = p_account_id AND je.business_date BETWEEN p_from AND p_to
  ORDER BY je.business_date, je.id, jl.line_no;
END$$

DELIMITER ;
