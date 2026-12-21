import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, CornerUpLeft, Download, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { dateTime, inr } from '@/lib/format';
import { Button, Card, ErrorBox, KV, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs, useToast } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { ApprovalTimeline, BackLink, CommentModal } from '@/components/domain';

const ENTITY_TYPES = ['ACCOUNT_APPLICATION', 'LOAN_APPLICATION', 'TRANSACTION', 'TRANSACTION_REVERSAL', 'PAYMENT_REQUEST'];

export function ApprovalsPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [scope, setScope] = useState<'inbox' | 'mine' | 'all'>('inbox');
  const { f, set, effective } = useFilters({ search: '', status: '', entityType: '' });
  const list = useList<any>('/approvals', { ...effective, scope });
  return (
    <div>
      <PageHeader title={t('nav.approvals')} subtitle={t('apr.help')} />
      <Tabs value={scope} onChange={setScope} tabs={[{ id: 'inbox', label: t('apr.inbox') }, { id: 'mine', label: t('apr.mine') }, { id: 'all', label: t('c.all') }]} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          {scope !== 'inbox' && (
            <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">{t('c.status')}: {t('c.all')}</option>
              {['PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
            </Select>
          )}
          <Select className="w-52" value={f.entityType} onChange={(e) => set('entityType', e.target.value)}>
            <option value="">{t('c.type')}: {t('c.all')}</option>
            {ENTITY_TYPES.map((s) => <option key={s} value={s}>{t(`ent.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable
          rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage}
          onRowClick={(r) => nav(`/approvals/${r.id}`)}
          empty={scope === 'inbox' ? t('apr.inboxEmpty') : undefined}
          cols={[
            { key: 'no', header: t('c.no'), className: 'font-mono text-xs', render: (r) => r.request_no },
            { key: 'type', header: t('c.type'), render: (r) => t(`ent.${r.entity_type}`) },
            { key: 'sum', header: t('apr.summary'), render: (r) => r.summary },
            { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => (r.amount ? inr(r.amount) : '—') },
            { key: 'maker', header: t('apr.maker'), render: (r) => r.maker?.employee?.full_name ?? r.maker?.customer?.full_name ?? r.maker?.username },
            { key: 'step', header: t('apr.waitingFor'), render: (r) => (r.pending_role ? t(`role.${r.pending_role}`) : '—') },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
          ]}
        />
      </Card>
    </div>
  );
}

export function ApprovalDetailPage() {
  const { id } = useParams();
  const { t, ts, tn } = useI18n();
  const { can, me, hasRole } = useAuth();
  const toast = useToast();
  const [act, setAct] = useState<'approve' | 'reject' | 'return' | null>(null);
  const a = useGet<any>(`/approvals/${id}`);
  const m = useAction((c: string) => api.post(`/approvals/${id}/${act}`, { comments: c || undefined }), { success: (r: any) => `${t('apr.recorded')} · ${ts(r?.status)}`, onDone: () => setAct(null), silentError: true });
  const fulfil = useAction(() => api.post(`/approvals/${id}/fulfil`), { success: t('c.saved') });
  if (a.isLoading) return <Spinner />;
  if (a.error) return <ErrorBox error={a.error} />;
  const x = a.data;
  const isMaker = x.maker_user_id === me?.id;
  const alreadyActed = (x.actions ?? []).some((ac: any) => ac.action === 'APPROVE' && ac.action_by === me?.id);
  // UI hint only — the backend re-checks role, maker≠checker and step on every decision.
  const canDecide = x.status === 'PENDING' && can('approvals.act') && !isMaker && !alreadyActed && !!x.pending_role && hasRole(x.pending_role);
  const e = x.entity ?? {};
  const link: string | undefined = e.link;
  return (
    <div>
      <BackLink to="/approvals" />
      <PageHeader
        title={<span className="flex items-center gap-3">{x.request_no} <StatusBadge status={x.status} /></span>}
        subtitle={`${t(`ent.${x.entity_type}`)} · ${x.workflow?.name}`}
        actions={canDecide && <>
          <Button variant="success" onClick={() => setAct('approve')}><CheckCircle2 className="h-4 w-4" />{t('act.APPROVE')}</Button>
          <Button variant="secondary" onClick={() => setAct('return')}><CornerUpLeft className="h-4 w-4" />{t('act.RETURN')}</Button>
          <Button variant="danger" onClick={() => setAct('reject')}><XCircle className="h-4 w-4" />{t('act.REJECT')}</Button>
        </>}
      />
      {x.status === 'PENDING' && !canDecide && (
        <div className="mb-4"><Notice>{isMaker ? t('apr.youAreMaker') : alreadyActed ? t('apr.alreadyActed') : `${t('apr.waitingFor')}: ${t(`role.${x.pending_role}`)}`}</Notice></div>
      )}
      {x.fulfilment_status === 'FAILED' && (
        <div className="mb-4 flex items-center gap-3"><Notice kind="warn">{t('app.fulfilError')}: {x.fulfilment_error}</Notice>{can('approvals.act') && <Button variant="secondary" loading={fulfil.isPending} onClick={() => fulfil.mutate()}>{t('app.retryFulfil')}</Button>}</div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title={t('apr.subject')} actions={link && <Link className="text-sm text-brand-700 hover:underline" to={link}>{t('c.view')} →</Link>}>
            <KV items={[
              [t('apr.summary'), x.summary],
              [t('c.amount'), x.amount ? inr(x.amount) : '—'],
              [t('c.no'), e.applicationNo ?? e.txnNo ?? e.requestNo ?? '—'],
              [t('c.customer'), e.customer?.id ? <Link className="text-brand-700 hover:underline" to={`/customers/${e.customer.id}`}>{e.customer.full_name} ({e.customer.customer_no})</Link> : e.customer ? `${e.customer.full_name} (${e.customer.customer_no})` : '—'],
              ['KYC', e.customer?.kyc_status ? <StatusBadge status={e.customer.kyc_status} /> : '—'],
              [t('c.product'), e.product ? tn(e.product) : '—'],
              [t('c.tenure'), e.tenureMonths ? `${e.tenureMonths} ${t('c.months')}` : '—'],
              [t('apr.entityStatus'), e.status ? <StatusBadge status={e.status} /> : '—'],
              [t('apr.maker'), x.maker?.employee?.full_name ?? x.maker?.customer?.full_name ?? x.maker?.username],
              [t('c.created'), dateTime(x.created_at)],
              [t('c.remarks'), e.notes ?? e.reason ?? '—'],
            ]} />
            <ExtraEntity entity={e} />
          </Card>
          {x.entity_type === 'ACCOUNT_APPLICATION' && e.customer && (e.customer.documents?.length > 0 || e.customer.kyc_records?.length > 0 || e.customer.addresses?.length > 0) && (
            <Card title={t('cust.documents')}>
              {e.customer.addresses?.[0] && (
                <div className="mb-3 text-sm text-slate-700">
                  <b>{t('cust.address')}:</b> {[e.customer.addresses[0].line1, e.customer.addresses[0].line2, e.customer.addresses[0].city, e.customer.addresses[0].state, e.customer.addresses[0].pincode].filter(Boolean).join(', ')}
                </div>
              )}
              {e.customer.kyc_records?.length > 0 && (
                <div className="mb-3">
                  <div className="mb-1 text-xs font-medium uppercase text-slate-500">{t('kyc.records')}</div>
                  <ul className="divide-y divide-slate-100 text-sm">
                    {e.customer.kyc_records.map((k: any) => (
                      <li key={k.id} className="flex items-center justify-between py-1.5">
                        <span>{t(`id.${k.id_type}`)} · <span className="font-mono">•••• {k.id_number_last4}</span></span>
                        <StatusBadge status={k.status} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {e.customer.documents?.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-medium uppercase text-slate-500">{t('cust.documents')}</div>
                  <ul className="divide-y divide-slate-100 text-sm">
                    {e.customer.documents.map((doc: any) => (
                      <li key={doc.id} className="flex items-center justify-between gap-2 py-1.5">
                        <div className="min-w-0">
                          <span className="font-medium">{t(`doc.${doc.doc_type}`)}</span>
                          <span className="ml-2 text-xs text-slate-500">{doc.original_name}</span>
                        </div>
                        {can('documents.read') && (
                          <Button size="sm" variant="secondary" onClick={() => api.download(`/documents/${doc.id}/download`, doc.original_name).catch(toast.err)}>
                            <Download className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          )}
          <Card title={t('apr.trail')}><ApprovalTimeline approval={x} /></Card>
        </div>
        <Card title={t('apr.rules')}>
          <ul className="list-disc space-y-1.5 pl-4 text-sm text-slate-600">
            <li>{t('apr.rule1')}</li>
            <li>{t('apr.rule2')}</li>
            <li>{t('apr.rule3')}</li>
            <li>{t('apr.rule4')}</li>
          </ul>
        </Card>
      </div>
      <CommentModal
        open={!!act}
        title={act ? t(`act.${act.toUpperCase()}`) : ''}
        variant={act === 'approve' ? 'success' : act === 'reject' ? 'danger' : 'primary'}
        required={act !== 'approve'}
        onClose={() => setAct(null)}
        busy={m.isPending}
        error={m.error}
        onSubmit={(c) => m.mutate(c)}
      >
        <div className="rounded-md bg-slate-50 p-3 text-sm"><b>{x.request_no}</b> · {x.summary}{x.amount ? ` · ${inr(x.amount)}` : ''}</div>
      </CommentModal>
    </div>
  );
}

/** Additional fields some entity types return (withdrawal / reversal details). */
function ExtraEntity({ entity }: { entity: Record<string, any> }) {
  const { t } = useI18n();
  const known = new Set(['type', 'applicationNo', 'txnNo', 'requestNo', 'customer', 'product', 'tenureMonths', 'status', 'notes', 'reason', 'link', 'amount']);
  const rest = Object.entries(entity).filter(([k, v]) => !known.has(k) && v !== null && v !== undefined && typeof v !== 'object');
  if (!rest.length) return null;
  return (
    <div className="mt-4 border-t pt-3">
      <KV items={rest.map(([k, v]) => [t(`f.${k}`), String(v)])} />
    </div>
  );
}
