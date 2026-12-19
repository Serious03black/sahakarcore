import { prisma } from '../../database/prisma';
import { logger } from '../../config/logger';
import { maskEmail, maskMobile } from '../../shared/crypto';
import { emailProvider, smsProvider } from '../../services/providers';
import { translate, type Lang } from '../../services/i18n';
import { getSetting } from '../../shared/settings';

/** Events that also go out by SMS/e-mail by default (others are in-app only unless enabled). */
const OUTBOUND_DEFAULT = new Set([
  'ACCOUNT_ACTIVATED', 'TXN_CREDIT', 'TXN_DEBIT', 'LOAN_DISBURSED', 'LOAN_SANCTIONED',
  'PAYMENT_SUCCESS', 'WITHDRAWAL_APPROVED', 'DEPOSIT_MATURED', 'REFERRAL_COMMISSION_CREDITED',
]);

/**
 * Create an in-app notification (always) and deliver it by SMS / e-mail per
 * user preferences. Delivery happens after the caller's transaction has
 * committed; failures are logged in notification_delivery_logs, never thrown.
 */
export async function notifyUser(userId: number | null | undefined, eventCode: string, params: Record<string, unknown> = {}) {
  if (!userId) return;
  try {
    const user = await prisma.users.findUnique({ where: { id: userId }, include: { notification_preferences: true } });
    if (!user) return;
    const n = await prisma.notifications.create({ data: { user_id: userId, event_code: eventCode, params: JSON.stringify(params) } });
    const pref = (ch: 'EMAIL' | 'SMS') => {
      const p = user.notification_preferences.find((x) => x.channel === ch && x.event_code === eventCode);
      return p ? p.enabled : OUTBOUND_DEFAULT.has(eventCode);
    };
    const lang = (user.preferred_language === 'mr' ? 'mr' : 'en') as Lang;
    const institution = await getSetting(lang === 'mr' ? 'institution.name_mr' : 'institution.name', 'SahakarCore');
    const text = translate(eventCode, lang, { institution, ...params });
    if (user.mobile && pref('SMS')) {
      const r = await smsProvider.send(user.mobile, text);
      await prisma.notification_delivery_logs.create({
        data: { notification_id: n.id, channel: 'SMS', recipient_mask: maskMobile(user.mobile), provider: r.provider, status: r.status, error: r.error },
      });
    }
    if (user.email && pref('EMAIL')) {
      const r = await emailProvider.send(user.email, `${institution}: ${eventCode.replace(/_/g, ' ')}`, text);
      await prisma.notification_delivery_logs.create({
        data: { notification_id: n.id, channel: 'EMAIL', recipient_mask: maskEmail(user.email), provider: r.provider, status: r.status, error: r.error },
      });
    }
  } catch (err) {
    logger.warn({ err: String(err), eventCode }, 'notification failed');
  }
}

/**
 * Direct (non-persisted) message for secrets such as activation / reset codes:
 * delivered to the registered mobile / e-mail only; never stored in plain text.
 */
export async function sendSecretMessage(to: { mobile?: string | null; email?: string | null; lang?: string | null }, eventCode: string, params: Record<string, unknown>) {
  const lang = (to.lang === 'mr' ? 'mr' : 'en') as Lang;
  const institution = await getSetting(lang === 'mr' ? 'institution.name_mr' : 'institution.name', 'SahakarCore');
  const text = translate(eventCode, lang, { institution, ...params });
  if (to.mobile) await smsProvider.send(to.mobile, text);
  if (to.email) await emailProvider.send(to.email, institution, text);
}
