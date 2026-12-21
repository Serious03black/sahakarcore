-- AlterTable: add CURRENT to account_types.category enum
ALTER TABLE `account_types` MODIFY `category` ENUM('SAVINGS', 'CURRENT', 'RECURRING_DEPOSIT', 'FIXED_DEPOSIT', 'DAILY_DEPOSIT', 'CHIT_FUND', 'LOAN') NOT NULL;
