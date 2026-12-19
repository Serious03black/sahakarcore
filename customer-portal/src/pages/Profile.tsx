import { useState } from 'react';
import { Bell, CheckCheck, Monitor } from 'lucide-react';
import { api } from '@/lib/api';
import { useI18n, type Lang } from '@/lib/i18n';
import { useAction, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, KV, PageHeader, Spinner, StatusBadge, cx } from '@/components/ui';
import { BackLink } from '@/components/domain';
import { ChangePasswordForm } from './Auth';

export function ProfilePage() {
  const { t } = useI18n();
  const p = useGet<any>('/me/profile');
  const k = useGet<any>('/me/kyc');
  if (p.error) return <ErrorBox error={p.error} />;
  if (!p.data) return <Spinner />;
  const x = p.data;
  return (
    <div className="space-y-4">
      <BackLink to="/more" />
      <PageHeader title={t('nav.profile')} subtitle={t('prof.help')} />
      <Card title={x.full_name} actions={<StatusBadge status={x.status} />}>
        <KV cols={2} items={[
          [t('c.customerNo'), x.customer_no], [t('cust.branch'), x.branch?.name],
          [t('cust.dob'), date(x.date_of_birth)], [t('cust.gender'), t(`gender.${x.gender}`)],
          [t('c.mobile'), x.mobileMasked], [t('c.email'), x.emailMasked ?? '—'],
          [t('cust.occupation'), x.occupation ?? '—'], [t('cust.annualIncome'), x.annual_income ? inr(x.annual_income) : '—'],
        ]} />
      </Card>
      <Card title={t('cust.addresses')}>
        {!x.addresses.length ? <p className="text-sm text-slate-500">—</p> : (
          <ul className="space-y-2 text-sm">
            {x.addresses.map((a: any) => (
              <li key={a.id}><span className="text-xs font-medium text-slate-500">{t(`addr.${a.address_type}`)}{a.is_primary ? ` · ${t('cust.primary')}` : ''}</span><div>{[a.line1, a.line2, a.city, a.district, a.state, a.pincode].filter(Boolean).join(', ')}</div></li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('prof.kyc')} actions={k.data && <StatusBadge status={k.data.kycStatus} />}>
        {k.error ? <ErrorBox error={k.error} /> : !k.data ? <Spinner /> : (
          <div className="space-y-3 text-sm">
            {!k.data.records.length ? <p className="text-slate-500">{t('prof.noKyc')}</p> : (
              <ul className="divide-y divide-slate-100">
                {k.data.records.map((r: any, i: number) => (
                  <li key={i} className="flex items-center justify-between py-2"><span>{t(`id.${r.id_type}`)} · <span className="font-mono">{r.idNumberMasked}</span></span><StatusBadge status={r.status} /></li>
                ))}
              </ul>
            )}
            {k.data.documents.length > 0 && <div className="text-xs text-slate-500">{t('prof.docsOnFile')}: {k.data.documents.map((d: any) => t(`doc.${d.doc_type}`)).join(', ')}</div>}
            <p className="text-xs text-slate-500">{t('prof.kycNote')}</p>
          </div>
        )}
      </Card>
      {x.nominees.length > 0 && (
        <Card title={t('cust.nominees')}>
          <ul className="space-y-1 text-sm">{x.nominees.map((n: any) => <li key={n.id}>{n.full_name} · {n.relationship} · {n.share_percent}%</li>)}</ul>
        </Card>
      )}
      <p className="text-center text-xs text-slate-500">{t('prof.changeVia')}</p>
    </div>
  );
}

export function SecurityPage() {
  const { t, lang, setLang } = useI18n();
  const sessions = useGet<any[]>('/auth/sessions');
  const revoke = useAction((id: number) => api.del(`/auth/sessions/${id}`), { success: t('auth.revoked') });
  const saveLang = useAction((l: Lang) => api.put('/auth/language', { language: l }), { success: t('c.saved'), onDone: (r: any) => setLang(r.language) });
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-4">
      <BackLink to="/more" />
      <PageHeader title={t('nav.security')} />
      <Card title={t('c.language')}>
        <div className="grid grid-cols-2 gap-2">
          {(['en', 'mr'] as Lang[]).map((l) => (
            <button key={l} type="button" onClick={() => saveLang.mutate(l)} className={cx('h-11 rounded-lg text-sm ring-1', lang === l ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white ring-slate-300')}>{l === 'en' ? 'English' : 'मराठी'}</button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">{t('auth.langNote')}</p>
      </Card>
      <Card title={t('auth.changePassword')} actions={!open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('c.edit')}</Button>}>
        {open ? <ChangePasswordForm onDone={() => setOpen(false)} /> : <p className="text-sm text-slate-500">{t('prof.passwordTip')}</p>}
      </Card>
      <Card title={t('auth.sessions')}>
        {sessions.error ? <ErrorBox error={sessions.error} /> : !sessions.data ? <Spinner /> : (
          <ul className="divide-y divide-slate-100">
            {sessions.data.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-3">
                  <Monitor className="h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs text-slate-600">{s.user_agent}</div>
                    <div className="text-xs text-slate-400">{t('auth.lastSeen')} {dateTime(s.last_seen_at)} {s.current && <span className="ml-1 rounded bg-emerald-100 px-1.5 text-emerald-700">{t('auth.thisDevice')}</span>}</div>
                  </div>
                </div>
                {!s.current && <Button size="sm" variant="secondary" loading={revoke.isPending} onClick={() => revoke.mutate(s.id)}>{t('auth.revoke')}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-slate-500">{t('prof.securityTips')}</p>
    </div>
  );
}

export function NotificationsPage() {
  const { t } = useI18n();
  const list = useList<any>('/notifications', {}, 30);
  const read = useAction((id: number) => api.post(`/notifications/${id}/read`));
  const all = useAction(() => api.post('/notifications/read-all'), { success: t('notif.allRead') });
  // Template params may hold transaction-type codes; translate those for display.
  const params = (p: Record<string, string> | null) => {
    const o: Record<string, string> = { ...(p ?? {}) };
    if (o.txnType) o.txnType = t(`txn.${o.txnType}`);
    if (o.status) o.status = t(`s.${o.status}`);
    for (const k of ['amount', 'emi']) if (o[k]) o[k] = inr(o[k], false);
    return o;
  };
  return (
    <div>
      <PageHeader title={t('nav.notifications')} actions={<Button size="sm" variant="secondary" loading={all.isPending} onClick={() => all.mutate()}><CheckCheck className="h-4 w-4" />{t('notif.markAll')}</Button>} />
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        {list.error ? <div className="p-4"><ErrorBox error={list.error} /></div> : list.isLoading ? <Spinner /> : !list.rows.length ? <Empty>{t('notif.none')}</Empty> : (
          <ul className="divide-y divide-slate-100">
            {list.rows.map((n) => (
              <li key={n.id} className={cx('flex items-start gap-3 px-4 py-3', !n.read_at && 'bg-brand-50/60')} onClick={() => !n.read_at && read.mutate(n.id)}>
                <Bell className={cx('mt-0.5 h-4 w-4 shrink-0', n.read_at ? 'text-slate-300' : 'text-brand-600')} />
                <div className="flex-1 text-sm">
                  <div className={cx(!n.read_at && 'font-medium')}>{t(`n.${n.event_code}`, params(n.params))}</div>
                  <div className="text-xs text-slate-500">{dateTime(n.created_at)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {list.meta && list.meta.totalPages > 1 && (
        <div className="mt-3 flex justify-between">
          <Button size="sm" variant="secondary" disabled={list.page <= 1} onClick={() => list.setPage(list.page - 1)}>{t('c.prev')}</Button>
          <Button size="sm" variant="secondary" disabled={list.page >= list.meta.totalPages} onClick={() => list.setPage(list.page + 1)}>{t('c.next')}</Button>
        </div>
      )}
    </div>
  );
}
