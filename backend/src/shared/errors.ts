/**
 * Application errors carry a stable, language-neutral `code` that the
 * frontends translate. Messages are English developer hints only.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
    public readonly details?: unknown,
  ) {
    super(message ?? code);
  }
}

export const badRequest = (code: string, message?: string, details?: unknown) => new AppError(400, code, message, details);
export const unauthorized = (code = 'UNAUTHORIZED', message?: string) => new AppError(401, code, message);
export const forbidden = (code = 'FORBIDDEN', message?: string) => new AppError(403, code, message);
export const notFound = (code = 'NOT_FOUND', message?: string) => new AppError(404, code, message);
export const conflict = (code: string, message?: string, details?: unknown) => new AppError(409, code, message, details);
export const unprocessable = (code: string, message?: string, details?: unknown) => new AppError(422, code, message, details);

export function assert(condition: unknown, error: AppError): asserts condition {
  if (!condition) throw error;
}
