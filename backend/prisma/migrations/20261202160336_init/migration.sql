-- CreateTable
CREATE TABLE `branches` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(10) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `address` VARCHAR(255) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `branches_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `roles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(255) NULL,
    `rank` INTEGER NOT NULL DEFAULT 0,
    `is_system` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `roles_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `permissions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(80) NOT NULL,
    `module` VARCHAR(40) NOT NULL,
    `description` VARCHAR(255) NULL,

    UNIQUE INDEX `permissions_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `role_permissions` (
    `role_id` INTEGER NOT NULL,
    `permission_id` INTEGER NOT NULL,

    INDEX `role_permissions_permission_id_idx`(`permission_id`),
    PRIMARY KEY (`role_id`, `permission_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `users` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(60) NOT NULL,
    `email` VARCHAR(160) NULL,
    `mobile` VARCHAR(15) NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `user_type` ENUM('EMPLOYEE', 'CUSTOMER') NOT NULL,
    `status` ENUM('PENDING_ACTIVATION', 'ACTIVE', 'LOCKED', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `mfa_enabled` BOOLEAN NOT NULL DEFAULT false,
    `mfa_secret_enc` VARCHAR(255) NULL,
    `failed_login_count` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,
    `must_change_password` BOOLEAN NOT NULL DEFAULT false,
    `password_changed_at` DATETIME(3) NULL,
    `last_login_at` DATETIME(3) NULL,
    `preferred_language` VARCHAR(5) NOT NULL DEFAULT 'en',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `users_username_key`(`username`),
    INDEX `users_mobile_idx`(`mobile`),
    INDEX `users_email_idx`(`email`),
    INDEX `users_user_type_status_idx`(`user_type`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_roles` (
    `user_id` INTEGER NOT NULL,
    `role_id` INTEGER NOT NULL,
    `assigned_by` INTEGER NULL,
    `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_roles_role_id_idx`(`role_id`),
    INDEX `user_roles_assigned_by_idx`(`assigned_by`),
    PRIMARY KEY (`user_id`, `role_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `login_sessions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `session_uuid` CHAR(36) NOT NULL,
    `user_id` INTEGER NOT NULL,
    `audience` VARCHAR(20) NOT NULL,
    `ip_address` VARCHAR(45) NULL,
    `user_agent` VARCHAR(255) NULL,
    `mfa_verified` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revoked_at` DATETIME(3) NULL,
    `revoke_reason` VARCHAR(100) NULL,

    UNIQUE INDEX `login_sessions_session_uuid_key`(`session_uuid`),
    INDEX `login_sessions_user_id_revoked_at_idx`(`user_id`, `revoked_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `refresh_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `session_id` INTEGER NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `family_id` CHAR(36) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `used_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,
    `replaced_by_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `refresh_tokens_token_hash_key`(`token_hash`),
    UNIQUE INDEX `refresh_tokens_replaced_by_id_key`(`replaced_by_id`),
    INDEX `refresh_tokens_user_id_idx`(`user_id`),
    INDEX `refresh_tokens_session_id_idx`(`session_id`),
    INDEX `refresh_tokens_family_id_idx`(`family_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `password_reset_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `purpose` VARCHAR(20) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `used_at` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `password_reset_tokens_token_hash_key`(`token_hash`),
    INDEX `password_reset_tokens_user_id_purpose_idx`(`user_id`, `purpose`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employees` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `employee_code` VARCHAR(20) NOT NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `designation` VARCHAR(80) NULL,
    `branch_id` INTEGER NOT NULL,
    `reports_to_id` INTEGER NULL,
    `status` ENUM('ACTIVE', 'SUSPENDED', 'EXITED') NOT NULL DEFAULT 'ACTIVE',
    `joined_on` DATE NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `employees_user_id_key`(`user_id`),
    UNIQUE INDEX `employees_employee_code_key`(`employee_code`),
    INDEX `employees_branch_id_idx`(`branch_id`),
    INDEX `employees_reports_to_id_idx`(`reports_to_id`),
    INDEX `employees_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employee_profiles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employee_id` INTEGER NOT NULL,
    `date_of_birth` DATE NULL,
    `gender` ENUM('MALE', 'FEMALE', 'OTHER') NULL,
    `address` VARCHAR(255) NULL,
    `emergency_contact` VARCHAR(60) NULL,
    `qualification` VARCHAR(120) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `employee_profiles_employee_id_key`(`employee_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employee_permissions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employee_id` INTEGER NOT NULL,
    `permission_id` INTEGER NOT NULL,
    `effect` VARCHAR(5) NOT NULL,
    `granted_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `employee_permissions_permission_id_idx`(`permission_id`),
    UNIQUE INDEX `employee_permissions_employee_id_permission_id_key`(`employee_id`, `permission_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employee_activity_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employee_id` INTEGER NOT NULL,
    `activity` VARCHAR(80) NOT NULL,
    `entity_type` VARCHAR(40) NULL,
    `entity_id` VARCHAR(40) NULL,
    `details` VARCHAR(500) NULL,
    `ip_address` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `employee_activity_logs_employee_id_created_at_idx`(`employee_id`, `created_at`),
    INDEX `employee_activity_logs_activity_idx`(`activity`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_no` VARCHAR(20) NOT NULL,
    `user_id` INTEGER NULL,
    `branch_id` INTEGER NOT NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `date_of_birth` DATE NOT NULL,
    `gender` ENUM('MALE', 'FEMALE', 'OTHER') NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `email` VARCHAR(160) NULL,
    `occupation` VARCHAR(80) NULL,
    `annual_income` DECIMAL(18, 2) NULL,
    `status` ENUM('REGISTERED', 'KYC_PENDING', 'ACTIVE', 'INACTIVE', 'BLOCKED') NOT NULL DEFAULT 'REGISTERED',
    `kyc_status` ENUM('PENDING', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `customers_customer_no_key`(`customer_no`),
    UNIQUE INDEX `customers_user_id_key`(`user_id`),
    INDEX `customers_mobile_idx`(`mobile`),
    INDEX `customers_full_name_idx`(`full_name`),
    INDEX `customers_branch_id_idx`(`branch_id`),
    INDEX `customers_status_idx`(`status`),
    INDEX `customers_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_addresses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `address_type` VARCHAR(12) NOT NULL,
    `line1` VARCHAR(160) NOT NULL,
    `line2` VARCHAR(160) NULL,
    `city` VARCHAR(80) NOT NULL,
    `district` VARCHAR(80) NULL,
    `state` VARCHAR(80) NOT NULL,
    `pincode` VARCHAR(10) NOT NULL,
    `is_primary` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_addresses_customer_id_idx`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_kyc` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `id_type` VARCHAR(20) NOT NULL,
    `id_number_enc` VARCHAR(255) NOT NULL,
    `id_number_last4` VARCHAR(4) NOT NULL,
    `id_number_hash` CHAR(64) NOT NULL,
    `status` ENUM('PENDING', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `verified_by` INTEGER NULL,
    `verified_at` DATETIME(3) NULL,
    `remarks` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_kyc_customer_id_idx`(`customer_id`),
    UNIQUE INDEX `customer_kyc_id_type_id_number_hash_key`(`id_type`, `id_number_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_documents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `kyc_id` INTEGER NULL,
    `doc_type` VARCHAR(20) NOT NULL,
    `original_name` VARCHAR(200) NOT NULL,
    `storage_key` VARCHAR(120) NOT NULL,
    `mime_type` VARCHAR(80) NOT NULL,
    `size_bytes` INTEGER NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `encryption_iv` VARCHAR(32) NOT NULL,
    `auth_tag` VARCHAR(32) NOT NULL,
    `uploaded_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `customer_documents_storage_key_key`(`storage_key`),
    INDEX `customer_documents_customer_id_idx`(`customer_id`),
    INDEX `customer_documents_kyc_id_idx`(`kyc_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `nominees` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `account_id` INTEGER NULL,
    `application_id` INTEGER NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `relationship` VARCHAR(40) NOT NULL,
    `date_of_birth` DATE NULL,
    `share_percent` DECIMAL(5, 2) NOT NULL DEFAULT 100,
    `guardian_name` VARCHAR(120) NULL,
    `address` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `nominees_customer_id_idx`(`customer_id`),
    INDEX `nominees_account_id_idx`(`account_id`),
    INDEX `nominees_application_id_idx`(`application_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_family_members` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `related_customer_id` INTEGER NOT NULL,
    `relationship` VARCHAR(40) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_family_members_related_customer_id_idx`(`related_customer_id`),
    UNIQUE INDEX `customer_family_members_customer_id_related_customer_id_key`(`customer_id`, `related_customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `account_types` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `category` ENUM('SAVINGS', 'RECURRING_DEPOSIT', 'FIXED_DEPOSIT', 'DAILY_DEPOSIT', 'CHIT_FUND', 'LOAN') NOT NULL,
    `name_en` VARCHAR(80) NOT NULL,
    `name_mr` VARCHAR(80) NOT NULL,
    `number_code` CHAR(2) NOT NULL,
    `opening_workflow_code` VARCHAR(40) NOT NULL,
    `control_mapping_key` VARCHAR(40) NOT NULL,
    `allow_cash_deposit` BOOLEAN NOT NULL DEFAULT false,
    `allow_cash_withdrawal` BOOLEAN NOT NULL DEFAULT false,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `account_types_code_key`(`code`),
    UNIQUE INDEX `account_types_category_key`(`category`),
    UNIQUE INDEX `account_types_number_code_key`(`number_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `account_applications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `application_no` VARCHAR(24) NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `account_type_id` INTEGER NOT NULL,
    `scheme_id` INTEGER NULL,
    `channel` VARCHAR(10) NOT NULL DEFAULT 'BRANCH',
    `requested_amount` DECIMAL(18, 2) NULL,
    `tenure_months` INTEGER NULL,
    `product_params` TEXT NULL,
    `funding_source` VARCHAR(20) NOT NULL DEFAULT 'NONE',
    `funding_account_id` INTEGER NULL,
    `status` ENUM('DRAFT', 'SUBMITTED', 'MANAGER_PENDING', 'MANAGER_APPROVED', 'CEO_PENDING', 'CEO_APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'ACCOUNT_CREATED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `fulfilment_status` ENUM('NOT_REQUIRED', 'PENDING', 'DONE', 'FAILED') NOT NULL DEFAULT 'NOT_REQUIRED',
    `fulfilment_error` VARCHAR(500) NULL,
    `approval_request_id` INTEGER NULL,
    `account_id` INTEGER NULL,
    `rejection_reason` VARCHAR(500) NULL,
    `created_by` INTEGER NOT NULL,
    `submitted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `account_applications_application_no_key`(`application_no`),
    UNIQUE INDEX `account_applications_approval_request_id_key`(`approval_request_id`),
    UNIQUE INDEX `account_applications_account_id_key`(`account_id`),
    INDEX `account_applications_customer_id_idx`(`customer_id`),
    INDEX `account_applications_account_type_id_idx`(`account_type_id`),
    INDEX `account_applications_status_idx`(`status`),
    INDEX `account_applications_created_by_idx`(`created_by`),
    INDEX `account_applications_funding_account_id_idx`(`funding_account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `application_status_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `application_type` VARCHAR(10) NOT NULL,
    `application_id` INTEGER NOT NULL,
    `from_status` VARCHAR(30) NULL,
    `to_status` VARCHAR(30) NOT NULL,
    `changed_by` INTEGER NULL,
    `comments` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `application_status_history_application_type_application_id_idx`(`application_type`, `application_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_no` VARCHAR(20) NOT NULL,
    `account_type_id` INTEGER NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `branch_id` INTEGER NOT NULL,
    `status` ENUM('PENDING_FUNDING', 'ACTIVE', 'DORMANT', 'FROZEN', 'MATURED', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
    `opened_on` DATE NOT NULL,
    `closed_on` DATE NULL,
    `minimum_balance` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `accounts_account_no_key`(`account_no`),
    INDEX `accounts_customer_id_idx`(`customer_id`),
    INDEX `accounts_account_type_id_status_idx`(`account_type_id`, `status`),
    INDEX `accounts_branch_id_idx`(`branch_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `account_holders` (
    `account_id` INTEGER NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `holder_type` VARCHAR(10) NOT NULL DEFAULT 'PRIMARY',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `account_holders_customer_id_idx`(`customer_id`),
    PRIMARY KEY (`account_id`, `customer_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `account_status_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `from_status` VARCHAR(20) NULL,
    `to_status` VARCHAR(20) NOT NULL,
    `reason` VARCHAR(255) NULL,
    `changed_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `account_status_history_account_id_idx`(`account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `account_balances` (
    `account_id` INTEGER NOT NULL,
    `ledger_balance` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `hold_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `last_entry_id` INTEGER NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`account_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `account_holds` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `hold_type` ENUM('HOLD', 'LIEN') NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `reference` VARCHAR(40) NULL,
    `status` ENUM('ACTIVE', 'RELEASED') NOT NULL DEFAULT 'ACTIVE',
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `released_by` INTEGER NULL,
    `released_at` DATETIME(3) NULL,

    INDEX `account_holds_account_id_status_idx`(`account_id`, `status`),
    INDEX `account_holds_reference_idx`(`reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `approval_workflows` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name` VARCHAR(120) NOT NULL,
    `entity_type` VARCHAR(40) NOT NULL,
    `min_amount` DECIMAL(18, 2) NULL,
    `max_amount` DECIMAL(18, 2) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `approval_workflows_entity_type_is_active_idx`(`entity_type`, `is_active`),
    UNIQUE INDEX `approval_workflows_code_version_key`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `approval_steps` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workflow_id` INTEGER NOT NULL,
    `step_order` INTEGER NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `role_code` VARCHAR(40) NOT NULL,
    `pending_status` VARCHAR(30) NOT NULL,
    `approved_status` VARCHAR(30) NOT NULL,
    `sla_hours` INTEGER NULL,

    UNIQUE INDEX `approval_steps_workflow_id_step_order_key`(`workflow_id`, `step_order`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `approval_requests` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `request_no` VARCHAR(24) NOT NULL,
    `workflow_id` INTEGER NOT NULL,
    `entity_type` VARCHAR(40) NOT NULL,
    `entity_id` INTEGER NOT NULL,
    `summary` VARCHAR(255) NOT NULL,
    `amount` DECIMAL(18, 2) NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `current_step_order` INTEGER NOT NULL DEFAULT 1,
    `maker_user_id` INTEGER NOT NULL,
    `fulfilment_status` ENUM('NOT_REQUIRED', 'PENDING', 'DONE', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `fulfilment_error` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `completed_at` DATETIME(3) NULL,

    UNIQUE INDEX `approval_requests_request_no_key`(`request_no`),
    INDEX `approval_requests_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `approval_requests_status_current_step_order_idx`(`status`, `current_step_order`),
    INDEX `approval_requests_workflow_id_idx`(`workflow_id`),
    INDEX `approval_requests_maker_user_id_idx`(`maker_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `approval_actions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `approval_request_id` INTEGER NOT NULL,
    `step_order` INTEGER NOT NULL,
    `action` ENUM('SUBMIT', 'APPROVE', 'REJECT', 'RETURN', 'RESUBMIT', 'CANCEL') NOT NULL,
    `action_by` INTEGER NOT NULL,
    `role_code` VARCHAR(40) NOT NULL,
    `comments` VARCHAR(500) NULL,
    `previous_status` VARCHAR(30) NOT NULL,
    `new_status` VARCHAR(30) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `approval_actions_approval_request_id_idx`(`approval_request_id`),
    INDEX `approval_actions_action_by_idx`(`action_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `transaction_limits` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `txn_type` ENUM('CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'ONLINE_DEPOSIT', 'ONLINE_WITHDRAWAL', 'TRANSFER', 'FD_FUNDING', 'FD_CLOSURE', 'RD_INSTALLMENT', 'RD_CLOSURE', 'DD_COLLECTION', 'DD_CLOSURE', 'CHIT_INSTALLMENT', 'CHIT_PRIZE_PAYOUT', 'LOAN_DISBURSEMENT', 'LOAN_REPAYMENT', 'LOAN_FORECLOSURE', 'INTEREST_CREDIT', 'CASH_DIFFERENCE', 'REVERSAL') NOT NULL,
    `channel` ENUM('CASH', 'ONLINE', 'TRANSFER', 'SYSTEM') NOT NULL,
    `approval_threshold` DECIMAL(18, 2) NULL,
    `max_per_txn` DECIMAL(18, 2) NULL,
    `daily_limit` DECIMAL(18, 2) NULL,
    `approval_workflow_code` VARCHAR(40) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `transaction_limits_txn_type_channel_key`(`txn_type`, `channel`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ledger_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `name_mr` VARCHAR(120) NULL,
    `account_type` ENUM('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE') NOT NULL,
    `normal_balance` ENUM('DEBIT', 'CREDIT') NOT NULL,
    `parent_id` INTEGER NULL,
    `is_postable` BOOLEAN NOT NULL DEFAULT true,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ledger_accounts_code_key`(`code`),
    INDEX `ledger_accounts_parent_id_idx`(`parent_id`),
    INDEX `ledger_accounts_account_type_idx`(`account_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ledger_mappings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `mapping_key` VARCHAR(40) NOT NULL,
    `ledger_account_id` INTEGER NOT NULL,
    `description` VARCHAR(255) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ledger_mappings_mapping_key_key`(`mapping_key`),
    INDEX `ledger_mappings_ledger_account_id_idx`(`ledger_account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `financial_years` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(12) NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `status` ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `closed_at` DATETIME(3) NULL,

    UNIQUE INDEX `financial_years_code_key`(`code`),
    UNIQUE INDEX `financial_years_start_date_key`(`start_date`),
    UNIQUE INDEX `financial_years_end_date_key`(`end_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `transactions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `txn_no` VARCHAR(24) NOT NULL,
    `idempotency_key` VARCHAR(80) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `txn_type` ENUM('CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'ONLINE_DEPOSIT', 'ONLINE_WITHDRAWAL', 'TRANSFER', 'FD_FUNDING', 'FD_CLOSURE', 'RD_INSTALLMENT', 'RD_CLOSURE', 'DD_COLLECTION', 'DD_CLOSURE', 'CHIT_INSTALLMENT', 'CHIT_PRIZE_PAYOUT', 'LOAN_DISBURSEMENT', 'LOAN_REPAYMENT', 'LOAN_FORECLOSURE', 'INTEREST_CREDIT', 'CASH_DIFFERENCE', 'REVERSAL') NOT NULL,
    `channel` ENUM('CASH', 'ONLINE', 'TRANSFER', 'SYSTEM') NOT NULL,
    `status` ENUM('PENDING_APPROVAL', 'APPROVED', 'POSTED', 'REJECTED', 'FAILED', 'REVERSED') NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `account_id` INTEGER NULL,
    `counter_account_id` INTEGER NULL,
    `narration` VARCHAR(255) NULL,
    `business_date` DATE NOT NULL,
    `initiated_by` INTEGER NOT NULL,
    `approved_by` INTEGER NULL,
    `approval_request_id` INTEGER NULL,
    `posted_at` DATETIME(3) NULL,
    `receipt_no` VARCHAR(24) NULL,
    `reversal_of_id` INTEGER NULL,
    `cash_session_id` INTEGER NULL,
    `reference` VARCHAR(60) NULL,
    `failure_reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `transactions_txn_no_key`(`txn_no`),
    UNIQUE INDEX `transactions_idempotency_key_key`(`idempotency_key`),
    UNIQUE INDEX `transactions_receipt_no_key`(`receipt_no`),
    UNIQUE INDEX `transactions_reversal_of_id_key`(`reversal_of_id`),
    INDEX `transactions_account_id_business_date_idx`(`account_id`, `business_date`),
    INDEX `transactions_counter_account_id_idx`(`counter_account_id`),
    INDEX `transactions_business_date_txn_type_idx`(`business_date`, `txn_type`),
    INDEX `transactions_status_idx`(`status`),
    INDEX `transactions_initiated_by_idx`(`initiated_by`),
    INDEX `transactions_cash_session_id_idx`(`cash_session_id`),
    INDEX `transactions_reference_idx`(`reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `journal_entries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `entry_no` VARCHAR(24) NOT NULL,
    `transaction_id` INTEGER NOT NULL,
    `financial_year_id` INTEGER NOT NULL,
    `business_date` DATE NOT NULL,
    `narration` VARCHAR(255) NOT NULL,
    `total_debit` DECIMAL(18, 2) NOT NULL,
    `total_credit` DECIMAL(18, 2) NOT NULL,
    `reversal_of_entry_id` INTEGER NULL,
    `posted_by` INTEGER NOT NULL,
    `posted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `journal_entries_entry_no_key`(`entry_no`),
    UNIQUE INDEX `journal_entries_transaction_id_key`(`transaction_id`),
    UNIQUE INDEX `journal_entries_reversal_of_entry_id_key`(`reversal_of_entry_id`),
    INDEX `journal_entries_business_date_idx`(`business_date`),
    INDEX `journal_entries_financial_year_id_idx`(`financial_year_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `journal_lines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `journal_entry_id` INTEGER NOT NULL,
    `line_no` INTEGER NOT NULL,
    `ledger_account_id` INTEGER NOT NULL,
    `account_id` INTEGER NULL,
    `debit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `credit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `narration` VARCHAR(255) NULL,

    INDEX `journal_lines_ledger_account_id_idx`(`ledger_account_id`),
    INDEX `journal_lines_account_id_idx`(`account_id`),
    UNIQUE INDEX `journal_lines_journal_entry_id_line_no_key`(`journal_entry_id`, `line_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `day_closings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_date` DATE NOT NULL,
    `status` ENUM('CLOSED', 'REOPENED') NOT NULL DEFAULT 'CLOSED',
    `total_debit` DECIMAL(18, 2) NOT NULL,
    `total_credit` DECIMAL(18, 2) NOT NULL,
    `txn_count` INTEGER NOT NULL,
    `cash_expected` DECIMAL(18, 2) NOT NULL,
    `cash_actual` DECIMAL(18, 2) NOT NULL,
    `remarks` VARCHAR(255) NULL,
    `closed_by` INTEGER NOT NULL,
    `closed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reopened_by` INTEGER NULL,
    `reopened_at` DATETIME(3) NULL,

    UNIQUE INDEX `day_closings_business_date_key`(`business_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `reconciliation_runs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `run_type` VARCHAR(20) NOT NULL,
    `business_date` DATE NOT NULL,
    `status` VARCHAR(12) NOT NULL,
    `checked_count` INTEGER NOT NULL DEFAULT 0,
    `mismatch_count` INTEGER NOT NULL DEFAULT 0,
    `details` TEXT NULL,
    `run_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `reconciliation_runs_business_date_run_type_idx`(`business_date`, `run_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `number_sequences` (
    `name` VARCHAR(40) NOT NULL,
    `next_value` INTEGER NOT NULL DEFAULT 1,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fd_schemes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name_en` VARCHAR(120) NOT NULL,
    `name_mr` VARCHAR(120) NOT NULL,
    `min_amount` DECIMAL(18, 2) NOT NULL,
    `max_amount` DECIMAL(18, 2) NULL,
    `min_tenure_months` INTEGER NOT NULL,
    `max_tenure_months` INTEGER NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `senior_citizen_bonus` DECIMAL(7, 4) NOT NULL DEFAULT 0,
    `compounding` ENUM('SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') NOT NULL DEFAULT 'QUARTERLY',
    `premature_penalty_rate` DECIMAL(7, 4) NOT NULL DEFAULT 1,
    `min_lock_in_months` INTEGER NOT NULL DEFAULT 0,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `fd_schemes_code_version_key`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fd_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `scheme_id` INTEGER NOT NULL,
    `principal` DECIMAL(18, 2) NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `compounding` ENUM('SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') NOT NULL,
    `start_date` DATE NULL,
    `tenure_months` INTEGER NOT NULL,
    `maturity_date` DATE NULL,
    `maturity_amount` DECIMAL(18, 2) NULL,
    `payout_account_id` INTEGER NULL,
    `auto_renew` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('PENDING_FUNDING', 'ACTIVE', 'MATURED', 'CLOSED', 'PREMATURE_CLOSED', 'RENEWED') NOT NULL DEFAULT 'PENDING_FUNDING',
    `closed_on` DATE NULL,
    `interest_paid` DECIMAL(18, 2) NULL,
    `closure_amount` DECIMAL(18, 2) NULL,
    `renewed_from_id` INTEGER NULL,

    UNIQUE INDEX `fd_accounts_account_id_key`(`account_id`),
    UNIQUE INDEX `fd_accounts_renewed_from_id_key`(`renewed_from_id`),
    INDEX `fd_accounts_scheme_id_idx`(`scheme_id`),
    INDEX `fd_accounts_status_maturity_date_idx`(`status`, `maturity_date`),
    INDEX `fd_accounts_payout_account_id_idx`(`payout_account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `rd_schemes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name_en` VARCHAR(120) NOT NULL,
    `name_mr` VARCHAR(120) NOT NULL,
    `min_installment` DECIMAL(18, 2) NOT NULL,
    `installment_multiple` DECIMAL(18, 2) NOT NULL DEFAULT 1,
    `min_tenure_months` INTEGER NOT NULL,
    `max_tenure_months` INTEGER NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `compounding` ENUM('SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') NOT NULL DEFAULT 'QUARTERLY',
    `penalty_per_hundred` DECIMAL(7, 2) NOT NULL DEFAULT 1.5,
    `grace_days` INTEGER NOT NULL DEFAULT 5,
    `max_missed_installments` INTEGER NOT NULL DEFAULT 6,
    `premature_penalty_rate` DECIMAL(7, 4) NOT NULL DEFAULT 1,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `rd_schemes_code_version_key`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `rd_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `scheme_id` INTEGER NOT NULL,
    `installment_amount` DECIMAL(18, 2) NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `compounding` ENUM('SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') NOT NULL,
    `tenure_months` INTEGER NOT NULL,
    `start_date` DATE NOT NULL,
    `maturity_date` DATE NOT NULL,
    `expected_maturity` DECIMAL(18, 2) NOT NULL,
    `status` ENUM('PENDING_FUNDING', 'ACTIVE', 'MATURED', 'CLOSED', 'PREMATURE_CLOSED', 'RENEWED') NOT NULL DEFAULT 'ACTIVE',
    `closed_on` DATE NULL,
    `interest_paid` DECIMAL(18, 2) NULL,
    `closure_amount` DECIMAL(18, 2) NULL,

    UNIQUE INDEX `rd_accounts_account_id_key`(`account_id`),
    INDEX `rd_accounts_scheme_id_idx`(`scheme_id`),
    INDEX `rd_accounts_status_maturity_date_idx`(`status`, `maturity_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `rd_installments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `rd_account_id` INTEGER NOT NULL,
    `installment_no` INTEGER NOT NULL,
    `due_date` DATE NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `paid_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `penalty_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `paid_on` DATE NULL,
    `status` ENUM('DUE', 'PARTIAL', 'PAID', 'OVERDUE', 'WAIVED') NOT NULL DEFAULT 'DUE',
    `transaction_id` INTEGER NULL,

    INDEX `rd_installments_due_date_status_idx`(`due_date`, `status`),
    INDEX `rd_installments_transaction_id_idx`(`transaction_id`),
    UNIQUE INDEX `rd_installments_rd_account_id_installment_no_key`(`rd_account_id`, `installment_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `daily_deposit_schemes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name_en` VARCHAR(120) NOT NULL,
    `name_mr` VARCHAR(120) NOT NULL,
    `min_daily_amount` DECIMAL(18, 2) NOT NULL,
    `tenure_months` INTEGER NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `agent_commission_rate` DECIMAL(7, 4) NOT NULL DEFAULT 0,
    `premature_penalty_rate` DECIMAL(7, 4) NOT NULL DEFAULT 1,
    `min_lock_in_months` INTEGER NOT NULL DEFAULT 3,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `daily_deposit_schemes_code_version_key`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `daily_deposit_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `scheme_id` INTEGER NOT NULL,
    `daily_amount` DECIMAL(18, 2) NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `agent_employee_id` INTEGER NULL,
    `collection_days` VARCHAR(15) NOT NULL DEFAULT 'WORKING_DAYS',
    `start_date` DATE NOT NULL,
    `maturity_date` DATE NOT NULL,
    `status` ENUM('PENDING_FUNDING', 'ACTIVE', 'MATURED', 'CLOSED', 'PREMATURE_CLOSED', 'RENEWED') NOT NULL DEFAULT 'ACTIVE',
    `closed_on` DATE NULL,
    `interest_paid` DECIMAL(18, 2) NULL,
    `closure_amount` DECIMAL(18, 2) NULL,

    UNIQUE INDEX `daily_deposit_accounts_account_id_key`(`account_id`),
    INDEX `daily_deposit_accounts_scheme_id_idx`(`scheme_id`),
    INDEX `daily_deposit_accounts_agent_employee_id_idx`(`agent_employee_id`),
    INDEX `daily_deposit_accounts_status_maturity_date_idx`(`status`, `maturity_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `deposit_collection_entries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `dd_account_id` INTEGER NOT NULL,
    `collection_date` DATE NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `agent_employee_id` INTEGER NULL,
    `transaction_id` INTEGER NOT NULL,
    `status` ENUM('COLLECTED', 'REVERSED') NOT NULL DEFAULT 'COLLECTED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `deposit_collection_entries_transaction_id_key`(`transaction_id`),
    INDEX `deposit_collection_entries_dd_account_id_collection_date_idx`(`dd_account_id`, `collection_date`),
    INDEX `deposit_collection_entries_agent_employee_id_collection_date_idx`(`agent_employee_id`, `collection_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chit_schemes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name_en` VARCHAR(120) NOT NULL,
    `name_mr` VARCHAR(120) NOT NULL,
    `chit_value` DECIMAL(18, 2) NOT NULL,
    `member_count` INTEGER NOT NULL,
    `duration_months` INTEGER NOT NULL,
    `installment_amount` DECIMAL(18, 2) NOT NULL,
    `foreman_commission_rate` DECIMAL(7, 4) NOT NULL,
    `max_discount_rate` DECIMAL(7, 4) NOT NULL,
    `late_fee_per_installment` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `chit_schemes_code_version_key`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chit_groups` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `group_code` VARCHAR(20) NOT NULL,
    `scheme_id` INTEGER NOT NULL,
    `start_date` DATE NOT NULL,
    `auction_day` INTEGER NOT NULL DEFAULT 10,
    `status` ENUM('FORMING', 'ACTIVE', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'FORMING',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `chit_groups_group_code_key`(`group_code`),
    INDEX `chit_groups_scheme_id_idx`(`scheme_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chit_members` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `group_id` INTEGER NOT NULL,
    `ticket_no` INTEGER NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `account_id` INTEGER NOT NULL,
    `status` ENUM('ACTIVE', 'PRIZED', 'DEFAULTED', 'WITHDRAWN') NOT NULL DEFAULT 'ACTIVE',
    `prized_month` INTEGER NULL,
    `joined_on` DATE NOT NULL,

    UNIQUE INDEX `chit_members_account_id_key`(`account_id`),
    INDEX `chit_members_customer_id_idx`(`customer_id`),
    UNIQUE INDEX `chit_members_group_id_ticket_no_key`(`group_id`, `ticket_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chit_installments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `member_id` INTEGER NOT NULL,
    `month_no` INTEGER NOT NULL,
    `due_date` DATE NOT NULL,
    `gross_amount` DECIMAL(18, 2) NOT NULL,
    `dividend_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `net_amount` DECIMAL(18, 2) NOT NULL,
    `paid_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `late_fee` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `paid_on` DATE NULL,
    `status` ENUM('DUE', 'PARTIAL', 'PAID', 'OVERDUE', 'WAIVED') NOT NULL DEFAULT 'DUE',
    `transaction_id` INTEGER NULL,

    INDEX `chit_installments_due_date_status_idx`(`due_date`, `status`),
    INDEX `chit_installments_transaction_id_idx`(`transaction_id`),
    UNIQUE INDEX `chit_installments_member_id_month_no_key`(`member_id`, `month_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chit_auctions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `group_id` INTEGER NOT NULL,
    `month_no` INTEGER NOT NULL,
    `auction_date` DATE NOT NULL,
    `status` ENUM('SCHEDULED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
    `winning_member_id` INTEGER NULL,
    `winning_discount` DECIMAL(18, 2) NULL,
    `foreman_commission` DECIMAL(18, 2) NULL,
    `dividend_total` DECIMAL(18, 2) NULL,
    `dividend_per_member` DECIMAL(18, 2) NULL,
    `prize_amount` DECIMAL(18, 2) NULL,
    `payout_transaction_id` INTEGER NULL,
    `conducted_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `chit_auctions_payout_transaction_id_key`(`payout_transaction_id`),
    INDEX `chit_auctions_winning_member_id_idx`(`winning_member_id`),
    UNIQUE INDEX `chit_auctions_group_id_month_no_key`(`group_id`, `month_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chit_bids` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `auction_id` INTEGER NOT NULL,
    `member_id` INTEGER NOT NULL,
    `discount_amount` DECIMAL(18, 2) NOT NULL,
    `recorded_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `chit_bids_auction_id_idx`(`auction_id`),
    INDEX `chit_bids_member_id_idx`(`member_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loan_schemes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name_en` VARCHAR(120) NOT NULL,
    `name_mr` VARCHAR(120) NOT NULL,
    `loan_type` VARCHAR(20) NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `interest_method` ENUM('REDUCING_BALANCE', 'FLAT') NOT NULL DEFAULT 'REDUCING_BALANCE',
    `min_amount` DECIMAL(18, 2) NOT NULL,
    `max_amount` DECIMAL(18, 2) NOT NULL,
    `min_tenure_months` INTEGER NOT NULL,
    `max_tenure_months` INTEGER NOT NULL,
    `processing_fee_rate` DECIMAL(7, 4) NOT NULL DEFAULT 0,
    `penal_rate` DECIMAL(7, 4) NOT NULL DEFAULT 2,
    `foreclosure_charge_rate` DECIMAL(7, 4) NOT NULL DEFAULT 0,
    `guarantors_required` INTEGER NOT NULL DEFAULT 0,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `loan_schemes_code_version_key`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loan_applications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `application_no` VARCHAR(24) NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `scheme_id` INTEGER NOT NULL,
    `channel` VARCHAR(10) NOT NULL DEFAULT 'BRANCH',
    `amount_requested` DECIMAL(18, 2) NOT NULL,
    `tenure_months` INTEGER NOT NULL,
    `purpose` VARCHAR(255) NOT NULL,
    `monthly_income` DECIMAL(18, 2) NULL,
    `disbursement_account_id` INTEGER NULL,
    `status` ENUM('DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'CEO_PENDING', 'SANCTIONED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'DISBURSED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `verification_notes` VARCHAR(1000) NULL,
    `sanctioned_amount` DECIMAL(18, 2) NULL,
    `sanctioned_rate` DECIMAL(7, 4) NULL,
    `sanctioned_tenure` INTEGER NULL,
    `approval_request_id` INTEGER NULL,
    `rejection_reason` VARCHAR(500) NULL,
    `created_by` INTEGER NOT NULL,
    `submitted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `loan_applications_application_no_key`(`application_no`),
    UNIQUE INDEX `loan_applications_approval_request_id_key`(`approval_request_id`),
    INDEX `loan_applications_customer_id_idx`(`customer_id`),
    INDEX `loan_applications_scheme_id_idx`(`scheme_id`),
    INDEX `loan_applications_status_idx`(`status`),
    INDEX `loan_applications_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loan_guarantors` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `loan_application_id` INTEGER NOT NULL,
    `customer_id` INTEGER NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `relationship` VARCHAR(40) NULL,
    `address` VARCHAR(255) NULL,
    `monthly_income` DECIMAL(18, 2) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `loan_guarantors_loan_application_id_idx`(`loan_application_id`),
    INDEX `loan_guarantors_customer_id_idx`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loans` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `application_id` INTEGER NOT NULL,
    `scheme_id` INTEGER NOT NULL,
    `principal` DECIMAL(18, 2) NOT NULL,
    `interest_rate` DECIMAL(7, 4) NOT NULL,
    `interest_method` ENUM('REDUCING_BALANCE', 'FLAT') NOT NULL,
    `tenure_months` INTEGER NOT NULL,
    `emi_amount` DECIMAL(18, 2) NOT NULL,
    `processing_fee` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `disbursed_on` DATE NOT NULL,
    `first_emi_date` DATE NOT NULL,
    `disbursement_account_id` INTEGER NULL,
    `status` ENUM('ACTIVE', 'CLOSED', 'FORECLOSED', 'WRITTEN_OFF') NOT NULL DEFAULT 'ACTIVE',
    `closed_on` DATE NULL,

    UNIQUE INDEX `loans_account_id_key`(`account_id`),
    UNIQUE INDEX `loans_application_id_key`(`application_id`),
    INDEX `loans_scheme_id_idx`(`scheme_id`),
    INDEX `loans_status_idx`(`status`),
    INDEX `loans_disbursement_account_id_idx`(`disbursement_account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loan_repayment_schedules` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `loan_id` INTEGER NOT NULL,
    `installment_no` INTEGER NOT NULL,
    `due_date` DATE NOT NULL,
    `opening_principal` DECIMAL(18, 2) NOT NULL,
    `emi_amount` DECIMAL(18, 2) NOT NULL,
    `principal_component` DECIMAL(18, 2) NOT NULL,
    `interest_component` DECIMAL(18, 2) NOT NULL,
    `closing_principal` DECIMAL(18, 2) NOT NULL,
    `paid_principal` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `paid_interest` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `paid_penalty` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `status` ENUM('DUE', 'PARTIAL', 'PAID', 'OVERDUE', 'WAIVED') NOT NULL DEFAULT 'DUE',
    `paid_on` DATE NULL,

    INDEX `loan_repayment_schedules_due_date_status_idx`(`due_date`, `status`),
    UNIQUE INDEX `loan_repayment_schedules_loan_id_installment_no_key`(`loan_id`, `installment_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loan_repayments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `loan_id` INTEGER NOT NULL,
    `transaction_id` INTEGER NOT NULL,
    `paid_on` DATE NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `principal_component` DECIMAL(18, 2) NOT NULL,
    `interest_component` DECIMAL(18, 2) NOT NULL,
    `penalty_component` DECIMAL(18, 2) NOT NULL,
    `charges_component` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `loan_repayments_transaction_id_key`(`transaction_id`),
    INDEX `loan_repayments_loan_id_paid_on_idx`(`loan_id`, `paid_on`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_requests` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `request_no` VARCHAR(24) NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `account_id` INTEGER NOT NULL,
    `direction` ENUM('DEPOSIT', 'WITHDRAWAL') NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `status` ENUM('INITIATED', 'PENDING', 'SUCCESS', 'FAILED', 'EXPIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PROCESSED', 'REFUND_PENDING', 'REFUNDED') NOT NULL DEFAULT 'INITIATED',
    `provider` VARCHAR(20) NOT NULL,
    `provider_order_id` VARCHAR(80) NULL,
    `idempotency_key` VARCHAR(80) NOT NULL,
    `beneficiary_name` VARCHAR(120) NULL,
    `beneficiary_account` VARCHAR(40) NULL,
    `beneficiary_ifsc` VARCHAR(11) NULL,
    `payout_reference` VARCHAR(80) NULL,
    `transaction_id` INTEGER NULL,
    `approval_request_id` INTEGER NULL,
    `failure_reason` VARCHAR(255) NULL,
    `expires_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `payment_requests_request_no_key`(`request_no`),
    UNIQUE INDEX `payment_requests_provider_order_id_key`(`provider_order_id`),
    UNIQUE INDEX `payment_requests_idempotency_key_key`(`idempotency_key`),
    INDEX `payment_requests_customer_id_created_at_idx`(`customer_id`, `created_at`),
    INDEX `payment_requests_account_id_idx`(`account_id`),
    INDEX `payment_requests_status_idx`(`status`),
    INDEX `payment_requests_transaction_id_idx`(`transaction_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_gateway_transactions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `payment_request_id` INTEGER NULL,
    `provider` VARCHAR(20) NOT NULL,
    `provider_event_id` VARCHAR(80) NOT NULL,
    `provider_txn_id` VARCHAR(80) NULL,
    `event_type` VARCHAR(40) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `amount` DECIMAL(18, 2) NULL,
    `signature_verified` BOOLEAN NOT NULL,
    `payload` TEXT NULL,
    `processed` BOOLEAN NOT NULL DEFAULT false,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `payment_gateway_transactions_payment_request_id_idx`(`payment_request_id`),
    UNIQUE INDEX `payment_gateway_transactions_provider_provider_event_id_key`(`provider`, `provider_event_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_refunds` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `payment_request_id` INTEGER NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `status` VARCHAR(10) NOT NULL,
    `provider_refund_id` VARCHAR(80) NULL,
    `reason` VARCHAR(255) NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `payment_refunds_payment_request_id_idx`(`payment_request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cash_registers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `branch_id` INTEGER NOT NULL,
    `ledger_account_id` INTEGER NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `cash_registers_code_key`(`code`),
    INDEX `cash_registers_branch_id_idx`(`branch_id`),
    INDEX `cash_registers_ledger_account_id_idx`(`ledger_account_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cash_sessions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `cash_register_id` INTEGER NOT NULL,
    `cashier_user_id` INTEGER NOT NULL,
    `business_date` DATE NOT NULL,
    `opening_balance` DECIMAL(18, 2) NOT NULL,
    `expected_closing` DECIMAL(18, 2) NULL,
    `actual_closing` DECIMAL(18, 2) NULL,
    `difference` DECIMAL(18, 2) NULL,
    `denominations` TEXT NULL,
    `status` ENUM('OPEN', 'CLOSED', 'VERIFIED') NOT NULL DEFAULT 'OPEN',
    `opened_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closed_at` DATETIME(3) NULL,
    `verified_by` INTEGER NULL,
    `verified_at` DATETIME(3) NULL,
    `remarks` VARCHAR(255) NULL,

    INDEX `cash_sessions_cashier_user_id_business_date_idx`(`cashier_user_id`, `business_date`),
    UNIQUE INDEX `cash_sessions_cash_register_id_business_date_key`(`cash_register_id`, `business_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cash_movements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `cash_session_id` INTEGER NOT NULL,
    `transaction_id` INTEGER NOT NULL,
    `direction` ENUM('IN', 'OUT') NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `cash_movements_cash_session_id_idx`(`cash_session_id`),
    INDEX `cash_movements_transaction_id_idx`(`transaction_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `leads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `lead_no` VARCHAR(20) NOT NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `email` VARCHAR(160) NULL,
    `source` VARCHAR(40) NULL,
    `product_interest` VARCHAR(40) NULL,
    `status` ENUM('NEW', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'LOST') NOT NULL DEFAULT 'NEW',
    `assigned_to` INTEGER NULL,
    `converted_customer_id` INTEGER NULL,
    `notes` VARCHAR(1000) NULL,
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `leads_lead_no_key`(`lead_no`),
    INDEX `leads_assigned_to_status_idx`(`assigned_to`, `status`),
    INDEX `leads_mobile_idx`(`mobile`),
    INDEX `leads_converted_customer_id_idx`(`converted_customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lead_followups` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `lead_id` INTEGER NOT NULL,
    `scheduled_at` DATETIME(3) NOT NULL,
    `completed_at` DATETIME(3) NULL,
    `outcome` VARCHAR(255) NULL,
    `notes` VARCHAR(500) NULL,
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `lead_followups_lead_id_idx`(`lead_id`),
    INDEX `lead_followups_scheduled_at_idx`(`scheduled_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `service_requests` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `request_no` VARCHAR(20) NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `category` VARCHAR(30) NOT NULL,
    `subject` VARCHAR(160) NOT NULL,
    `description` VARCHAR(2000) NOT NULL,
    `status` ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED') NOT NULL DEFAULT 'OPEN',
    `assigned_to` INTEGER NULL,
    `resolution` VARCHAR(1000) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `resolved_at` DATETIME(3) NULL,

    UNIQUE INDEX `service_requests_request_no_key`(`request_no`),
    INDEX `service_requests_customer_id_idx`(`customer_id`),
    INDEX `service_requests_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `event_code` VARCHAR(40) NOT NULL,
    `params` TEXT NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_user_id_read_at_idx`(`user_id`, `read_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_preferences` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `channel` ENUM('IN_APP', 'EMAIL', 'SMS') NOT NULL,
    `event_code` VARCHAR(40) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `notification_preferences_user_id_channel_event_code_key`(`user_id`, `channel`, `event_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_delivery_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `notification_id` INTEGER NOT NULL,
    `channel` ENUM('IN_APP', 'EMAIL', 'SMS') NOT NULL,
    `recipient_mask` VARCHAR(80) NULL,
    `provider` VARCHAR(20) NOT NULL,
    `status` ENUM('QUEUED', 'SENT', 'FAILED', 'SKIPPED') NOT NULL,
    `error` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notification_delivery_logs_notification_id_idx`(`notification_id`),
    INDEX `notification_delivery_logs_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `actor_user_id` INTEGER NULL,
    `actor_role` VARCHAR(40) NULL,
    `action` VARCHAR(60) NOT NULL,
    `entity_type` VARCHAR(40) NULL,
    `entity_id` VARCHAR(40) NULL,
    `details` TEXT NULL,
    `ip_address` VARCHAR(45) NULL,
    `user_agent` VARCHAR(255) NULL,
    `request_id` VARCHAR(40) NULL,
    `prev_hash` CHAR(64) NULL,
    `hash` CHAR(64) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_actor_user_id_created_at_idx`(`actor_user_id`, `created_at`),
    INDEX `audit_logs_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `audit_logs_action_idx`(`action`),
    INDEX `audit_logs_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `document_access_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `document_id` INTEGER NOT NULL,
    `user_id` INTEGER NOT NULL,
    `action` VARCHAR(12) NOT NULL,
    `ip_address` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `document_access_logs_document_id_idx`(`document_id`),
    INDEX `document_access_logs_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `system_settings` (
    `setting_key` VARCHAR(80) NOT NULL,
    `value` VARCHAR(1000) NOT NULL,
    `value_type` VARCHAR(10) NOT NULL DEFAULT 'STRING',
    `description` VARCHAR(255) NULL,
    `is_public` BOOLEAN NOT NULL DEFAULT false,
    `updated_by` INTEGER NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`setting_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_assigned_by_fkey` FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `login_sessions` ADD CONSTRAINT `login_sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `login_sessions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_replaced_by_id_fkey` FOREIGN KEY (`replaced_by_id`) REFERENCES `refresh_tokens`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `password_reset_tokens` ADD CONSTRAINT `password_reset_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_branch_id_fkey` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_reports_to_id_fkey` FOREIGN KEY (`reports_to_id`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_profiles` ADD CONSTRAINT `employee_profiles_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_permissions` ADD CONSTRAINT `employee_permissions_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_permissions` ADD CONSTRAINT `employee_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_activity_logs` ADD CONSTRAINT `employee_activity_logs_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_branch_id_fkey` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_addresses` ADD CONSTRAINT `customer_addresses_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_kyc` ADD CONSTRAINT `customer_kyc_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_documents` ADD CONSTRAINT `customer_documents_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_documents` ADD CONSTRAINT `customer_documents_kyc_id_fkey` FOREIGN KEY (`kyc_id`) REFERENCES `customer_kyc`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `nominees` ADD CONSTRAINT `nominees_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `nominees` ADD CONSTRAINT `nominees_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `nominees` ADD CONSTRAINT `nominees_application_id_fkey` FOREIGN KEY (`application_id`) REFERENCES `account_applications`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_family_members` ADD CONSTRAINT `customer_family_members_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_family_members` ADD CONSTRAINT `customer_family_members_related_customer_id_fkey` FOREIGN KEY (`related_customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_account_type_id_fkey` FOREIGN KEY (`account_type_id`) REFERENCES `account_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_approval_request_id_fkey` FOREIGN KEY (`approval_request_id`) REFERENCES `approval_requests`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_applications` ADD CONSTRAINT `account_applications_funding_account_id_fkey` FOREIGN KEY (`funding_account_id`) REFERENCES `accounts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `accounts` ADD CONSTRAINT `accounts_account_type_id_fkey` FOREIGN KEY (`account_type_id`) REFERENCES `account_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `accounts` ADD CONSTRAINT `accounts_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `accounts` ADD CONSTRAINT `accounts_branch_id_fkey` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_holders` ADD CONSTRAINT `account_holders_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_holders` ADD CONSTRAINT `account_holders_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_status_history` ADD CONSTRAINT `account_status_history_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_balances` ADD CONSTRAINT `account_balances_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_holds` ADD CONSTRAINT `account_holds_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `approval_steps` ADD CONSTRAINT `approval_steps_workflow_id_fkey` FOREIGN KEY (`workflow_id`) REFERENCES `approval_workflows`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_workflow_id_fkey` FOREIGN KEY (`workflow_id`) REFERENCES `approval_workflows`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_maker_user_id_fkey` FOREIGN KEY (`maker_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `approval_actions` ADD CONSTRAINT `approval_actions_approval_request_id_fkey` FOREIGN KEY (`approval_request_id`) REFERENCES `approval_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `approval_actions` ADD CONSTRAINT `approval_actions_action_by_fkey` FOREIGN KEY (`action_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_accounts` ADD CONSTRAINT `ledger_accounts_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `ledger_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_mappings` ADD CONSTRAINT `ledger_mappings_ledger_account_id_fkey` FOREIGN KEY (`ledger_account_id`) REFERENCES `ledger_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_counter_account_id_fkey` FOREIGN KEY (`counter_account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_initiated_by_fkey` FOREIGN KEY (`initiated_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_reversal_of_id_fkey` FOREIGN KEY (`reversal_of_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_cash_session_id_fkey` FOREIGN KEY (`cash_session_id`) REFERENCES `cash_sessions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_financial_year_id_fkey` FOREIGN KEY (`financial_year_id`) REFERENCES `financial_years`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_posted_by_fkey` FOREIGN KEY (`posted_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_reversal_of_entry_id_fkey` FOREIGN KEY (`reversal_of_entry_id`) REFERENCES `journal_entries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_journal_entry_id_fkey` FOREIGN KEY (`journal_entry_id`) REFERENCES `journal_entries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_ledger_account_id_fkey` FOREIGN KEY (`ledger_account_id`) REFERENCES `ledger_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fd_accounts` ADD CONSTRAINT `fd_accounts_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fd_accounts` ADD CONSTRAINT `fd_accounts_scheme_id_fkey` FOREIGN KEY (`scheme_id`) REFERENCES `fd_schemes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fd_accounts` ADD CONSTRAINT `fd_accounts_payout_account_id_fkey` FOREIGN KEY (`payout_account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fd_accounts` ADD CONSTRAINT `fd_accounts_renewed_from_id_fkey` FOREIGN KEY (`renewed_from_id`) REFERENCES `fd_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `rd_accounts` ADD CONSTRAINT `rd_accounts_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `rd_accounts` ADD CONSTRAINT `rd_accounts_scheme_id_fkey` FOREIGN KEY (`scheme_id`) REFERENCES `rd_schemes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `rd_installments` ADD CONSTRAINT `rd_installments_rd_account_id_fkey` FOREIGN KEY (`rd_account_id`) REFERENCES `rd_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `rd_installments` ADD CONSTRAINT `rd_installments_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `daily_deposit_accounts` ADD CONSTRAINT `daily_deposit_accounts_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `daily_deposit_accounts` ADD CONSTRAINT `daily_deposit_accounts_scheme_id_fkey` FOREIGN KEY (`scheme_id`) REFERENCES `daily_deposit_schemes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `daily_deposit_accounts` ADD CONSTRAINT `daily_deposit_accounts_agent_employee_id_fkey` FOREIGN KEY (`agent_employee_id`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `deposit_collection_entries` ADD CONSTRAINT `deposit_collection_entries_dd_account_id_fkey` FOREIGN KEY (`dd_account_id`) REFERENCES `daily_deposit_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `deposit_collection_entries` ADD CONSTRAINT `deposit_collection_entries_agent_employee_id_fkey` FOREIGN KEY (`agent_employee_id`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `deposit_collection_entries` ADD CONSTRAINT `deposit_collection_entries_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_groups` ADD CONSTRAINT `chit_groups_scheme_id_fkey` FOREIGN KEY (`scheme_id`) REFERENCES `chit_schemes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_members` ADD CONSTRAINT `chit_members_group_id_fkey` FOREIGN KEY (`group_id`) REFERENCES `chit_groups`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_members` ADD CONSTRAINT `chit_members_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_members` ADD CONSTRAINT `chit_members_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_installments` ADD CONSTRAINT `chit_installments_member_id_fkey` FOREIGN KEY (`member_id`) REFERENCES `chit_members`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_installments` ADD CONSTRAINT `chit_installments_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_auctions` ADD CONSTRAINT `chit_auctions_group_id_fkey` FOREIGN KEY (`group_id`) REFERENCES `chit_groups`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_auctions` ADD CONSTRAINT `chit_auctions_winning_member_id_fkey` FOREIGN KEY (`winning_member_id`) REFERENCES `chit_members`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_bids` ADD CONSTRAINT `chit_bids_auction_id_fkey` FOREIGN KEY (`auction_id`) REFERENCES `chit_auctions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chit_bids` ADD CONSTRAINT `chit_bids_member_id_fkey` FOREIGN KEY (`member_id`) REFERENCES `chit_members`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_applications` ADD CONSTRAINT `loan_applications_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_applications` ADD CONSTRAINT `loan_applications_scheme_id_fkey` FOREIGN KEY (`scheme_id`) REFERENCES `loan_schemes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_applications` ADD CONSTRAINT `loan_applications_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_applications` ADD CONSTRAINT `loan_applications_approval_request_id_fkey` FOREIGN KEY (`approval_request_id`) REFERENCES `approval_requests`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_guarantors` ADD CONSTRAINT `loan_guarantors_loan_application_id_fkey` FOREIGN KEY (`loan_application_id`) REFERENCES `loan_applications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_guarantors` ADD CONSTRAINT `loan_guarantors_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loans` ADD CONSTRAINT `loans_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loans` ADD CONSTRAINT `loans_application_id_fkey` FOREIGN KEY (`application_id`) REFERENCES `loan_applications`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loans` ADD CONSTRAINT `loans_scheme_id_fkey` FOREIGN KEY (`scheme_id`) REFERENCES `loan_schemes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loans` ADD CONSTRAINT `loans_disbursement_account_id_fkey` FOREIGN KEY (`disbursement_account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_repayment_schedules` ADD CONSTRAINT `loan_repayment_schedules_loan_id_fkey` FOREIGN KEY (`loan_id`) REFERENCES `loans`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_repayments` ADD CONSTRAINT `loan_repayments_loan_id_fkey` FOREIGN KEY (`loan_id`) REFERENCES `loans`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_repayments` ADD CONSTRAINT `loan_repayments_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_requests` ADD CONSTRAINT `payment_requests_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_requests` ADD CONSTRAINT `payment_requests_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_requests` ADD CONSTRAINT `payment_requests_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_gateway_transactions` ADD CONSTRAINT `payment_gateway_transactions_payment_request_id_fkey` FOREIGN KEY (`payment_request_id`) REFERENCES `payment_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_refunds` ADD CONSTRAINT `payment_refunds_payment_request_id_fkey` FOREIGN KEY (`payment_request_id`) REFERENCES `payment_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_registers` ADD CONSTRAINT `cash_registers_branch_id_fkey` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_registers` ADD CONSTRAINT `cash_registers_ledger_account_id_fkey` FOREIGN KEY (`ledger_account_id`) REFERENCES `ledger_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_sessions` ADD CONSTRAINT `cash_sessions_cash_register_id_fkey` FOREIGN KEY (`cash_register_id`) REFERENCES `cash_registers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_sessions` ADD CONSTRAINT `cash_sessions_cashier_user_id_fkey` FOREIGN KEY (`cashier_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_movements` ADD CONSTRAINT `cash_movements_cash_session_id_fkey` FOREIGN KEY (`cash_session_id`) REFERENCES `cash_sessions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_movements` ADD CONSTRAINT `cash_movements_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `leads` ADD CONSTRAINT `leads_assigned_to_fkey` FOREIGN KEY (`assigned_to`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `leads` ADD CONSTRAINT `leads_converted_customer_id_fkey` FOREIGN KEY (`converted_customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lead_followups` ADD CONSTRAINT `lead_followups_lead_id_fkey` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `service_requests` ADD CONSTRAINT `service_requests_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_preferences` ADD CONSTRAINT `notification_preferences_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_delivery_logs` ADD CONSTRAINT `notification_delivery_logs_notification_id_fkey` FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_user_id_fkey` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `document_access_logs` ADD CONSTRAINT `document_access_logs_document_id_fkey` FOREIGN KEY (`document_id`) REFERENCES `customer_documents`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `document_access_logs` ADD CONSTRAINT `document_access_logs_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
