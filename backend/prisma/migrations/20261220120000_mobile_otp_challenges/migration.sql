-- CreateTable: persistent mobile OTP challenge state for self-signup
CREATE TABLE `mobile_otp_challenges` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `challenge_uuid` CHAR(36) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `purpose` VARCHAR(30) NOT NULL,
    `code_hash` CHAR(64) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `expires_at` DATETIME(3) NOT NULL,
    `verified_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `mobile_otp_challenges_challenge_uuid_key`(`challenge_uuid`),
    INDEX `mobile_otp_challenges_mobile_purpose_idx`(`mobile`, `purpose`),
    INDEX `mobile_otp_challenges_expires_at_idx`(`expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
