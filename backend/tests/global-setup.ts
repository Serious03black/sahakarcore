/**
 * Recreates the TEST database (never the dev/prod one), applies migrations and
 * seeds reference data. Runs once before all test files.
 */
import { execSync } from 'node:child_process';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

export default async function setup() {
  const root = path.resolve(__dirname, '..');
  dotenv.config({ path: path.join(root, '.env') });
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(dbName)) throw new Error(`Refusing to recreate "${dbName}": the test database name must contain "test"`);

  const serverUrl = new URL(url);
  serverUrl.pathname = '/mysql';
  const admin = new PrismaClient({ datasourceUrl: serverUrl.toString() });
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${dbName}\``);
  await admin.$executeRawUnsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.$disconnect();

  // Random per run: nothing reusable is written to source control.
  const ceoPassword = `T-${crypto.randomBytes(9).toString('base64url')}`;
  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test', SEED_CEO_USERNAME: 'ceo', SEED_CEO_PASSWORD: ceoPassword };
  execSync('npx prisma migrate deploy', { cwd: root, env, stdio: 'pipe' });
  execSync('npx tsx prisma/seed.ts', { cwd: root, env, stdio: 'pipe' });

  process.env.TEST_CEO_PASSWORD = ceoPassword;
}
