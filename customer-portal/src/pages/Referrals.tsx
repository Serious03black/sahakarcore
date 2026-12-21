import { useState } from 'react';
import { Copy, Gift, Share2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { useGet } from '@/lib/hooks';
import { date, dateTime, inr } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Notice, Spinner, StatusBadge } from '@/components/ui';
import { BackLink, List, RowLink } from '@/components/domain';

/**
 * Refer & earn. The API returns only the logged-in customer's own referrals and commissions
 * (as the referrer); referred customers' names are masked.
 */
export function ReferralsPage() {
  const { t } = useI18n();
  const q = useGet<any>('/me/referrals');
  const [copied, setCopied] = useState(false);
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const x = q.data;
  const message = t('ref.shareText', { code: x.referralCode });
  const copy = async () => {
    try { await navigator.clipboard.writeText(x.referralCode); setCopied(true); } catch { /* clipboard unavailable */ }
  };
  const share = async () => {
    try { await navigator.share({ title: t('ref.title'), text: message }); } catch { /* cancelled */ }
  };
  return (
    <div className="space-y-5">
      <BackLink to="/more" />
      <h1 className="text-xl font-semibold">{t('ref.title')}</h1>

      <div className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 p-5 text-white shadow">
        <div className="flex items-center gap-2 text-sm text-white/80"><Gift className="h-4 w-4" />{t('ref.yourCode')}</div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-widest">{x.referralCode}</div>
        <p className="mt-2 text-sm text-white/85">{t('ref.howItWorks', { rate: x.ratePercent })}</p>
        <p className="mt-1 text-sm text-white/85">{t('ref.fdHowItWorks', { existingRate: x.fdExistingRatePercent, onlyRate: x.fdOnlyRatePercent })}</p>
        <p className="mt-1 text-xs text-white/75">{x.hasActiveFd ? t('ref.fdTierActive', { rate: x.fdExistingRatePercent }) : t('ref.fdTierOnly', { rate: x.fdOnlyRatePercent, activeRate: x.fdExistingRatePercent })}</p>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" size="sm" onClick={copy}><Copy className="h-4 w-4" />{copied ? t('ref.copied') : t('ref.copy')}</Button>
          {typeof navigator.share === 'function' && <Button variant="secondary" size="sm" onClick={share}><Share2 className="h-4 w-4" />{t('ref.share')}</Button>}
        </div>
      </div>
      {!x.enabled && <Notice kind="warn">{t('ref.paused')}</Notice>}

      <div className="grid grid-cols-2 gap-3">
        <Card><div className="text-xs text-slate-500">{t('ref.totalEarned')}</div><div className="mt-1 text-xl font-semibold tabular-nums">{inr(x.totals.earned)}</div></Card>
        <Card><div className="text-xs text-slate-500">{t('ref.lastMonth', { period: x.totals.lastMonthPeriod })}</div><div className="mt-1 text-xl font-semibold tabular-nums">{inr(x.totals.lastMonth)}</div></Card>
        <Card><div className="text-xs text-slate-500">{t('ref.creditedTotal')}</div><div className="mt-1 text-lg font-semibold tabular-nums">{inr(x.totals.credited)}</div></Card>
        <Card><div className="text-xs text-slate-500">{t('ref.referredCount')}</div><div className="mt-1 text-lg font-semibold tabular-nums">{x.totals.referredCustomers}</div></Card>
      </div>
      {x.totals.pending !== '0.00' && <Notice kind="warn">{t('ref.pendingNotice', { amount: inr(x.totals.pending) })}</Notice>}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('ref.commissionHistory')}</h2>
        {!x.commissions.length ? <Card><Empty>{t('ref.noCommissions')}</Empty></Card> : (
          <List>
            {x.commissions.map((c: any) => (
              <RowLink key={c.id}
                title={`${c.sourceType === 'FD' ? t('ref.sourceFD', { year: c.fdYear ?? 1 }) : t('ref.sourceChit')} · ${c.period} · ${c.referredName}`}
                sub={`${t('ref.onAmount', { amount: inr(c.baseAmount), rate: c.ratePercent })}${c.accountNo ? ` · ${c.accountNo}` : ''}${c.creditedAt ? ` · ${dateTime(c.creditedAt)}` : ''}`}
                right={inr(c.amount)} rightSub={<StatusBadge status={c.status} />} />
            ))}
          </List>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('ref.yourReferrals')}</h2>
        {!x.referrals.length ? <Card><Empty>{t('ref.noReferrals')}</Empty></Card> : (
          <List>
            {x.referrals.map((r: any, i: number) => <RowLink key={i} title={r.name} sub={`${t('ref.since')} ${date(r.since)}`} />)}
          </List>
        )}
      </section>
      <p className="text-xs text-slate-500">{t('ref.terms')}</p>
    </div>
  );
}
