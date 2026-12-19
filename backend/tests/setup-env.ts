import path from 'node:path';
import dotenv from 'dotenv';

// Must run before any application module is imported: point Prisma at the test DB.
dotenv.config({ path: path.resolve(__dirname, '../.env') });
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.DISABLE_JOBS = 'true';
process.env.EMAIL_PROVIDER = 'console';
process.env.SMS_PROVIDER = 'console';
process.env.PAYMENT_PROVIDER = 'sandbox';
