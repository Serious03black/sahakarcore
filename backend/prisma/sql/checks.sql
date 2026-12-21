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
ALTER TABLE `staff_fd_commissions` ADD CONSTRAINT `chk_sfc_amounts` CHECK (`principal` > 0 AND `rate_percent` >= 0 AND `rate_percent` <= 100 AND `amount` >= 0 AND `fd_year` >= 1);
ALTER TABLE `referral_commissions` ADD CONSTRAINT `chk_rc_amounts` CHECK (`base_amount` > 0 AND `amount` > 0 AND `rate_percent` > 0 AND `rate_percent` <= 100);
ALTER TABLE `sales_performance` ADD CONSTRAINT `chk_sp_non_negative` CHECK (`customers_acquired` >= 0 AND `sales_amount` >= 0);
ALTER TABLE `sales_customer_records` ADD CONSTRAINT `chk_scr_investment` CHECK (`investment_amount` IS NULL OR `investment_amount` >= 0);
