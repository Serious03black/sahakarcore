# SahakarCore database (MySQL 8)

The database can be built in two equivalent ways:

- **Plain SQL**: the scripts in this folder, for DBAs or a MySQL-only install.
- **Prisma Migrate**: `backend/prisma/migrations`, which is what the application normally uses.

Both produce the same structure. This is checked automatically: every table, column, type, NULL/default, index, unique key, foreign key, CHECK rule, trigger, view and procedure is compared (see [Verification](#verification)).

> The SQL files are **generated**: do not edit them by hand. Change `backend/prisma/schema.prisma` (plus a new migration), `backend/prisma/sql/*.sql` or the seeders, then run `npm run db:sql` in `backend/`.

## Files

| File | Contents |
|---|---|
| `schema.sql` | `CREATE DATABASE sahakarcore_db`, then 76 InnoDB/utf8mb4 tables with primary keys, unique keys, NOT NULL and defaults. Money is `DECIMAL(18,2)`; there are no FLOAT/DOUBLE columns. |
| `indexes.sql` | The 122 secondary (non-unique) indexes. |
| `constraints.sql` | The 120 foreign keys and 23 CHECK constraints (balanced journals, one-sided journal lines, positive amounts, non-negative balances, and others). |
| `triggers.sql` | 10 triggers. Posted journal entries and lines cannot be updated or deleted, and neither can transactions or day closings. Approval actions and audit logs are append-only. |
| `views.sql` | 8 reporting views: account balances, trial balance, deposit portfolio, loan outstanding, pending approvals, daily summary, and two integrity views that must always be empty. |
| `procedures.sql` | 3 read-only procedures: `sp_trial_balance(date)`, `sp_account_statement(account, from, to)` and `sp_verify_ledger_integrity()`. |
| `seed.sql` | Reference data: the 7 roles and the permissions matrix, branch 001, chart of accounts and ledger mappings, account types, FD/RD/daily-deposit/loan/chit schemes, approval workflows and steps, transaction limits, system settings, financial year and cash registers. Also the internal `system` user, which is disabled and cannot log in. |
| `sample-data.sql` | **Synthetic** demo data for development only (see below). |
| `rollback.sql` | Drops every SahakarCore object from the selected database. This destroys data. |
| `verify.sql` | Verification queries and constraint tests (read-only; every test is rolled back). |
| `docker-init/` | Used by `docker-compose.yml` to create the test database. |

### About the sample data

`sample-data.sql` was produced by `backend/prisma/sample-data.ts` running through the real application services, so its approvals, journal entries, balances and receipts are consistent. It contains:

- **Staff:** a CEO and 5 staff (manager1, csa1, cashier1, fdrd1, sales1).
- **Customers:** 4 KYC-verified customers (`C0000001` to `C0000004`) with savings accounts and cash deposits.
- **Products:** 2 FDs, 1 RD, 1 daily-deposit account, a disbursed loan with guarantors and a chit group.
- **Other:** leads and a service request.

Every name, number and e-mail address is fictitious.

- **No one can log in** with the sample data as loaded. Every password hash is of a random value that was never displayed or stored. To give a user a one-time temporary password, run `npm run user:set-password -- <username>`. They must change it at first login.
- KYC numbers were encrypted with a throwaway key. They show masked (last 4 digits) but cannot be decrypted.
- Uploaded KYC document files are not included, because they live on disk and not in the database.
- Load it **once**, and **never into production**.

## Requirements

- MySQL **8.0.16 or newer**, which enforces CHECK constraints. MySQL 8.4 LTS is recommended.
- The `mysql` command-line client, which is needed for `procedures.sql` and `verify.sql` because they use `DELIMITER`.
- An account with CREATE, ALTER, INDEX, REFERENCES, TRIGGER, CREATE VIEW, CREATE ROUTINE, INSERT, UPDATE and DELETE on the database.

Examples use `root`. Use your own account; `-p` prompts for the password, so it never appears on the command line.

## Option A: install with plain SQL

Run from the repository root (`sahakarcore/`). In **bash / cmd.exe**:

```bash
# 1. Create the database and tables (schema.sql contains CREATE DATABASE / USE sahakarcore_db)
mysql -u root -p --default-character-set=utf8mb4 < database/schema.sql

# 2. Indexes, then foreign keys and CHECK rules
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/indexes.sql
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/constraints.sql

# 3. Triggers, views and procedures
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/triggers.sql
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/views.sql
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/procedures.sql

# 4. Reference data
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/seed.sql

# 5. (development only) synthetic sample data
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database/sample-data.sql

# 6. Verify: every row must be PASS and the summary must say DATABASE VERIFIED
mysql -u root -p --default-character-set=utf8mb4 --table sahakarcore_db < database/verify.sql
```

`seed.sql` may also be run straight after `schema.sql` (schema, seed, indexes, constraints, triggers, views, procedures, sample-data). That order is tested too.

**Windows PowerShell** has no `<` redirection, and piping text to `mysql` corrupts the Marathi text. Wrap each command in `cmd /c`:

```powershell
cmd /c "mysql -u root -p --default-character-set=utf8mb4 sahakarcore_db < database\seed.sql"
```

### Let Prisma manage the SQL-built database

The application uses Prisma Migrate. Mark the existing migrations as already applied, so that future `prisma migrate deploy` runs only apply new ones. Set `DATABASE_URL` in `backend/.env` first.

```bash
cd backend
npx prisma migrate resolve --applied 20261202160336_init
npx prisma migrate resolve --applied 20261202170000_safeguards
npx prisma migrate status          # -> "Database schema is up to date!"
npm run db:generate                # generate Prisma Client
```

### First login

- **Without sample data:** run `npm run db:seed` in `backend/`. It skips everything that already exists and creates the first CEO account (username `ceo`, or `SEED_CEO_USERNAME`). The one-time password is printed **once**, or taken from `SEED_CEO_PASSWORD`.
- **With sample data:** run `npm run user:set-password -- ceo` for staff, or `npm run user:set-password -- C0000001` for a customer portal login.

## Option B: install with Prisma (normal application path)

```bash
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS sahakarcore_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
cd backend
npm run db:migrate          # prisma migrate deploy: tables, keys, indexes, FKs, CHECKs, triggers, views
npm run db:generate         # Prisma Client
mysql -u root -p sahakarcore_db < ../database/procedures.sql     # reporting procedures (not part of the migrations)
npm run db:seed             # reference data + system user + first CEO (one-time password printed once)
SEED_SAMPLE_DATA=true npm run db:seed    # development only: synthetic sample data
```

During development, `npm run db:migrate:dev` (`prisma migrate dev`) creates new migrations from changes to `schema.prisma`. It needs permission to create a temporary shadow database.

## Verification

**Inside the database.** `verify.sql` checks:

- **Structure:**
  - all 76 tables, 122 indexes, 74 unique keys, 120 foreign keys, 23 CHECK rules, 10 triggers, 8 views and 3 procedures exist;
  - every table is InnoDB/utf8mb4;
  - there are no FLOAT/DOUBLE columns.
- **Data integrity:**
  - no orphan rows on any foreign key;
  - every journal entry is balanced, and its header totals match its lines;
  - the ledger grand total balances;
  - account balances equal the ledger, and every posted transaction has a journal entry.
- **Bad writes are rejected** (each test is rolled back):
  - duplicate account, transaction and customer numbers;
  - invalid account, customer and ledger-account references;
  - an unbalanced journal entry, a two-sided journal line, a non-positive amount and a negative balance;
  - editing or deleting posted journal entries or lines, deleting transactions, and editing audit logs.

**Whole pipeline.** In `backend/`, run:

```bash
MYSQL_BIN=/path/to/mysql VERIFY_SERVER_URL=mysql://root:PASSWORD@127.0.0.1:3306 npm run db:sql:verify
```

It works in two scratch databases, `sahakarcore_sqlverify_raw` and `sahakarcore_sqlverify_prisma`, which it drops and recreates. It:

1. installs every SQL file into a clean database and runs `verify.sql`;
2. builds a second clean database with `prisma migrate deploy` and compares the two structures object by object;
3. runs `prisma migrate diff` from the SQL-built database to `schema.prisma`, which must report no differences;
4. baselines the SQL-built database for Prisma and checks `prisma migrate status`;
5. runs `rollback.sql`, which must leave nothing behind, then reinstalls in the other order and verifies again.

**Quick manual checks**

```sql
USE sahakarcore_db;
SHOW FULL TABLES;                                             -- 76 BASE TABLE (+ _prisma_migrations if baselined) + 8 VIEW
SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME
  FROM information_schema.KEY_COLUMN_USAGE
 WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL;   -- 120 foreign keys
CALL sp_verify_ledger_integrity();                            -- all three result sets must be empty
CALL sp_trial_balance(CURRENT_DATE);
SELECT * FROM v_unbalanced_journal_entries;                   -- must be empty
SELECT * FROM v_balance_projection_mismatches;                -- must be empty
```

## Backup and restore

A consistent online backup of InnoDB, including the procedures, triggers and views:

```bash
mysqldump -u root -p --single-transaction --routines --triggers --events --hex-blob \
  --default-character-set=utf8mb4 --set-gtid-purged=OFF sahakarcore_db   # drop --set-gtid-purged on MariaDB > sahakarcore_db_$(date +%F).sql
```

Back up these as well. Without them a restored database is incomplete:

- **`backend/uploads/`**: the encrypted KYC document files.
- **`DATA_ENCRYPTION_KEY` and `DATA_HASH_PEPPER`** from `backend/.env`. Store them separately and securely: without the key, the encrypted KYC numbers and documents cannot be read.

Restore into a **new, empty** database, then verify it:

```bash
mysql -u root -p -e "CREATE DATABASE sahakarcore_restore CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
mysql -u root -p --default-character-set=utf8mb4 sahakarcore_restore < sahakarcore_db_YYYY-MM-DD.sql
mysql -u root -p --table sahakarcore_restore < database/verify.sql
```

Point `DATABASE_URL` at the restored database only after `verify.sql` reports **DATABASE VERIFIED**. A dump cannot be restored over a database that still holds ledger rows, because the triggers block deleting them. Always restore into an empty database.

Compress and encrypt backups, keep copies off the server, and test a restore regularly. Taking a backup is not proof that it can be restored.

## Regenerating the SQL files

```bash
cd backend
npm run db:sql      # uses a scratch database sahakarcore_sqlgen on the DATABASE_URL server (dropped and recreated)
```

The generator refuses to use the databases named in `DATABASE_URL` or `TEST_DATABASE_URL`. It runs the real seeders with throwaway encryption keys and random passwords that are never displayed, so the generated files contain no usable credentials. Afterwards, drop the scratch database: `DROP DATABASE sahakarcore_sqlgen;`.

## Compatibility notes

- The scripts target MySQL 8. They were also executed successfully on MariaDB 10.4. On MariaDB, CHECK violations report error 4025 instead of MySQL's 3819, and `verify.sql` accepts both.
- The CHECK rules and triggers are a last line of defence. The application enforces the same rules first, and all posting logic lives in the application's ledger engine.
- These scripts and the data model have **not** been reviewed for regulatory compliance (RBI, state co-operative societies acts, and similar). Have a qualified professional review them before production use.
