-- AlterTable: encrypted staff password storage for CEO/Manager credential view
ALTER TABLE `employees` ADD COLUMN `staff_password_enc` TEXT NULL;

-- AlterTable: FD sourcing staff attribution on applications and FD accounts
ALTER TABLE `account_applications` ADD COLUMN `sourced_by_employee_id` INTEGER NULL;
CREATE INDEX `account_applications_sourced_by_employee_id_idx` ON `account_applications`(`sourced_by_employee_id`);
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_sourced_by_employee_id_fkey` FOREIGN KEY (`sourced_by_employee_id`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `fd_accounts` ADD COLUMN `sourced_by_employee_id` INTEGER NULL;
CREATE INDEX `fd_accounts_sourced_by_employee_id_idx` ON `fd_accounts`(`sourced_by_employee_id`);
ALTER TABLE `fd_accounts` ADD CONSTRAINT `fd_accounts_sourced_by_employee_id_fkey` FOREIGN KEY (`sourced_by_employee_id`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: yearly staff FD sourcing commissions
CREATE TABLE `staff_fd_commissions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employee_id` INTEGER NOT NULL,
    `role_code` VARCHAR(40) NOT NULL,
    `fd_account_id` INTEGER NOT NULL,
    `fd_year` INTEGER NOT NULL,
    `dedupe_key` VARCHAR(60) NOT NULL,
    `period` CHAR(7) NOT NULL,
    `principal` DECIMAL(18, 2) NOT NULL,
    `rate_percent` DECIMAL(7, 4) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `status` ENUM('ACCRUED', 'PAID') NOT NULL DEFAULT 'ACCRUED',
    `paid_by` INTEGER NULL,
    `paid_at` DATETIME(3) NULL,
    `payment_note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `staff_fd_commissions_dedupe_key_key`(`dedupe_key`),
    INDEX `staff_fd_commissions_employee_id_period_idx`(`employee_id`, `period`),
    INDEX `staff_fd_commissions_fd_account_id_idx`(`fd_account_id`),
    INDEX `staff_fd_commissions_status_idx`(`status`),
    INDEX `staff_fd_commissions_paid_by_idx`(`paid_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `staff_fd_commissions` ADD CONSTRAINT `staff_fd_commissions_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `staff_fd_commissions` ADD CONSTRAINT `staff_fd_commissions_fd_account_id_fkey` FOREIGN KEY (`fd_account_id`) REFERENCES `fd_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `staff_fd_commissions` ADD CONSTRAINT `staff_fd_commissions_paid_by_fkey` FOREIGN KEY (`paid_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `staff_fd_commissions` ADD CONSTRAINT `chk_sfc_amounts` CHECK (`principal` > 0 AND `rate_percent` >= 0 AND `rate_percent` <= 100 AND `amount` >= 0 AND `fd_year` >= 1);
