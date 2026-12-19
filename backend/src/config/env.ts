import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
  API_PUBLIC_URL: z.string().default('http://localhost:4000'),
  CUSTOMER_PORTAL_URL: z.string().default('http://localhost:5174'),
  APP_TIMEZONE: z.string().default('Asia/Kolkata'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 chars'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_MFA_SECRET: z.string().min(32, 'JWT_MFA_SECRET must be at least 32 chars'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'DATA_ENCRYPTION_KEY must be 32 bytes base64'),
  DATA_HASH_PEPPER: z.string().min(16),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(5),
  PDF_FONT_PATH: z.string().optional().default(''),
  PDF_FONT_BOLD_PATH: z.string().optional().default(''),
  EMAIL_PROVIDER: z.enum(['console', 'smtp']).default('console'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().default('SahakarCore <no-reply@example.org>'),
  SMS_PROVIDER: z.enum(['console', 'http']).default('console'),
  SMS_HTTP_URL: z.string().optional().default(''),
  SMS_HTTP_API_KEY: z.string().optional().default(''),
  SMS_SENDER_ID: z.string().optional().default(''),
  PAYMENT_PROVIDER: z.string().default('sandbox'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16),
  BACKUP_DIR: z.string().default('./backups'),
  MYSQLDUMP_PATH: z.string().default('mysqldump'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Do not print values: they may be secrets.
  console.error('Invalid environment configuration:', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  throw new Error('Invalid environment configuration');
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
export const backendRoot = path.resolve(__dirname, '../..');
export const uploadDir = path.resolve(backendRoot, env.UPLOAD_DIR);

if (isProd && env.PAYMENT_PROVIDER === 'sandbox') {
  throw new Error('The sandbox payment provider must not be used in production. Configure a real provider adapter.');
}
