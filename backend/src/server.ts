import { env, isTest } from './config/env';
import { logger } from './config/logger';
import { prisma } from './database/prisma';
import { createApp } from './app';
import { startScheduler } from './jobs/scheduler';

async function main() {
  await prisma.$connect();
  const app = createApp();
  const server = app.listen(env.PORT, () => logger.info(`SahakarCore API listening on :${env.PORT} (docs: /api/docs)`));
  if (!isTest && process.env.DISABLE_JOBS !== 'true') startScheduler();

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down');
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
