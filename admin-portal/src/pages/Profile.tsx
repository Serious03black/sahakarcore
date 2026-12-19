import { useState } from 'react';
import { Bell, CheckCheck, Monitor } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n, type Lang } from '@/lib/i18n';
import { useAction, useGet, useList } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, KV, PageHeader, Select, Spinner, cx } from '@/components/ui';
import { ChangePasswordForm, MfaSetup } from './Gate';

export function ProfilePage() {
  const { me } = useAuth();
  const { t, lang, setLang } = useI18n();
  const sessions = useGet<any[]>('/auth/sessions');
  const revoke = useAction((id: number) => api.del(`/auth/sessions/${id}`), { success: t('auth.revoked') });
  const saveLang = useAction((l: Lang) => api.put('/auth/language', { language: l }), { success: t('c.saved'), onDone: (r: any) => setLang(r.language) });
  if (!me) return <Spinner />;
  return (
    <div className="space-y-5">
      <PageHeader title={t('nav.profile')} />
      <Card title={me.employee?.fullName ?? me.username}>
        <KV items={[
          [t('auth.username'), me.username], [t('emp.code'), me.employee?.code], [t('emp.designation'), me.employee?.designation], [t('cust.branch'), me.employee?.branch],
          [t('emp.roles'), me.roles.map((r) => t(`role.${r}`)).join(', ')], [t('c.mobile'), me.mobile], [t('c.email'), me.email],
          ['MFA', me.mfaEnabled ? t('auth.mfaEnabled') : t('auth.mfaDisabled')],
        ]} />
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <ChangePasswordForm />
        <div className="space-y-5">
          <MfaSetup />
          <Card title={t('c.language')}>
            <div className="flex items-center gap-3">
              <Select className="w-48" value={lang} onChange={(e) => saveLang.mutate(e.target.value as Lang)}>
                <option value="en">English</option>
                <option value="mr">मराठी</option>
              </Select>
              <span className="text-xs text-slate-500">{t('auth.langNote')}</span>
            </div>
          </Card>
        </div>
      </div>
      <Card title={t('auth.sessions')}>
        {sessions.error ? <ErrorBox error={sessions.error} /> : !sessions.data ? <Spinner /> : (
          <ul className="divide-y divide-slate-100">
            {sessions.data.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="flex items-center gap-3">
                  <Monitor className="h-4 w-4 text-slate-400" />
                  <div>
                    <div className="font-medium">{s.audience === 'admin' ? t('app.admin') : t('auth.customerPortal')} {s.current && <span className="ml-1 rounded bg-emerald-100 px-1.5 text-xs text-emerald-700">{t('auth.thisDevice')}</span>}</div>
                    <div className="max-w-xl truncate text-xs text-slate-500">{s.ip_address} · {s.user_agent}</div>
                    <div className="text-xs text-slate-400">{t('auth.lastSeen')} {dateTime(s.last_seen_at)} · {t('c.created')} {dateTime(s.created_at)}</div>
                  </div>
                </div>
                {!s.current && <Button size="sm" variant="secondary" loading={revoke.isPending} onClick={() => revoke.mutate(s.id)}>{t('auth.revoke')}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function NotificationsPage() {
  const { t } = useI18n();
  const [unread, setUnread] = useState(false);
  const list = useList<any>('/notifications', { unread: unread || undefined }, 30);
  const read = useAction((id: number) => api.post(`/notifications/${id}/read`));
  const all = useAction(() => api.post('/notifications/read-all'), { success: t('notif.allRead') });
  return (
    <div>
      <PageHeader title={t('nav.notifications')} actions={<>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />{t('notif.unreadOnly')}</label>
        <Button variant="secondary" loading={all.isPending} onClick={() => all.mutate()}><CheckCheck className="h-4 w-4" />{t('notif.markAll')}</Button>
      </>} />
      <Card bodyClass="p-0">
        {list.error ? <div className="p-4"><ErrorBox error={list.error} /></div> : list.isLoading ? <Spinner /> : !list.rows.length ? <Empty>{t('notif.none')}</Empty> : (
          <ul className="divide-y divide-slate-100">
            {list.rows.map((n) => (
              <li key={n.id} className={cx('flex items-start gap-3 px-4 py-3', !n.read_at && 'bg-brand-50/50')}>
                <Bell className={cx('mt-0.5 h-4 w-4 shrink-0', n.read_at ? 'text-slate-300' : 'text-brand-600')} />
                <div className="flex-1 text-sm">
                  <div className={cx(!n.read_at && 'font-medium')}>{t(`n.${n.event_code}`, n.params ?? {})}</div>
                  <div className="text-xs text-slate-500">{dateTime(n.created_at)}</div>
                </div>
                {!n.read_at && <Button size="sm" variant="ghost" onClick={() => read.mutate(n.id)}>{t('notif.markRead')}</Button>}
              </li>
            ))}
          </ul>
        )}
        {list.meta && list.meta.totalPages > 1 && (
          <div className="flex justify-end gap-2 border-t p-3">
            <Button size="sm" variant="secondary" disabled={list.page <= 1} onClick={() => list.setPage(list.page - 1)}>{t('c.prev')}</Button>
            <Button size="sm" variant="secondary" disabled={list.page >= list.meta.totalPages} onClick={() => list.setPage(list.page + 1)}>{t('c.next')}</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
