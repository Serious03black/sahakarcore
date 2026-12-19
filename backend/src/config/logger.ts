import pino from 'pino';
import { env, isProd, isTest } from './env';

/**
 * Central application logger. Sensitive fields are redacted so that
 * passwords, tokens, KYC numbers and OTPs never reach the log files.
 */
export const logger = pino({
  level: isTest ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.newPassword',
      '*.currentPassword',
      '*.token',
      '*.refreshToken',
      '*.idNumber',
      '*.code',
      '*.otp',
    ],
    censor: '[REDACTED]',
  },
  transport: !isProd && !isTest ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:standard' } } : undefined,
});
