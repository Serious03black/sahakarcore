import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { Prisma } from '@prisma/client';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { logger } from '../config/logger';
import { isProd, isTest } from '../config/env';
import { AppError, forbidden } from '../shared/errors';
import { safeEqual, uuid } from '../shared/crypto';

export function requestContext(req: Request, res: Response, next: NextFunction) {
  const requestId = (req.headers['x-request-id'] as string)?.slice(0, 40) || uuid();
  req.ctx = { requestId, ip: req.ip ?? 'unknown', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 255) };
  res.setHeader('X-Request-Id', requestId);
  next();
}

type Part = 'body' | 'query' | 'params';
/** Validate and replace req[part] with the parsed (typed, coerced) value. */
export const validate =
  <T extends ZodTypeAny>(schema: T, part: Part = 'body') =>
  (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[part]);
    if (!result.success) return next(result.error);
    if (part === 'query') {
      // req.query is a getter in Express 5; assign defensively.
      Object.defineProperty(req, 'query', { value: result.data, writable: true });
    } else {
      (req as any)[part] = result.data;
    }
    next();
  };

export type Body<T extends ZodTypeAny> = z.infer<T>;

/**
 * Double-submit CSRF protection for the cookie-authenticated endpoints
 * (refresh / logout): the `sc_csrf` cookie must match the X-CSRF-Token header.
 */
export function csrfProtect(req: Request, _res: Response, next: NextFunction) {
  const cookie = req.cookies?.sc_csrf as string | undefined;
  const header = req.headers['x-csrf-token'] as string | undefined;
  if (!cookie || !header || !safeEqual(cookie, header)) return next(forbidden('CSRF_TOKEN_INVALID'));
  next();
}

const limiter = (windowMs: number, limit: number) =>
  rateLimit({
    windowMs,
    limit: isTest ? 10_000 : limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } }),
  });

export const apiLimiter = limiter(60_000, 300);
export const authLimiter = limiter(15 * 60_000, 20);
export const webhookLimiter = limiter(60_000, 600);

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ success: false, error: { code: 'ROUTE_NOT_FOUND', message: 'Route not found' } });
}

/** Central error handler: never leaks stack traces or SQL in production. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = req.ctx?.requestId;
  if (err instanceof ZodError) {
    return res.status(422).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        fields: err.issues.map((i) => ({ path: i.path.join('.'), code: i.message, message: i.message })),
      },
      requestId,
    });
  }
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err, requestId }, 'application error');
    return res.status(err.status).json({ success: false, error: { code: err.code, message: err.message, details: err.details }, requestId });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({ success: false, error: { code: 'DUPLICATE', message: 'Duplicate value', details: err.meta?.target }, requestId });
    }
    if (err.code === 'P2025') return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Record not found' }, requestId });
    if (err.code === 'P2003') return res.status(409).json({ success: false, error: { code: 'REFERENCE_CONSTRAINT', message: 'Related record constraint' }, requestId });
  }
  if ((err as any)?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: { code: 'MALFORMED_JSON', message: 'Malformed JSON' }, requestId });
  }
  if ((err as any)?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, error: { code: 'FILE_TOO_LARGE', message: 'File too large' }, requestId });
  }
  logger.error({ err, requestId }, 'unhandled error');
  return res.status(500).json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: isProd ? 'Internal server error' : String((err as any)?.message ?? err) },
    requestId,
  });
}
