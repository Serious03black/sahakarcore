import cron from 'node-cron';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { processFdMaturities } from '../modules/fd/fd.service';
import { markOverdueRdInstallments } from '../modules/rd/rd.service';
import { reconcilePayments, systemUserId } from '../modules/payments/payments.service';
import { runReconciliation } from '../modules/ledger/ledger.routes';
import { prisma } from '../database/prisma';
import { businessDate } from '../shared/dates';
import { previousPeriod, runFdReferralCommissions, runMonthlyCommissions, runStaffFdCommissions } from '../modules/referrals/referrals.service';

const running = new Set<string>();

/** Runs a job unless the previous run of the same job is still in progress. */
async function run(name: string, fn: () => Promise<unknown>) {
  if (running.has(name)) return logger.warn({ job: name }, 'job still running, skipped');
  running.add(name);
  const started = Date.now();
  try {
    const result = await fn();
    logger.info({ job: name, ms: Date.now() - started, result }, 'job finished');
  } catch (err) {
    logger.error({ job: name, err }, 'job failed');
  } finally {
    running.delete(name);
  }
}

export const jobs = {
  fdMaturities: async () => processFdMaturities(await systemUserId()),
  rdOverdue: () => markOverdueRdInstallments(),
  expirePayments: () => prisma.payment_requests.updateMany({ where: { direction: 'DEPOSIT', status: { in: ['INITIATED', 'PENDING'] }, expires_at: { lt: new Date() } }, data: { status: 'EXPIRED' } }),
  paymentReconciliation: () => reconcilePayments(null),
  ledgerReconciliation: () => runReconciliation(null),
  // Daily is fine: last month is calculated once (unique per customer/month), later runs only credit what is pending.
  referralCommissions: async () => {
    const sysId = await systemUserId();
    const chit = await runMonthlyCommissions(previousPeriod(), sysId);
    const fd = await runFdReferralCommissions(businessDate(), sysId);
    const staffFd = await runStaffFdCommissions(businessDate());
    return { chit, fd, staffFd };
  },
};

/** Schedules background jobs in the institution's timezone. */
export function startScheduler() {
  const tz = { timezone: env.APP_TIMEZONE };
  cron.schedule('5 0 * * *', () => run('fdMaturities', jobs.fdMaturities), tz);
  cron.schedule('15 0 * * *', () => run('rdOverdue', jobs.rdOverdue), tz);
  cron.schedule('*/10 * * * *', () => run('expirePayments', jobs.expirePayments), tz);
  cron.schedule('30 * * * *', () => run('paymentReconciliation', jobs.paymentReconciliation), tz);
  cron.schedule('45 23 * * *', () => run('ledgerReconciliation', jobs.ledgerReconciliation), tz);
  cron.schedule('30 0 * * *', () => run('referralCommissions', jobs.referralCommissions), tz);
  logger.info('scheduler started');
}
