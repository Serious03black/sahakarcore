import { Prisma, PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: [{ level: 'warn', emit: 'stdout' }, { level: 'error', emit: 'stdout' }],
});

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

/** Options used for every financial database transaction. */
export const FINANCIAL_TX_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 30_000,
} as const;

/** Run `fn` inside an interactive transaction, retrying on deadlocks / lock timeouts. */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>, retries = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, FINANCIAL_TX_OPTIONS);
    } catch (err: any) {
      const msg = String(err?.message ?? '');
      const retryable = err?.code === 'P2034' || /deadlock|lock wait timeout|1213|1205/i.test(msg);
      if (!retryable || attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 25 * attempt + Math.random() * 50));
    }
  }
}
