import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useFilters, useList } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import { Button, Card, Input, Modal, Notice, PageHeader, Tabs, useToast } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';

export function AuditPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState<'log' | 'docs'>('log');
  const [chain, setChain] = useState<{ ok: boolean; checked: number; brokenAt?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try { setChain(await api.get('/audit/verify-chain')); } catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader title={t('nav.audit')} subtitle={t('audit.help')} actions={<Button variant="secondary" loading={busy} onClick={verify}><ShieldCheck className="h-4 w-4" />{t('audit.verifyChain')}</Button>} />
      {chain && <div className="mb-4"><Notice kind={chain.ok ? 'success' : 'warn'}>{chain.ok ? t('audit.chainOk', { n: chain.checked }) : t('audit.chainBroken', { n: chain.brokenAt ?? '?' })}</Notice></div>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'log', label: t('audit.log') }, { id: 'docs', label: t('audit.docAccess') }]} />
      {tab === 'log' ? <Log /> : <DocAccess />}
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
