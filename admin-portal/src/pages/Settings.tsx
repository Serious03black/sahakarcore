import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet } from '@/lib/hooks';
import { date, dateTime, inr, MONEY_RE, pct, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, StatusBadge, Tabs } from '@/components/ui';
import { DataTable } from '@/components/DataTable';

type Tab = 'general' | 'limits' | 'schemes' | 'workflows' | 'branches';

export function SettingsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('general');
  return (
    <div>
      <PageHeader title={t('nav.settings')} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'general', label: t('set.general') }, { id: 'limits', label: t('set.limits') }, { id: 'schemes', label: t('set.schemes') },
        { id: 'workflows', label: t('set.workflows') }, { id: 'branches', label: t('set.branches') },
      ]} />
      {tab === 'general' && <General />}
      {tab === 'limits' && <Limits />}
      {tab === 'schemes' && <Schemes />}
      {tab === 'workflows' && <Workflows />}
      {tab === 'branches' && <Branches />}
    </div>
  );
}

function General() {
  const { t } = useI18n();
  const { can } = useAuth();
  const q = useGet<any[]>('/settings');
  const [edit, setEdit] = useState<{ key: string; value: string; type: string } | null>(null);
  const m = useAction(() => api.put(`/settings/${encodeURIComponent(edit!.key)}`, { value: edit!.value }), { success: t('c.saved'), silentError: true, onDone: () => setEdit(null) });
  return (
    <Card>
      <DataTable rows={q.data ?? []} loading={q.isLoading} error={q.error} rowKey={(r) => r.setting_key} cols={[
        { key: 'k', header: t('set.key'), className: 'font-mono text-xs', render: (r) => r.setting_key },
        { key: 'v', header: t('set.value'), render: (r) => <span className="font-medium">{r.value}</span> },
        { key: 'd', header: t('c.details'), render: (r) => <span className="text-xs text-slate-500">{r.description}</span> },
        { key: 'p', header: t('set.public'), render: (r) => (r.is_public ? t('c.yes') : '—') },
        { key: 'u', header: t('set.updated'), render: (r) => dateTime(r.updated_at) },
        { key: 'x', header: '', render: (r) => can('settings.manage') && <Button size="sm" variant="secondary" onClick={() => { m.reset(); setEdit({ key: r.setting_key, value: r.value, type: r.value_type }); }}>{t('c.edit')}</Button> },
      ]} />
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.key ?? ''}>
        {edit && (
          <div className="space-y-3">
            {edit.type === 'BOOLEAN' ? (
              <Field label={t('set.value')}><Select value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })}><option value="true">true</option><option value="false">false</option></Select></Field>
            ) : (
              <Field label={t('set.value')} hint={edit.type}><Input value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} /></Field>
            )}
            <Notice kind="warn">{t('set.auditNote')}</Notice>
            {m.error ? <ErrorBox error={m.error} /> : null}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEdit(null)}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function Limits() {
  const { t } = useI18n();
  const { can } = useAuth();
  const q = useGet<any[]>('/settings/transaction-limits');
  const wf = useGet<any[]>('/approvals/config/workflows');
  const [edit, setEdit] = useState<any>(null);
  const nul = (s: string) => (s.trim() === '' ? null : s.trim());
  const m = useAction(() => api.put(`/settings/transaction-limits/${edit.id}`, {
    approvalThreshold: nul(edit.approval_threshold ?? ''), maxPerTxn: nul(edit.max_per_txn ?? ''), dailyLimit: nul(edit.daily_limit ?? ''), approvalWorkflowCode: nul(edit.approval_workflow_code ?? ''), isActive: edit.is_active,
  }), { success: t('c.saved'), silentError: true, onDone: () => setEdit(null) });
  const bad = (s: string | null) => !!s && s.trim() !== '' && !MONEY_RE.test(s.trim());
  return (
    <Card>
      <Notice>{t('set.limitsHelp')}</Notice>
      <div className="mt-3">
        <DataTable rows={q.data ?? []} loading={q.isLoading} error={q.error} cols={[
          { key: 't', header: t('c.type'), render: (r) => t(`txn.${r.txn_type}`) },
          { key: 'c', header: t('c.channel'), render: (r) => r.channel },
          { key: 'a', header: t('set.threshold'), align: 'right', render: (r) => (r.approval_threshold ? inr(r.approval_threshold) : '—') },
          { key: 'm', header: t('set.maxPerTxn'), align: 'right', render: (r) => (r.max_per_txn ? inr(r.max_per_txn) : '—') },
          { key: 'd', header: t('set.dailyLimit'), align: 'right', render: (r) => (r.daily_limit ? inr(r.daily_limit) : '—') },
          { key: 'w', header: t('set.workflow'), className: 'font-mono text-xs', render: (r) => r.approval_workflow_code ?? '—' },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> },
          { key: 'x', header: '', render: (r) => can('settings.manage') && <Button size="sm" variant="secondary" onClick={() => { m.reset(); setEdit({ ...r }); }}>{t('c.edit')}</Button> },
        ]} />
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? `${t(`txn.${edit.txn_type}`)} · ${edit.channel}` : ''}>
        {edit && (
          <div className="space-y-3">
            {(['approval_threshold', 'max_per_txn', 'daily_limit'] as const).map((k) => (
              <Field key={k} label={t(`set.${k}`)} error={bad(edit[k]) ? t('c.invalidAmount') : undefined} hint={t('set.blankNone')}>
                <Input inputMode="decimal" value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value.replace(/[^\d.]/g, '') })} />
              </Field>
            ))}
            <Field label={t('set.workflow')}>
              <Select value={edit.approval_workflow_code ?? ''} onChange={(e) => setEdit({ ...edit, approval_workflow_code: e.target.value })}>
                <option value="">—</option>
                {[...new Set((wf.data ?? []).filter((w) => w.is_active).map((w) => w.code))].map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />{t('set.active')}</label>
            {m.error ? <ErrorBox error={m.error} /> : null}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEdit(null)}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={bad(edit.approval_threshold) || bad(edit.max_per_txn) || bad(edit.daily_limit)} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

/* ------------------------------------------------------------------ schemes (versioned) */

type FieldKind = 'str' | 'amt' | 'rate' | 'int' | 'date' | { enum: string[] };
const COMMON: [string, FieldKind][] = [['code', 'str'], ['name_en', 'str'], ['name_mr', 'str']];
const COMP = { enum: ['SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] };
const SCHEME_FIELDS: Record<string, [string, FieldKind][]> = {
  fd: [...COMMON, ['min_amount', 'amt'], ['max_amount', 'amt'], ['min_tenure_months', 'int'], ['max_tenure_months', 'int'], ['interest_rate', 'rate'], ['senior_citizen_bonus', 'rate'], ['compounding', COMP], ['premature_penalty_rate', 'rate'], ['min_lock_in_months', 'int'], ['effective_from', 'date']],
  rd: [...COMMON, ['min_installment', 'amt'], ['installment_multiple', 'amt'], ['min_tenure_months', 'int'], ['max_tenure_months', 'int'], ['interest_rate', 'rate'], ['compounding', COMP], ['penalty_per_hundred', 'amt'], ['grace_days', 'int'], ['max_missed_installments', 'int'], ['premature_penalty_rate', 'rate'], ['effective_from', 'date']],
  dd: [...COMMON, ['min_daily_amount', 'amt'], ['tenure_months', 'int'], ['interest_rate', 'rate'], ['agent_commission_rate', 'rate'], ['premature_penalty_rate', 'rate'], ['min_lock_in_months', 'int'], ['effective_from', 'date']],
  loan: [...COMMON, ['loan_type', 'str'], ['interest_rate', 'rate'], ['interest_method', { enum: ['REDUCING_BALANCE', 'FLAT'] }], ['min_amount', 'amt'], ['max_amount', 'amt'], ['min_tenure_months', 'int'], ['max_tenure_months', 'int'], ['processing_fee_rate', 'rate'], ['penal_rate', 'rate'], ['foreclosure_charge_rate', 'rate'], ['guarantors_required', 'int'], ['effective_from', 'date']],
  chit: [...COMMON, ['chit_value', 'amt'], ['member_count', 'int'], ['duration_months', 'int'], ['installment_amount', 'amt'], ['foreman_commission_rate', 'rate'], ['max_discount_rate', 'rate'], ['late_fee_per_installment', 'amt']],
};
const LIST_COLS: Record<string, string[]> = {
  fd: ['min_amount', 'interest_rate', 'min_tenure_months', 'max_tenure_months', 'compounding'],
  rd: ['min_installment', 'interest_rate', 'min_tenure_months', 'max_tenure_months', 'penalty_per_hundred'],
  dd: ['min_daily_amount', 'interest_rate', 'tenure_months', 'agent_commission_rate'],
  loan: ['interest_rate', 'interest_method', 'min_amount', 'max_amount', 'guarantors_required'],
  chit: ['chit_value', 'member_count', 'installment_amount', 'foreman_commission_rate'],
};

function Schemes() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const [kind, setKind] = useState('fd');
  const q = useGet<any[]>(`/settings/schemes/${kind}`);
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const deact = useAction((id: number) => api.post(`/settings/schemes/${kind}/${id}/deactivate`), { success: t('c.saved') });
  const fields = SCHEME_FIELDS[kind];
  const fmt = (k: string, v: any) => {
    const f = fields.find(([n]) => n === k)?.[1];
    if (v === null || v === undefined) return '—';
    return f === 'amt' ? inr(v) : f === 'rate' ? pct(v) : String(v);
  };
  const open = (src?: any) => setForm(Object.fromEntries(fields.map(([k, f]) => [k, src?.[k] != null ? (f === 'date' ? todayIso() : String(src[k])) : f === 'date' ? todayIso() : ''])));
  return (
    <Card actions={can('schemes.manage') && <Button size="sm" onClick={() => open()}>{t('set.newScheme')}</Button>} title={
      <div className="flex gap-1">{Object.keys(SCHEME_FIELDS).map((k) => <Button key={k} size="sm" variant={k === kind ? 'primary' : 'ghost'} onClick={() => setKind(k)}>{t(`set.kind.${k}`)}</Button>)}</div>
    }>
      <Notice>{t('set.versionNote')}</Notice>
      <div className="mt-3">
        <DataTable dense rows={q.data ?? []} loading={q.isLoading} error={q.error} cols={[
          { key: 'c', header: t('c.scheme'), render: (r) => <div><div className="font-medium">{tn(r)}</div><div className="font-mono text-xs text-slate-500">{r.code} · v{r.version}</div></div> },
          ...LIST_COLS[kind].map((k) => ({ key: k, header: t(`sf.${k}`), align: 'right' as const, render: (r: any) => fmt(k, r[k]) })),
          { key: 'eff', header: t('set.effective'), render: (r) => (r.effective_from ? `${date(r.effective_from)} → ${r.effective_to ? date(r.effective_to) : '∞'}` : '—') },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> },
          { key: 'x', header: '', render: (r) => can('schemes.manage') && (
            <div className="flex gap-1">
              <Button size="sm" variant="secondary" onClick={() => open(r)}>{t('set.newVersion')}</Button>
              {r.is_active && <Button size="sm" variant="ghost" onClick={() => deact.mutate(r.id)}>{t('set.deactivate')}</Button>}
            </div>
          ) },
        ]} />
      </div>
      {form && <SchemeForm kind={kind} initial={form} onClose={() => setForm(null)} />}
    </Card>
  );
}

function SchemeForm({ kind, initial, onClose }: { kind: string; initial: Record<string, string>; onClose: () => void }) {
  const { t } = useI18n();
  const [v, setV] = useState(initial);
  const fields = SCHEME_FIELDS[kind];
  const m = useAction(() => {
    const body: Record<string, unknown> = {};
    for (const [k, f] of fields) {
      const val = v[k]?.trim() ?? '';
      if (val === '') continue;
      body[k] = f === 'int' ? Number(val) : val;
    }
    return api.post(`/settings/schemes/${kind}`, body);
  }, { success: t('set.published'), silentError: true, onDone: onClose });
  return (
    <Modal open onClose={onClose} title={`${t('set.newScheme')} · ${t(`set.kind.${kind}`)}`} wide>
      <div className="grid gap-3 sm:grid-cols-3">
        {fields.map(([k, f]) => (
          <Field key={k} label={t(`sf.${k}`)}>
            {typeof f === 'object' ? (
              <Select value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })}><option value="">—</option>{f.enum.map((o) => <option key={o} value={o}>{o}</option>)}</Select>
            ) : (
              <Input type={f === 'date' ? 'date' : f === 'int' ? 'number' : 'text'} inputMode={f === 'amt' || f === 'rate' ? 'decimal' : undefined} value={v[k]} onChange={(e) => setV({ ...v, [k]: k === 'code' ? e.target.value.toUpperCase() : e.target.value })} />
            )}
          </Field>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">{t('set.schemeFormNote')}</p>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('set.publish')}</Button></div>
    </Modal>
  );
}

function Workflows() {
  const { t } = useI18n();
  const q = useGet<any[]>('/approvals/config/workflows');
  return (
    <Card>
      <Notice>{t('set.workflowsHelp')}</Notice>
      <div className="mt-3 space-y-3">
        {q.error ? <ErrorBox error={q.error} /> : (q.data ?? []).map((w) => (
          <div key={w.id} className="rounded-md border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><span className="font-mono text-xs">{w.code} v{w.version}</span> · <b>{w.name}</b> <span className="text-xs text-slate-500">({t(`ent.${w.entity_type}`)})</span></div>
              <div className="flex items-center gap-2 text-xs text-slate-500">{w.min_amount || w.max_amount ? `${w.min_amount ? inr(w.min_amount) : '0'} – ${w.max_amount ? inr(w.max_amount) : '∞'}` : ''}<StatusBadge status={w.is_active ? 'ACTIVE' : 'INACTIVE'} /></div>
            </div>
            <ol className="mt-2 flex flex-wrap gap-2 text-xs">
              {w.steps.map((s: any) => <li key={s.id} className="rounded-full bg-slate-100 px-2.5 py-1">{s.step_order}. {s.name} — {t(`role.${s.role_code}`)} · SLA {s.sla_hours}h</li>)}
            </ol>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Branches() {
  const { t } = useI18n();
  const q = useGet<any[]>('/settings/branches');
  const pub = useGet<Record<string, string>>('/settings/public');
  return (
    <div className="space-y-5">
      <Card title={t('set.institution')}>
        {pub.data && <dl className="grid gap-2 text-sm sm:grid-cols-2">{Object.entries(pub.data).map(([k, v]) => <div key={k}><dt className="font-mono text-xs text-slate-500">{k}</dt><dd>{v}</dd></div>)}</dl>}
      </Card>
      <Card title={t('set.branches')}>
        <DataTable rows={q.data ?? []} loading={q.isLoading} error={q.error} cols={[
          { key: 'c', header: t('ledger.code'), className: 'font-mono', render: (r) => r.code },
          { key: 'n', header: t('c.name'), render: (r) => r.name },
          { key: 'a', header: t('cust.address'), render: (r) => r.address },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> },
        ]} />
      </Card>
    </div>
  );
}
