import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, PageHeader, Select, Spinner, StatusBadge, Textarea } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, CommentModal, CustomerPicker, type CustomerLite } from '@/components/domain';

const LEAD_STATUSES = ['NEW', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'];
const SOURCES = ['WALK_IN', 'REFERRAL', 'PHONE', 'CAMPAIGN', 'WEBSITE', 'OTHER'];
const INTERESTS = ['SAVINGS', 'FD', 'RD', 'DAILY_DEPOSIT', 'CHIT_FUND', 'LOAN'];

export function LeadsPage() {
  const { t, tp } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const [create, setCreate] = useState(false);
  const { f, set, effective } = useFilters({ search: '', status: '' });
  const list = useList<any>('/crm/leads', effective);
  return (
    <div>
      <PageHeader title={t('nav.leads')} actions={can('leads.manage') && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />{t('crm.newLead')}</Button>} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {LEAD_STATUSES.map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/leads/${r.id}`)} cols={[
          { key: 'n', header: t('c.name'), render: (r) => <span className="font-medium">{r.full_name}</span> },
          { key: 'm', header: t('c.mobile'), render: (r) => r.mobile },
          { key: 'p', header: t('crm.interest'), render: (r) => (r.product_interest ? tp(r.product_interest) : '—') },
          { key: 'src', header: t('crm.source'), render: (r) => (r.source ? t(`src.${r.source}`) : '—') },
          { key: 'a', header: t('crm.assignee'), render: (r) => r.assignee?.full_name ?? '—' },
          { key: 'f', header: t('crm.nextFollowup'), render: (r) => (r.followups?.[0] ? dateTime(r.followups[0].scheduled_at) : '—') },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'd', header: t('c.created'), render: (r) => date(r.created_at) },
        ]} />
      </Card>
      <LeadForm open={create} onClose={() => setCreate(false)} />
    </div>
  );
}

/** Who a lead can be assigned to: managers pick any sales executive, a team leader their own team. */
function useAgents() {
  const { can } = useAuth();
  const all = useGet<any[]>(can('employees.read') ? '/employees' : null, { role: 'SALES_EXECUTIVE', status: 'ACTIVE', pageSize: 100 });
  const team = useGet<any>(!can('employees.read') && can('sales_team.manage') ? '/sales/team' : null);
  return { data: (all.data ?? team.data?.members.filter((m: any) => m.status === 'ACTIVE')) as any[] | undefined };
}

function LeadForm({ open, onClose, lead }: { open: boolean; onClose: () => void; lead?: any }) {
  const { t, tp } = useI18n();
  const nav = useNavigate();
  const agents = useAgents();
  const [v, setV] = useState({ fullName: lead?.full_name ?? '', mobile: lead?.mobile ?? '', email: lead?.email ?? '', source: lead?.source ?? 'WALK_IN', productInterest: lead?.product_interest ?? '', notes: lead?.notes ?? '', assignedTo: lead?.assigned_to ? String(lead.assigned_to) : '' });
  const body = () => ({ ...v, email: v.email || undefined, productInterest: v.productInterest || undefined, notes: v.notes || undefined, assignedTo: v.assignedTo ? Number(v.assignedTo) : undefined });
  const m = useAction(() => (lead ? api.patch(`/crm/leads/${lead.id}`, body()) : api.post('/crm/leads', body())), { success: t('c.saved'), silentError: true, onDone: (r: any) => { onClose(); if (!lead) nav(`/leads/${r.id}`); } });
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title={lead ? t('c.edit') : t('crm.newLead')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('c.name')} required><Input value={v.fullName} onChange={s('fullName')} /></Field>
        <Field label={t('c.mobile')} required><Input value={v.mobile} onChange={s('mobile')} maxLength={10} inputMode="numeric" /></Field>
        <Field label={t('c.email')}><Input value={v.email} onChange={s('email')} /></Field>
        <Field label={t('crm.source')}><Select value={v.source} onChange={s('source')}>{SOURCES.map((x) => <option key={x} value={x}>{t(`src.${x}`)}</option>)}</Select></Field>
        <Field label={t('crm.interest')}><Select value={v.productInterest} onChange={s('productInterest')}><option value="">—</option>{INTERESTS.map((x) => <option key={x} value={x}>{tp(x)}</option>)}</Select></Field>
        {agents.data && <Field label={t('crm.assignee')}><Select value={v.assignedTo} onChange={s('assignedTo')}><option value="">{t('crm.me')}</option>{agents.data.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}</Select></Field>}
        <Field label={t('c.remarks')} className="sm:col-span-2"><Textarea value={v.notes} onChange={s('notes')} /></Field>
      </div>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={v.fullName.trim().length < 2 || !/^\d{10}$/.test(v.mobile)} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
    </Modal>
  );
}

export function LeadDetailPage() {
  const { id } = useParams();
  const { t, tp } = useI18n();
  const { can } = useAuth();
  const q = useGet<any>(`/crm/leads/${id}`);
  const [edit, setEdit] = useState(false);
  const [fu, setFu] = useState(false);
  const [complete, setComplete] = useState<number | null>(null);
  const [convert, setConvert] = useState(false);
  const [cust, setCust] = useState<CustomerLite | null>(null);
  const status = useAction((s: string) => api.patch(`/crm/leads/${id}`, { status: s }), { success: t('c.saved') });
  const conv = useAction(() => api.patch(`/crm/leads/${id}`, { status: 'CONVERTED', convertedCustomerId: cust!.id }), { success: t('crm.converted'), onDone: () => setConvert(false) });
  const done = useAction((outcome: string) => api.post(`/crm/followups/${complete}/complete`, { outcome }), { success: t('c.saved'), silentError: true, onDone: () => setComplete(null) });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const manage = can('leads.manage');
  return (
    <div>
      <BackLink to="/leads" />
      <PageHeader
        title={<span className="flex items-center gap-3">{x.full_name} <StatusBadge status={x.status} /></span>}
        subtitle={`${x.mobile}${x.email ? ` · ${x.email}` : ''}`}
        actions={manage && x.status !== 'CONVERTED' && <>
          <Button variant="secondary" onClick={() => setEdit(true)}>{t('c.edit')}</Button>
          <Button variant="secondary" onClick={() => setFu(true)}>{t('crm.scheduleFollowup')}</Button>
          <Select className="w-40" value="" onChange={(e) => e.target.value && status.mutate(e.target.value)}>
            <option value="">{t('crm.setStatus')}</option>
            {['CONTACTED', 'FOLLOW_UP', 'LOST'].filter((s) => s !== x.status).map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          <Button variant="success" onClick={() => setConvert(true)}>{t('crm.convert')}</Button>
        </>}
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={t('c.details')}>
          <KV cols={2} items={[
            [t('crm.source'), x.source ? t(`src.${x.source}`) : '—'], [t('crm.interest'), x.product_interest ? tp(x.product_interest) : '—'],
            [t('crm.assignee'), x.assignee?.full_name], [t('c.created'), dateTime(x.created_at)],
            [t('crm.convertedTo'), x.converted_customer ? <Link className="text-brand-700 hover:underline" to={`/customers/${x.converted_customer.id}`}>{x.converted_customer.full_name} ({x.converted_customer.customer_no})</Link> : '—'],
          ]} />
          {x.notes && <p className="mt-3 whitespace-pre-wrap rounded bg-slate-50 p-2 text-sm">{x.notes}</p>}
        </Card>
        <Card title={t('crm.followups')} className="lg:col-span-2">
          <DataTable dense rows={x.followups} cols={[
            { key: 's', header: t('crm.scheduledAt'), render: (r) => dateTime(r.scheduled_at) },
            { key: 'n', header: t('c.remarks'), render: (r) => r.notes ?? '—' },
            { key: 'o', header: t('crm.outcome'), render: (r) => r.outcome ?? '—' },
            { key: 'c', header: t('c.status'), render: (r) => (r.completed_at ? <StatusBadge status="DONE" /> : new Date(r.scheduled_at) < new Date() ? <StatusBadge status="OVERDUE" /> : <StatusBadge status="SCHEDULED" />) },
            { key: 'x', header: '', render: (r) => !r.completed_at && manage && <Button size="sm" onClick={() => setComplete(r.id)}>{t('crm.complete')}</Button> },
          ]} />
        </Card>
      </div>
      {edit && <LeadForm open onClose={() => setEdit(false)} lead={x} />}
      <Followup open={fu} onClose={() => setFu(false)} leadId={x.id} />
      <CommentModal open={complete !== null} title={t('crm.complete')} required minLength={2} label={t('crm.outcome')} onClose={() => setComplete(null)} busy={done.isPending} error={done.error} onSubmit={(c) => done.mutate(c)} />
      <Modal open={convert} onClose={() => setConvert(false)} title={t('crm.convert')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t('crm.convertHelp')}</p>
          <Field label={t('c.customer')}><CustomerPicker value={cust} onChange={setCust} /></Field>
          {can('customers.create') && <Link className="text-sm text-brand-700 hover:underline" to="/customers/new">+ {t('cust.new')}</Link>}
          {conv.error ? <ErrorBox error={conv.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setConvert(false)}>{t('c.cancel')}</Button><Button variant="success" loading={conv.isPending} disabled={!cust} onClick={() => conv.mutate()}>{t('crm.convert')}</Button></div>
        </div>
      </Modal>
    </div>
  );
}

function Followup({ open, onClose, leadId }: { open: boolean; onClose: () => void; leadId: number }) {
  const { t } = useI18n();
  const [at, setAt] = useState('');
  const [notes, setNotes] = useState('');
  // datetime-local is wall-clock IST; send it with an explicit +05:30 offset
  const m = useAction(() => api.post(`/crm/leads/${leadId}/followups`, { scheduledAt: `${at}:00+05:30`, notes: notes || undefined }), { success: t('c.saved'), silentError: true, onDone: () => { setAt(''); setNotes(''); onClose(); } });
  return (
    <Modal open={open} onClose={onClose} title={t('crm.scheduleFollowup')}>
      <div className="space-y-3">
        <Field label={t('crm.scheduledAt')} required hint="IST"><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
        <Field label={t('c.remarks')}><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!at} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

export function ServiceRequestsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { f, set, effective } = useFilters({ search: '', status: '' });
  const list = useList<any>('/crm/service-requests', effective);
  const [sel, setSel] = useState<any>(null);
  return (
    <div>
      <PageHeader title={t('nav.serviceRequests')} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-44" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={setSel} cols={[
          { key: 'no', header: t('c.no'), className: 'font-mono text-xs', render: (r) => r.request_no },
          { key: 'c', header: t('c.customer'), render: (r) => `${r.customer.full_name} (${r.customer.customer_no})` },
          { key: 'cat', header: t('sr.category'), render: (r) => t(`sr.${r.category}`) },
          { key: 's', header: t('sr.subject'), render: (r) => r.subject },
          { key: 'st', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'd', header: t('c.created'), render: (r) => dateTime(r.created_at) },
        ]} />
      </Card>
      {sel && <SrModal sr={sel} onClose={() => setSel(null)} editable={can('service_requests.manage')} />}
    </div>
  );
}

function SrModal({ sr, onClose, editable }: { sr: any; onClose: () => void; editable: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useState(sr.status === 'OPEN' ? 'IN_PROGRESS' : sr.status);
  const [resolution, setResolution] = useState(sr.resolution ?? '');
  const m = useAction(() => api.patch(`/crm/service-requests/${sr.id}`, { status, resolution: resolution || undefined }), { success: t('c.saved'), silentError: true, onDone: onClose });
  return (
    <Modal open onClose={onClose} title={`${sr.request_no} · ${sr.subject}`}>
      <div className="space-y-3">
        <KV cols={2} items={[[t('c.customer'), `${sr.customer.full_name} · ${sr.customer.mobile}`], [t('sr.category'), t(`sr.${sr.category}`)], [t('c.status'), <StatusBadge status={sr.status} />], [t('c.created'), dateTime(sr.created_at)]]} />
        <p className="whitespace-pre-wrap rounded bg-slate-50 p-3 text-sm">{sr.description}</p>
        {editable && sr.status !== 'CLOSED' ? (
          <>
            <Field label={t('c.status')}><Select value={status} onChange={(e) => setStatus(e.target.value)}>{['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}</Select></Field>
            <Field label={t('sr.resolution')} hint={t('sr.visibleToCustomer')}><Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} maxLength={1000} /></Field>
            {m.error ? <ErrorBox error={m.error} /> : null}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
          </>
        ) : sr.resolution && <p className="text-sm"><b>{t('sr.resolution')}:</b> {sr.resolution}</p>}
      </div>
    </Modal>
  );
}
