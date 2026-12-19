import type { Tx } from '../database/prisma';
import { todayStr } from './dates';

/**
 * Gap-free counters backed by `number_sequences`, incremented under a row
 * lock (SELECT ... FOR UPDATE) inside the caller's transaction, so two
 * concurrent requests can never receive the same number.
 */
export async function nextValue(tx: Tx, name: string): Promise<number> {
  await tx.$executeRaw`INSERT IGNORE INTO number_sequences (name, next_value, updated_at) VALUES (${name}, 1, NOW(3))`;
  const rows = await tx.$queryRaw<{ next_value: number }[]>`SELECT next_value FROM number_sequences WHERE name = ${name} FOR UPDATE`;
  const value = Number(rows[0].next_value);
  await tx.$executeRaw`UPDATE number_sequences SET next_value = next_value + 1, updated_at = NOW(3) WHERE name = ${name}`;
  return value;
}

/** e.g. prefixed(tx, 'TXN') -> TXN20261202000042 (sequence resets daily). */
export async function dailyNumber(tx: Tx, prefix: string, pad = 6): Promise<string> {
  const day = todayStr().replace(/-/g, '');
  const n = await nextValue(tx, `${prefix}-${day}`);
  return `${prefix}${day}${String(n).padStart(pad, '0')}`;
}

/** e.g. yearlyNumber(tx, 'APP') -> APP2026000123 */
export async function yearlyNumber(tx: Tx, prefix: string, pad = 6): Promise<string> {
  const year = todayStr().slice(0, 4);
  const n = await nextValue(tx, `${prefix}-${year}`);
  return `${prefix}${year}${String(n).padStart(pad, '0')}`;
}

/** Luhn mod-10 check digit, catches single-digit typos in account numbers. */
export function luhnDigit(numeric: string): string {
  let total = 0;
  const digits = numeric.split('').reverse().map(Number);
  digits.forEach((d, i) => {
    let v = i % 2 === 0 ? d * 2 : d;
    if (v > 9) v -= 9;
    total += v;
  });
  return String((10 - (total % 10)) % 10);
}

export function isValidAccountNo(no: string): boolean {
  return /^\d{13}$/.test(no) && luhnDigit(no.slice(0, -1)) === no.slice(-1);
}

/** Account number: branch(3) + product(2) + serial(7) + check(1) = 13 digits. */
export async function nextAccountNumber(tx: Tx, branchCode: string, productCode: string): Promise<string> {
  const n = await nextValue(tx, `ACCOUNT-${branchCode}-${productCode}`);
  const base = `${branchCode}${productCode}${String(n).padStart(7, '0')}`;
  return base + luhnDigit(base);
}
