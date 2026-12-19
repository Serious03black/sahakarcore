import { Prisma } from '@prisma/client';

/**
 * All money arithmetic uses arbitrary-precision decimals (decimal.js via
 * Prisma.Decimal). JavaScript numbers are never used for money.
 */
export const Decimal = Prisma.Decimal;
export type Dec = Prisma.Decimal;

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const D = (v: Prisma.Decimal.Value | null | undefined): Dec => new Decimal(v ?? 0);
export const ZERO = new Decimal(0);

/** Round to paise using banker-neutral HALF_UP (configurable in one place). */
export const r2 = (v: Prisma.Decimal.Value): Dec => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export const sum = (values: Prisma.Decimal.Value[]): Dec => values.reduce<Dec>((acc, v) => acc.plus(v), ZERO);

export const max = (a: Dec, b: Dec): Dec => (a.greaterThan(b) ? a : b);
export const min = (a: Dec, b: Dec): Dec => (a.lessThan(b) ? a : b);

/** Validates a money string from user input: positive, at most 2 decimal places. */
export const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export function money(v: Dec | null | undefined): string | null {
  return v == null ? null : r2(v).toFixed(2);
}
