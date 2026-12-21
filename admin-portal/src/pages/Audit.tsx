import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useList } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import { Button, Card, Input, Modal, Notice, PageHeader, Select, StatusBadge, Tabs, useToast } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';

export function AuditPage() {
  const { t } = useI18n();
  const { hasRole } = useAuth();
  const toast = useToast();
  const isCeo = hasRole('SUPER_ADMIN');
  const [tab, setTab] = useState<'log' | 'docs' | 'logins' | 'sessions' | 'empActivity'>('log');
  const [chain, setChain] = useState<{ ok: boolean; checked: number; brokenAt?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try { setChain(await api.get('/audit/verify-chain')); } catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  const tabs: { id: typeof tab; label: string }[] = [
    { id: 'log', label: t('audit.log') },
    ...(isCeo ? [
      { id: 'logins' as const, label: t('audit.logins') },
      { id: 'sessions' as const, label: t('audit.sessions') },
      { id: 'empActivity' as const, label: t('emp.activity') },
    ] : []),
    { id: 'docs', label: t('audit.docAccess') },
  ];
  return (
    <div>
      <PageHeader title={t('nav.audit')} subtitle={t('audit.help')} actions={<Button variant="secondary" loading={busy} onClick={verify}><ShieldCheck className="h-4 w-4" />{t('audit.verifyChain')}</Button>} />
      {chain && <div className="mb-4"><Notice kind={chain.ok ? 'success' : 'warn'}>{chain.ok ? t('audit.chainOk', { n: chain.checked }) : t('audit.chainBroken', { n: chain.brokenAt ?? '?' })}</Notice></div>}
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'log' && <Log />}
      {tab === 'docs' && <DocAccess />}
      {tab === 'logins' && isCeo && <LoginLogsTab />}
      {tab === 'sessions' && isCeo && <SessionsTab />}
      {tab === 'empActivity' && isCeo && <EmployeeActivityTab />}
    </div>
  );
}

function Log() {
  const { t } = useI18n();
  const { f, set, effective } = useFilters({ search: '', action: '', entityType: '', entityId: '', from: '', to: '' });
  const list = useList<any>('/audit', effective, 50);
  const [sel, setSel] = useState<any>(null);
  return (
    <Card>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        <Input className="w-48" placeholder={t('audit.action')} value={f.action} onChange={(e) => set('action', e.target.value.toUpperCase())} />
        <Input className="w-40" placeholder={t('audit.entity')} value={f.entityType} onChange={(e) => set('entityType', e.target.value.toUpperCase())} />
        <Input className="w-28" placeholder="ID" value={f.entityId} onChange={(e) => set('entityId', e.target.value)} />
        <Input type="date" className="w-40" value={f.from} onChange={(e) => set('from', e.target.value)} />
        <Input type="date" className="w-40" value={f.to} onChange={(e) => set('to', e.target.value)} />
      </FilterBar>
      <DataTable dense rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={setSel} cols={[
        { key: 'id', header: '#', render: (r) => r.id },
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        { key: 'u', header: t('c.by'), render: (r) => r.actor?.employee?.full_name ?? r.actor?.username ?? 'system' },
        { key: 'a', header: t('audit.action'), className: 'font-mono text-xs', render: (r) => r.action },
        { key: 'e', header: t('audit.entity'), render: (r) => `${r.entity_type ?? ''} ${r.entity_id ?? ''}` },
        { key: 'ip', header: 'IP', className: 'font-mono text-xs', render: (r) => r.ip_address ?? '—' },
      ]} />
      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `${sel.action} #${sel.id}` : ''} wide>
        {sel && (
          <div className="space-y-2 text-sm">
            <div><b>{t('c.by')}:</b> {sel.actor?.username ?? 'system'} · {dateTime(sel.created_at)} · {sel.ip_address}</div>
            <div className="break-all text-xs text-slate-500">UA: {sel.user_agent}</div>
            <div className="break-all text-xs text-slate-500">Request: {sel.request_id}</div>
            <pre className="max-h-80 overflow-auto rounded bg-slate-50 p-3 text-xs">{JSON.stringify(sel.details, null, 2)}</pre>
            <div className="break-all font-mono text-[11px] text-slate-400">prev {sel.prev_hash}<br />hash {sel.hash}</div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function DocAccess() {
  const { t } = useI18n();
  const list = useList<any>('/audit/document-access', {}, 50);
  return (
    <Card>
      <DataTable dense rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        { key: 'u', header: t('c.by'), render: (r) => r.user?.username ?? r.user_id },
        { key: 'a', header: t('audit.action'), render: (r) => r.action },
        { key: 'doc', header: t('doc.file'), render: (r) => `#${r.document_id} · ${r.document ? t(`doc.${r.document.doc_type}`) : ''}` },
        { key: 'c', header: t('c.customer'), render: (r) => (r.document?.customer_id ? <a className="text-brand-700 hover:underline" href={`/customers/${r.document.customer_id}`}>#{r.document.customer_id}</a> : '—') },
        { key: 'ip', header: 'IP', className: 'font-mono text-xs', render: (r) => r.ip_address ?? '—' },
      ]} />
    </Card>
  );
}

function LoginLogsTab() {
  const { t } = useI18n();
  const { f, set, effective } = useFilters({ search: '', action: '', userType: '', from: '', to: '' });
  const list = useList<any>('/audit/logins', effective, 50);
  const [sel, setSel] = useState<any>(null);
  return (
    <Card>
      <div className="mb-4"><Notice>{t('audit.loginsHelp')}</Notice></div>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        <Input className="w-48" placeholder={t('audit.action')} value={f.action} onChange={(e) => set('action', e.target.value.toUpperCase())} />
        <Select className="w-44" value={f.userType} onChange={(e) => set('userType', e.target.value)}>
          <option value="">{t('audit.userType')}: {t('c.all')}</option>
          <option value="EMPLOYEE">{t('emp.employee')}</option>
          <option value="CUSTOMER">{t('role.CUSTOMER')}</option>
        </Select>
        <Input type="date" className="w-40" value={f.from} onChange={(e) => set('from', e.target.value)} />
        <Input type="date" className="w-40" value={f.to} onChange={(e) => set('to', e.target.value)} />
      </FilterBar>
      <DataTable dense rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={setSel} cols={[
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        {
          key: 'u',
          header: t('c.by'),
          render: (r) => {
            const label = r.actor?.employee?.full_name ?? r.actor?.customer?.full_name ?? r.details?.username ?? '—';
            const sub = r.actor?.username ?? '';
            return <div><div className="font-medium">{label}</div>{sub && <div className="font-mono text-xs text-slate-500">{sub}</div>}</div>;
          },
        },
        { key: 't', header: t('audit.userType'), render: (r) => r.actor?.user_roles?.map((x: any) => t(`role.${x.role.code}`)).join(', ') || r.details?.audience || '—' },
        { key: 'a', header: t('audit.action'), className: 'font-mono text-xs', render: (r) => r.action },
        { key: 'dt', header: t('c.details'), render: (r) => r.details?.reason ?? r.details?.audience ?? (r.entity_id ? `#${r.entity_id}` : '—') },
        { key: 'ip', header: 'IP', className: 'font-mono text-xs', render: (r) => r.ip_address ?? '—' },
      ]} />
      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `${sel.action} #${sel.id}` : ''} wide>
        {sel && (
          <div className="space-y-2 text-sm">
            <div><b>{t('c.by')}:</b> {sel.actor?.username ?? sel.details?.username ?? '—'} · {dateTime(sel.created_at)} · {sel.ip_address}</div>
            <div className="break-all text-xs text-slate-500">UA: {sel.user_agent}</div>
            <pre className="max-h-80 overflow-auto rounded bg-slate-50 p-3 text-xs">{JSON.stringify(sel.details, null, 2)}</pre>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function SessionsTab() {
  const { t } = useI18n();
  const { f, set, effective } = useFilters({ search: '', activeOnly: 'true', audience: '', userType: '' });
  const list = useList<any>('/audit/sessions', effective, 50);
  const revoke = useAction((id: number) => api.post(`/audit/sessions/${id}/revoke`), { success: t('audit.sessionRevoked') });
  return (
    <Card>
      <div className="mb-4"><Notice>{t('audit.sessionsHelp')}</Notice></div>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        <Select className="w-40" value={f.audience} onChange={(e) => set('audience', e.target.value)}>
          <option value="">{t('audit.audience')}: {t('c.all')}</option>
          <option value="admin">admin</option>
          <option value="customer">customer</option>
        </Select>
        <Select className="w-44" value={f.userType} onChange={(e) => set('userType', e.target.value)}>
          <option value="">{t('audit.userType')}: {t('c.all')}</option>
          <option value="EMPLOYEE">{t('emp.employee')}</option>
          <option value="CUSTOMER">{t('role.CUSTOMER')}</option>
        </Select>
        <label className="flex items-center gap-2 py-2 text-sm">
          <input type="checkbox" checked={f.activeOnly === 'true'} onChange={(e) => set('activeOnly', e.target.checked ? 'true' : '')} />
          {t('audit.activeOnly')}
        </label>
      </FilterBar>
      <DataTable dense rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
        {
          key: 'u',
          header: t('c.name'),
          render: (r) => <div><div className="font-medium">{r.user?.employee?.full_name ?? r.user?.customer?.full_name ?? r.user?.username}</div><div className="font-mono text-xs text-slate-500">{r.user?.username}</div></div>,
        },
        { key: 'r', header: t('emp.roles'), render: (r) => r.roles?.map((x: string) => t(`role.${x}`)).join(', ') || '—' },
        { key: 'p', header: t('audit.audience'), render: (r) => r.audience },
        { key: 'c', header: t('c.created'), render: (r) => dateTime(r.created_at) },
        { key: 'l', header: t('cust.lastLogin'), render: (r) => dateTime(r.last_seen_at) },
        { key: 'ip', header: t('audit.device'), render: (r) => <div><div className="font-mono text-xs">{r.ip_address ?? '—'}</div><div className="max-w-[200px] truncate text-[11px] text-slate-400" title={r.user_agent ?? ''}>{r.user_agent ?? ''}</div></div> },
        {
          key: 's',
          header: t('c.status'),
          render: (r) => r.revoked_at ? <span title={r.revoke_reason ?? ''}><StatusBadge status="DISABLED" /></span> : r.isCurrent ? <span className="text-xs font-medium text-emerald-700">{t('audit.currentSession')}</span> : <StatusBadge status="ACTIVE" />,
        },
        {
          key: 'x',
          header: '',
          render: (r) => !r.revoked_at && !r.isCurrent && (
            <Button size="sm" variant="danger" loading={revoke.isPending} onClick={() => revoke.mutate(r.id)}>{t('audit.revokeSession')}</Button>
          ),
        },
      ]} />
    </Card>
  );
}

function EmployeeActivityTab() {
  const { t } = useI18n();
  const { f, set, effective } = useFilters({ search: '', activity: '', from: '', to: '' });
  const list = useList<any>('/audit/employee-activity', effective, 50);
  return (
    <Card>
      <div className="mb-4"><Notice>{t('audit.empActivityHelp')}</Notice></div>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        <Input className="w-48" placeholder={t('audit.action')} value={f.activity} onChange={(e) => set('activity', e.target.value.toUpperCase())} />
        <Input type="date" className="w-40" value={f.from} onChange={(e) => set('from', e.target.value)} />
        <Input type="date" className="w-40" value={f.to} onChange={(e) => set('to', e.target.value)} />
      </FilterBar>
      <DataTable dense rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        { key: 'e', header: t('emp.employee'), render: (r) => <div><div className="font-medium">{r.employee?.full_name}</div><div className="text-xs text-slate-500">{r.employee?.employee_code} · {r.employee?.user?.username}</div></div> },
        { key: 'r', header: t('emp.roles'), render: (r) => r.employee?.user?.user_roles?.map((x: any) => t(`role.${x.role.code}`)).join(', ') || '—' },
        { key: 'a', header: t('audit.action'), className: 'font-mono text-xs', render: (r) => r.activity },
        { key: 'en', header: t('audit.entity'), render: (r) => `${r.entity_type ?? ''} ${r.entity_id ?? ''}` },
        { key: 'ip', header: 'IP', className: 'font-mono text-xs', render: (r) => r.ip_address ?? '—' },
      ]} />
    </Card>
  );
}
