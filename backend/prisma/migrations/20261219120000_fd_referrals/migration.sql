-- AlterTable: support both CHIT and yearly FD referral commissions on referral_commissions
CREATE INDEX `referral_commissions_referred_customer_id_idx` ON `referral_commissions`(`referred_customer_id`);

DROP INDEX `referral_commissions_referred_customer_id_period_key` ON `referral_commissions`;

ALTER TABLE `referral_commissions`
    ADD COLUMN `source_type` VARCHAR(12) NOT NULL DEFAULT 'CHIT',
    ADD COLUMN `fd_account_id` INTEGER NULL,
    ADD COLUMN `fd_year` INTEGER NULL,
    ADD COLUMN `dedupe_key` VARCHAR(60) NULL;

UPDATE `referral_commissions` SET `dedupe_key` = CONCAT('CHIT:', `referred_customer_id`, ':', `period`) WHERE `dedupe_key` IS NULL;

ALTER TABLE `referral_commissions` MODIFY `dedupe_key` VARCHAR(60) NOT NULL;

CREATE UNIQUE INDEX `referral_commissions_dedupe_key_key` ON `referral_commissions`(`dedupe_key`);
CREATE INDEX `referral_commissions_fd_account_id_idx` ON `referral_commissions`(`fd_account_id`);

ALTER TABLE `referral_commissions` ADD CONSTRAINT `referral_commissions_fd_account_id_fkey` FOREIGN KEY (`fd_account_id`) REFERENCES `fd_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
