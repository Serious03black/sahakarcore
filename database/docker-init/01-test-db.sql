-- Creates the database used by the automated test-suite and grants the app user access.
CREATE DATABASE IF NOT EXISTS sahakarcore_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON sahakarcore_test.* TO 'sahakar'@'%';
-- Prisma Migrate needs to create a temporary shadow database during `migrate dev`.
GRANT CREATE, DROP ON *.* TO 'sahakar'@'%';
FLUSH PRIVILEGES;
