-- AlterTable
ALTER TABLE `customers` ADD COLUMN `referral_code` VARCHAR(12) NULL,
    ADD COLUMN `referred_at` DATETIME(3) NULL,
    ADD COLUMN `referred_by_customer_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `transaction_limits` MODIFY `txn_type` ENUM('CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'ONLINE_DEPOSIT', 'ONLINE_WITHDRAWAL', 'TRANSFER', 'FD_FUNDING', 'FD_CLOSURE', 'RD_INSTALLMENT', 'RD_CLOSURE', 'DD_COLLECTION', 'DD_CLOSURE', 'CHIT_INSTALLMENT', 'CHIT_PRIZE_PAYOUT', 'LOAN_DISBURSEMENT', 'LOAN_REPAYMENT', 'LOAN_FORECLOSURE', 'INTEREST_CREDIT', 'CASH_DIFFERENCE', 'REVERSAL', 'REFERRAL_COMMISSION') NOT NULL;

-- AlterTable
ALTER TABLE `transactions` MODIFY `txn_type` ENUM('CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'ONLINE_DEPOSIT', 'ONLINE_WITHDRAWAL', 'TRANSFER', 'FD_FUNDING', 'FD_CLOSURE', 'RD_INSTALLMENT', 'RD_CLOSURE', 'DD_COLLECTION', 'DD_CLOSURE', 'CHIT_INSTALLMENT', 'CHIT_PRIZE_PAYOUT', 'LOAN_DISBURSEMENT', 'LOAN_REPAYMENT', 'LOAN_FORECLOSURE', 'INTEREST_CREDIT', 'CASH_DIFFERENCE', 'REVERSAL', 'REFERRAL_COMMISSION') NOT NULL;

-- CreateTable
CREATE TABLE `referral_commissions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `referrer_customer_id` INTEGER NOT NULL,
    `referred_customer_id` INTEGER NOT NULL,
    `period` CHAR(7) NOT NULL,
    `base_amount` DECIMAL(18, 2) NOT NULL,
    `rate_percent` DECIMAL(7, 4) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `status` ENUM('PENDING_ACCOUNT', 'CREDITED') NOT NULL DEFAULT 'PENDING_ACCOUNT',
    `credited_account_id` INTEGER NULL,
    `transaction_id` INTEGER NULL,
    `credited_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `referral_commissions_transaction_id_key`(`transaction_id`),
    INDEX `referral_commissions_referrer_customer_id_period_idx`(`referrer_customer_id`, `period`),
    INDEX `referral_commissions_status_idx`(`status`),
    INDEX `referral_commissions_credited_account_id_idx`(`credited_account_id`),
    UNIQUE INDEX `referral_commissions_referred_customer_id_period_key`(`referred_customer_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sales_performance` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employee_id` INTEGER NOT NULL,
    `period` CHAR(7) NOT NULL,
    `customers_acquired` INTEGER NOT NULL DEFAULT 0,
    `sales_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `notes` VARCHAR(255) NULL,
    `recorded_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `sales_performance_period_idx`(`period`),
    INDEX `sales_performance_recorded_by_idx`(`recorded_by`),
    UNIQUE INDEX `sales_performance_employee_id_period_key`(`employee_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sales_customer_records` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `owner_employee_id` INTEGER NOT NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `email` VARCHAR(160) NULL,
    `address` VARCHAR(255) NULL,
    `city` VARCHAR(80) NULL,
    `product_interest` VARCHAR(40) NULL,
    `investment_amount` DECIMAL(18, 2) NULL,
    `acquired_on` DATE NULL,
    `customer_ref` VARCHAR(20) NULL,
    `notes` VARCHAR(1000) NULL,
    `created_by` INTEGER NOT NULL,
    `updated_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `deleted_by` INTEGER NULL,

    INDEX `sales_customer_records_owner_employee_id_deleted_at_idx`(`owner_employee_id`, `deleted_at`),
    INDEX `sales_customer_records_mobile_idx`(`mobile`),
    INDEX `sales_customer_records_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `customers_referral_code_key` ON `customers`(`referral_code`);

-- CreateIndex
CREATE INDEX `customers_referred_by_customer_id_idx` ON `customers`(`referred_by_customer_id`);

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_referred_by_customer_id_fkey` FOREIGN KEY (`referred_by_customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `referral_commissions` ADD CONSTRAINT `referral_commissions_referrer_customer_id_fkey` FOREIGN KEY (`referrer_customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `referral_commissions` ADD CONSTRAINT `referral_commissions_referred_customer_id_fkey` FOREIGN KEY (`referred_customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `referral_commissions` ADD CONSTRAINT `referral_commissions_credited_account_id_fkey` FOREIGN KEY (`credited_account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `referral_commissions` ADD CONSTRAINT `referral_commissions_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sales_performance` ADD CONSTRAINT `sales_performance_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sales_performance` ADD CONSTRAINT `sales_performance_recorded_by_fkey` FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sales_customer_records` ADD CONSTRAINT `sales_customer_records_owner_employee_id_fkey` FOREIGN KEY (`owner_employee_id`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sales_customer_records` ADD CONSTRAINT `sales_customer_records_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------
-- CHECK constraints (kept identical to prisma/sql/checks.sql)
-- ---------------------------------------------------------------------
ALTER TABLE `referral_commissions` ADD CONSTRAINT `chk_rc_amounts` CHECK (`base_amount` > 0 AND `amount` > 0 AND `rate_percent` > 0 AND `rate_percent` <= 100);
ALTER TABLE `sales_performance` ADD CONSTRAINT `chk_sp_non_negative` CHECK (`customers_acquired` >= 0 AND `sales_amount` >= 0);
ALTER TABLE `sales_customer_records` ADD CONSTRAINT `chk_scr_investment` CHECK (`investment_amount` IS NULL OR `investment_amount` >= 0);
