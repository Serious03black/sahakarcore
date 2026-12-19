import express, { type RequestHandler, type Router } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { env, isProd } from './config/env';
import { prisma } from './database/prisma';
import { apiLimiter, errorHandler, notFoundHandler, requestContext, webhookLimiter } from './middleware/common';
import { buildOpenApi } from './docs/openapi';

import { authRouter } from './modules/auth/auth.routes';
import { employeesRouter } from './modules/employees/employees.routes';
import { customersRouter } from './modules/customers/customers.routes';
import { kycRouter } from './modules/kyc/kyc.routes';
import { accountsRouter } from './modules/accounts/accounts.routes';
import { approvalsRouter } from './modules/approvals/approvals.routes';
import { transactionsRouter } from './modules/transactions/transactions.routes';
import { ledgerRouter } from './modules/ledger/ledger.routes';
import { cashierRouter } from './modules/cashier/cashier.routes';
import { fdRouter } from './modules/fd/fd.routes';
import { rdRouter } from './modules/rd/rd.routes';
import { ddRouter } from './modules/daily-deposit/dd.routes';
import { chitRouter } from './modules/chit-fund/chit.routes';
import { loansRouter } from './modules/loans/loans.routes';
import { paymentsRouter, webhookRouter } from './modules/payments/payments.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { settingsRouter } from './modules/settings/settings.routes';
import { crmRouter } from './modules/crm/crm.routes';
import { meRouter } from './modules/me/me.routes';
import { referralsRouter } from './modules/referrals/referrals.routes';
import { salesRouter } from './modules/sales/sales.routes';

/** Mount table (also drives the generated OpenAPI document). */
export const MOUNTS: { path: string; router: Router; tag: string; prefixes?: string[] }[] = [
  { path: '/auth', router: authRouter, tag: 'Auth' },
  { path: '/employees', router: employeesRouter, tag: 'Employees' },
  { path: '/customers', router: customersRouter, tag: 'Customers' },
  { path: '', router: kycRouter, tag: 'KYC & Documents', prefixes: ['/customers', '/kyc', '/documents'] },
  { path: '', router: accountsRouter, tag: 'Accounts & Applications', prefixes: ['/products', '/applications', '/accounts', '/holds'] },
  { path: '/approvals', router: approvalsRouter, tag: 'Approvals' },
  { path: '/transactions', router: transactionsRouter, tag: 'Transactions' },
  { path: '/ledger', router: ledgerRouter, tag: 'Ledger & Accounting' },
  { path: '/cashier', router: cashierRouter, tag: 'Cashier' },
  { path: '/fd', router: fdRouter, tag: 'Fixed Deposits' },
  { path: '/rd', router: rdRouter, tag: 'Recurring Deposits' },
  { path: '/daily-deposit', router: ddRouter, tag: 'Daily Deposit' },
  { path: '/chit-fund', router: chitRouter, tag: 'Chit Fund' },
  { path: '/loans', router: loansRouter, tag: 'Loans' },
  { path: '/payments', router: paymentsRouter, tag: 'Payments' },
  { path: '/reports', router: reportsRouter, tag: 'Reports & Dashboards' },
  { path: '/notifications', router: notificationsRouter, tag: 'Notifications' },
  { path: '/audit', router: auditRouter, tag: 'Audit' },
  { path: '/settings', router: settingsRouter, tag: 'Settings & Schemes' },
  { path: '/crm', router: crmRouter, tag: 'Leads & Service Requests' },
  { path: '/referrals', router: referralsRouter, tag: 'Referrals' },
  { path: '/sales', router: salesRouter, tag: 'Sales Team' },
  { path: '/me', router: meRouter, tag: 'Customer Self-Service' },
];

/**
 * Routers mounted without a path prefix (their routes span several top-level
 * paths) are entered only for their own prefixes, so their router-level
 * middleware (e.g. staff-only auth) never intercepts other modules' requests.
 */
function scoped(prefixes: string[], router: Router): RequestHandler {
  return (req, res, next) => (prefixes.some((p) => req.path === p || req.path.startsWith(`${p}/`)) ? router(req, res, next) : next());
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins, credentials: true, allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'Idempotency-Key', 'Accept-Language'], exposedHeaders: ['X-Request-Id', 'X-Unread-Count'] }));
  app.use(cookieParser());
  app.use(requestContext);

  // Webhooks need the raw body for signature verification: mount before express.json.
  app.use('/api/v1/payments/webhooks', webhookLimiter, webhookRouter);

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  app.get('/api/v1/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ success: true, data: { status: 'ok', db: 'up', time: new Date().toISOString() } });
    } catch {
      res.status(503).json({ success: false, error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
  });

  const api = express.Router();
  api.use(apiLimiter);
  for (const m of MOUNTS) api.use(m.path || '/', m.prefixes ? scoped(m.prefixes, m.router) : m.router);
  app.use('/api/v1', api);

  const spec = buildOpenApi(MOUNTS);
  app.get('/api/openapi.json', (_req, res) => res.json(spec));
  if (!isProd || process.env.ENABLE_API_DOCS === 'true') {
    app.use('/api/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'SahakarCore API' }));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
