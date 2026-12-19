import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { authenticate, enforceAccountSecurity } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, ok, paged, pageArgs, paginationQuery } from '../../shared/http';
import { notFound } from '../../shared/errors';

/** Notifications are per user and shared by both portals (employees and customers). */
export const notificationsRouter = Router();
notificationsRouter.use(authenticate, enforceAccountSecurity);

notificationsRouter.get(
  '/',
  validate(paginationQuery.extend({ unread: z.coerce.boolean().optional() }), 'query'),
  ah(async (req, res) => {
    const q = req.query as any;
    const where = { user_id: req.auth!.userId, ...(q.unread ? { read_at: null } : {}) };
    const [items, total, unread] = await Promise.all([
      prisma.notifications.findMany({ where, ...pageArgs(q), orderBy: { id: 'desc' } }),
      prisma.notifications.count({ where }),
      prisma.notifications.count({ where: { user_id: req.auth!.userId, read_at: null } }),
    ]);
    res.setHeader('X-Unread-Count', String(unread));
    paged(res, items.map((n) => ({ ...n, params: n.params ? JSON.parse(n.params) : {} })), total, q);
  }),
);

notificationsRouter.get('/unread-count', ah(async (req, res) => ok(res, { unread: await prisma.notifications.count({ where: { user_id: req.auth!.userId, read_at: null } }) })));

notificationsRouter.post('/:id/read', validate(idParam, 'params'), ah(async (req, res) => {
  const r = await prisma.notifications.updateMany({ where: { id: Number(req.params.id), user_id: req.auth!.userId }, data: { read_at: new Date() } });
  if (!r.count) throw notFound();
  ok(res, { read: true });
}));

notificationsRouter.post('/read-all', ah(async (req, res) => {
  const r = await prisma.notifications.updateMany({ where: { user_id: req.auth!.userId, read_at: null }, data: { read_at: new Date() } });
  ok(res, { updated: r.count });
}));

notificationsRouter.get('/preferences', ah(async (req, res) => ok(res, await prisma.notification_preferences.findMany({ where: { user_id: req.auth!.userId } }))));

notificationsRouter.put(
  '/preferences',
  validate(z.object({ preferences: z.array(z.object({ channel: z.enum(['EMAIL', 'SMS', 'IN_APP']), eventCode: z.string().regex(/^[A-Z_]{3,40}$/), enabled: z.boolean() })).max(60) })),
  ah(async (req, res) => {
    for (const p of req.body.preferences) {
      await prisma.notification_preferences.upsert({
        where: { user_id_channel_event_code: { user_id: req.auth!.userId, channel: p.channel, event_code: p.eventCode } },
        create: { user_id: req.auth!.userId, channel: p.channel, event_code: p.eventCode, enabled: p.enabled },
        update: { enabled: p.enabled },
      });
    }
    ok(res, { updated: req.body.preferences.length });
  }),
);
