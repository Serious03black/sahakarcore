import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';

/** Wrap async route handlers so rejected promises reach the error middleware. */
export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

/** Uniform success envelope: { success: true, data, meta? } */
export function ok(res: Response, data: unknown, status = 200, meta?: Record<string, unknown>) {
  return res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });
}

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().trim().max(100).optional(),
  sortBy: z.string().max(40).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});
export type PageQuery = z.infer<typeof paginationQuery>;

export function pageArgs(q: PageQuery) {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}

/** Only allow sorting by whitelisted columns. */
export function orderBy(q: PageQuery, allowed: string[], fallback = 'id'): Record<string, 'asc' | 'desc'> {
  const col = q.sortBy && allowed.includes(q.sortBy) ? q.sortBy : fallback;
  return { [col]: q.sortDir };
}

export function paged(res: Response, items: unknown[], total: number, q: PageQuery) {
  return ok(res, items, 200, { page: q.page, pageSize: q.pageSize, total, totalPages: Math.ceil(total / q.pageSize) });
}

export const idParam = z.object({ id: z.coerce.number().int().positive() });
/**
 * Money must arrive as a decimal STRING ("1500.00"). JSON numbers are rejected:
 * they are binary floats in every client and can silently lose precision.
 */
export const moneyString = z
  .string({ invalid_type_error: 'AMOUNT_MUST_BE_DECIMAL_STRING' })
  .trim()
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v), { message: 'INVALID_AMOUNT' })
  .refine((v) => /[1-9]/.test(v), { message: 'AMOUNT_MUST_BE_POSITIVE' });
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'INVALID_DATE');
export const idempotencyKey = z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_:\-]+$/);
