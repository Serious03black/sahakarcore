import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Copy, Eye, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr, isMoney, pct } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Notice, PageHeader, Select, Spinner, StatusBadge } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { ApprovalTimeline, BackLink, CommentModal, CustomerAccountSelect, CustomerPicker, MoneyField, StatusHistory, type CustomerLite } from '@/components/domain';

const APP_STATUSES = ['DRAFT', 'SUBMITTED', 'MANAGER_PENDING', 'CEO_PENDING', 'RETURNED_FOR_CORRECTION', 'REJECTED', 'ACCOUNT_CREATED', 'CANCELLED'];
const PRODUCT_CODES = ['SAVINGS', 'CURRENT', 'RD', 'FD', 'DAILY_DEPOSIT', 'CHIT_FUND'] as const;

export function ApplicationsPage() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', status: '', accountTypeCode: '', mine: '' });
  const list = useList<any>('/applications', effective);
  return (
    <div>
      <PageHeader title={t('nav.applications')} actions={can('applications.create') && <Button onClick={() => nav('/applications/new')}><Plus className="h-4 w-4" />{t('app.new')}</Button>} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-52" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {APP_STATUSES.map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          <Select className="w-44" value={f.accountTypeCode} onChange={(e) => set('accountTypeCode', e.target.value)}>
            <option value="">{t('c.product')}: {t('c.all')}</option>
            {PRODUCT_CODES.map((s) => <option key={s} value={s}>{t(`p.${s}`)}</option>)}
          </Select>
          <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={f.mine === 'true'} onChange={(e) => set('mine', e.target.checked ? 'true' : '')} />{t('c.mineOnly')}</label>
        </FilterBar>
        <DataTable
          rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage}
          onRowClick={(r) => nav(`/applications/${r.id}`)}
          cols={[
            { key: 'no', header: t('c.no'), className: 'font-mono text-xs', render: (r) => r.application_no },
            { key: 'cust', header: t('c.customer'), render: (r) => <div><div className="font-medium">{r.customer.full_name}</div><div className="text-xs text-slate-500">{r.customer.customer_no}</div></div> },
            { key: 'p', header: t('c.product'), render: (r) => tn(r.account_type) },
            { key: 'amt', header: t('c.amount'), align: 'right', render: (r) => (r.requested_amount ? inr(r.requested_amount) : '—') },
            { key: 'ch', header: t('c.channel'), render: (r) => r.channel },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'acc', header: t('c.account'), render: (r) => r.account?.account_no ?? '—' },
            { key: 'by', header: t('c.by'), render: (r) => r.creator?.employee?.full_name ?? r.creator?.username ?? '—' },
            { key: 'd', header: t('c.date'), render: (r) => date(r.created_at) },
          ]}
        />
      </Card>
    </div>
  );
}

interface AppForm {
  accountTypeCode: (typeof PRODUCT_CODES)[number];
  schemeId: string; amount: string; tenureMonths: string; fundingSource: string; fundingAccountId: string;
  payoutAccountId: string; autoRenew: boolean; agentEmployeeId: string; sourcedByEmployeeId: string; groupId: string;
}
const blank: AppForm = { accountTypeCode: 'SAVINGS', schemeId: '', amount: '', tenureMonths: '', fundingSource: 'NONE', fundingAccountId: '', payoutAccountId: '', autoRenew: false, agentEmployeeId: '', sourcedByEmployeeId: '', groupId: '' };
const schemeKey: Record<string, string> = { FD: 'FD', RD: 'RD', DAILY_DEPOSIT: 'DAILY_DEPOSIT', CHIT_FUND: 'CHIT_FUND' };

export function ApplicationNewPage() {
  const { t, tn } = useI18n();
  const { me, hasRole } = useAuth();
  const isApprover = hasRole('MANAGER') || hasRole('SUPER_ADMIN');
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [customer, setCustomer] = useState<CustomerLite | null>(null);
  const [v, setV] = useState<AppForm>(blank);
  const [sourcedTouched, setSourcedTouched] = useState(false);
  const [submitNow, setSubmitNow] = useState(true);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const products = useGet<any>('/products');
  const agents = useGet<any[]>('/employees', { role: 'FD_RD_OPERATOR', status: 'ACTIVE', pageSize: 100 });
  const isFd = v.accountTypeCode === 'FD';
  const sourcingStaff = useGet<any[]>(isFd ? '/accounts/sourcing-staff' : null);
  const presetId = sp.get('customerId');
  const preset = useGet<any>(presetId && !customer ? `/customers/${presetId}` : null);
  const myEmployeeId = me?.employee?.id;
  useEffect(() => { if (preset.data && !customer) setCustomer(preset.data); }, [preset.data, customer]);
  useEffect(() => {
    if (isFd && !sourcedTouched && v.sourcedByEmployeeId === '' && myEmployeeId && sourcingStaff.data?.some((e) => e.id === myEmployeeId)) {
      setV((x) => ({ ...x, sourcedByEmployeeId: String(myEmployeeId) }));
    }
  }, [isFd, sourcedTouched, v.sourcedByEmployeeId, myEmployeeId, sourcingStaff.data]);

  const s = <K extends keyof AppForm>(k: K, val: AppForm[K]) => setV((x) => ({ ...x, [k]: val }));
  const schemes: any[] = schemeKey[v.accountTypeCode] ? products.data?.schemes?.[schemeKey[v.accountTypeCode]] ?? [] : [];
  const scheme = schemes.find((x) => String(x.id) === v.schemeId);
  const isRd = v.accountTypeCode === 'RD';
  const isDd = v.accountTypeCode === 'DAILY_DEPOSIT';
  const isChit = v.accountTypeCode === 'CHIT_FUND';

  const quote = useQuote(isFd || isRd ? v : null, customer);

  const submit = async () => {
    if (!customer) return;
    setErr(null);
    setBusy(true);
    try {
      const body = {
        customerId: customer.id,
        accountTypeCode: v.accountTypeCode,
        schemeId: v.schemeId ? Number(v.schemeId) : undefined,
        amount: v.amount || undefined,
        tenureMonths: v.tenureMonths ? Number(v.tenureMonths) : undefined,
        fundingSource: isFd ? v.fundingSource : 'NONE',
        fundingAccountId: isFd && v.fundingSource === 'SAVINGS_TRANSFER' && v.fundingAccountId ? Number(v.fundingAccountId) : undefined,
        sourcedByEmployeeId: isFd ? (v.sourcedByEmployeeId ? Number(v.sourcedByEmployeeId) : null) : undefined,
        params: {
          payoutAccountId: isFd && v.payoutAccountId ? Number(v.payoutAccountId) : undefined,
          autoRenew: isFd ? v.autoRenew : undefined,
          agentEmployeeId: isDd && v.agentEmployeeId ? Number(v.agentEmployeeId) : undefined,
          groupId: isChit && v.groupId ? Number(v.groupId) : undefined,
        },
      };
      const app = await api.post('/applications', body);
      if (submitNow) {
        try { await api.post(`/applications/${app.id}/submit`); } catch (x) { setErr(x); nav(`/applications/${app.id}`); return; }
      }
      nav(`/applications/${app.id}`);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };

  const amountLabel = isRd ? t('rd.installment') : isDd ? t('dd.dailyAmount') : isFd ? t('fd.principal') : t('app.initialAmount');
  const needsAmount = isFd || isRd || isDd;
  const valid = !!customer && (!schemeKey[v.accountTypeCode] || !!v.schemeId) && (!needsAmount || isMoney(v.amount)) && (!isFd && !isRd || !!v.tenureMonths) && (!isChit || !!v.groupId) && (!isFd || v.fundingSource !== 'SAVINGS_TRANSFER' || !!v.fundingAccountId);

  return (
    <div>
      <BackLink to="/applications" />
      <PageHeader title={t('app.new')} subtitle={t('app.newHelp')} />
      {isApprover && <div className="mb-4"><Notice kind="warn">{t('app.approverMakerWarning')}</Notice></div>}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title={t('c.customer')}>
            <CustomerPicker value={customer} onChange={setCustomer} />
            {customer && customer.kyc_status !== 'VERIFIED' && <div className="mt-3"><Notice kind="warn">{t('kyc.pendingNotice')}</Notice></div>}
          </Card>
          <Card title={t('c.product')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('c.product')} required>
                <Select value={v.accountTypeCode} onChange={(e) => setV({ ...blank, accountTypeCode: e.target.value as AppForm['accountTypeCode'] })}>
                  {PRODUCT_CODES.map((c) => {
                    const at = products.data?.accountTypes?.find((x: any) => x.code === c);
                    return <option key={c} value={c}>{at ? tn(at) : t(`p.${c}`)}</option>;
                  })}
                </Select>
              </Field>
              {schemeKey[v.accountTypeCode] && (
                <Field label={t('c.scheme')} required>
                  <Select value={v.schemeId} onChange={(e) => s('schemeId', e.target.value)}>
                    <option value="">{t('c.select')}</option>
                    {schemes.map((x) => <option key={x.id} value={x.id}>{tn(x)}{x.interest_rate ? ` · ${pct(x.interest_rate)}` : ''}</option>)}
                  </Select>
                </Field>
              )}
              {needsAmount && (
                <MoneyField
                  label={amountLabel}
                  value={v.amount}
                  onChange={(x) => s('amount', x)}
                  hint={
                    isFd && scheme
                      ? `Min ${inr(scheme.min_amount)}`
                      : isRd && scheme
                        ? `Min ${inr(scheme.min_installment)}`
                        : isDd && scheme
                          ? `Min ${inr(scheme.min_daily_amount)}`
                          : undefined
                  }
                />
              )}
              {(isFd || isRd) && (
                <Field label={`${t('c.tenure')} (${t('c.months')})`} required hint={scheme ? `${scheme.min_tenure_months}–${scheme.max_tenure_months}` : undefined}>
                  <Input type="number" value={v.tenureMonths} onChange={(e) => s('tenureMonths', e.target.value)} min={1} />
                </Field>
              )}
              {isDd && (
                <Field label={t('dd.agent')}>
                  <Select value={v.agentEmployeeId} onChange={(e) => s('agentEmployeeId', e.target.value)}>
                    <option value="">{t('dd.agentDefault')}</option>
                    {agents.data?.map((a) => <option key={a.id} value={a.id}>{a.full_name} ({a.employee_code})</option>)}
                  </Select>
                </Field>
              )}
              {isChit && (
                <Field label={t('chit.group')} required>
                  <Select value={v.groupId} onChange={(e) => s('groupId', e.target.value)}>
                    <option value="">{t('c.select')}</option>
                    {(products.data?.chitGroups ?? []).filter((g: any) => !v.schemeId || String(g.scheme_id) === v.schemeId).map((g: any) => <option key={g.id} value={g.id}>{g.group_code} · {date(g.start_date)}</option>)}
                  </Select>
                </Field>
              )}
            </div>
            {scheme && <SchemeSummary scheme={scheme} kind={v.accountTypeCode} />}
          </Card>
          {isFd && (
            <Card title={t('fd.funding')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('fd.fundingSource')} required>
                  <Select value={v.fundingSource} onChange={(e) => s('fundingSource', e.target.value)}>
                    <option value="NONE" disabled>{t('c.select')}</option>
                    <option value="CASH">{t('mode.CASH')}</option>
                    <option value="SAVINGS_TRANSFER">{t('mode.SAVINGS_TRANSFER')}</option>
                  </Select>
                </Field>
                {v.fundingSource === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={customer?.id} category="SAVINGS" value={v.fundingAccountId} onChange={(x) => s('fundingAccountId', x)} label={t('fd.fundingAccount')} required />}
                <CustomerAccountSelect customerId={customer?.id} category="SAVINGS" value={v.payoutAccountId} onChange={(x) => s('payoutAccountId', x)} label={t('fd.payoutAccount')} />
                <Field label={t('fd.sourcedBy')} hint={t('fd.sourcedByHint')}>
                  <Select value={v.sourcedByEmployeeId} onChange={(e) => { setSourcedTouched(true); s('sourcedByEmployeeId', e.target.value); }}>
                    <option value="">{t('fd.noneSourced')}</option>
                    {sourcingStaff.data?.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.full_name} ({e.employee_code}) · {e.roles.map((r: string) => t(`role.${r}`)).join(', ')}
                      </option>
                    ))}
                  </Select>
                </Field>
                <label className="flex items-center gap-2 self-end py-2 text-sm"><input type="checkbox" checked={v.autoRenew} onChange={(e) => s('autoRenew', e.target.checked)} />{t('fd.autoRenew')}</label>
              </div>
              <p className="mt-2 text-xs text-slate-500">{t('fd.fundingNote')}</p>
            </Card>
          )}
        </div>
        <div className="space-y-5">
          {(isFd || isRd) && (
            <Card title={t('app.quote')}>
              {quote.error ? <ErrorBox error={quote.error} /> : quote.data ? (
                <KV cols={2} items={[
                  [t('c.rate'), pct(quote.data.rate)],
                  [t('fd.maturityAmount'), inr(quote.data.maturityAmount)],
                  [t('fd.interest'), inr(quote.data.interest)],
                  isRd ? [t('rd.totalDeposited'), inr(quote.data.totalDeposited)] : [t('fd.senior'), quote.data.seniorCitizen ? t('c.yes') : t('c.no')],
                ]} />
              ) : <p className="text-sm text-slate-500">{t('app.quoteHint')}</p>}
              <p className="mt-3 text-[11px] text-slate-400">{t('app.quoteNote')}</p>
            </Card>
          )}
          <Card>
            <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={submitNow} onChange={(e) => setSubmitNow(e.target.checked)} />{t('app.submitNow')}</label>
            {err ? <div className="mb-3"><ErrorBox error={err} /></div> : null}
            <Button className="w-full" loading={busy} disabled={!valid} onClick={submit}>{submitNow ? t('app.createSubmit') : t('app.saveDraft')}</Button>
          </Card>
        </div>
      </div>
    </div>
  );
}

function useQuote(v: AppForm | null, customer: CustomerLite | null) {
  const ok = !!v && !!v.schemeId && isMoney(v.amount) && Number(v.tenureMonths) > 0;
  const key = ok ? JSON.stringify([v!.accountTypeCode, v!.schemeId, v!.amount, v!.tenureMonths, customer?.id]) : null;
  const [state, setState] = useState<{ data?: any; error?: unknown }>({});
  useEffect(() => {
    if (!key || !v) { setState({}); return; }
    const id = setTimeout(async () => {
      try {
        const data = v.accountTypeCode === 'FD'
          ? await api.post('/fd/quote', { schemeId: Number(v.schemeId), amount: v.amount, tenureMonths: Number(v.tenureMonths), dateOfBirth: (customer as any)?.date_of_birth?.slice(0, 10) })
          : await api.post('/rd/quote', { schemeId: Number(v.schemeId), installment: v.amount, tenureMonths: Number(v.tenureMonths) });
        setState({ data });
      } catch (error) { setState({ error }); }
    }, 400);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

function SchemeSummary({ scheme, kind }: { scheme: any; kind: string }) {
  const { t } = useI18n();
  const items = useMemo((): [string, string][] => {
    if (kind === 'FD') return [[t('c.rate'), pct(scheme.interest_rate)], [t('fd.seniorBonus'), pct(scheme.senior_citizen_bonus)], [t('c.amount'), `${inr(scheme.min_amount)} – ${inr(scheme.max_amount)}`], [t('fd.compounding'), scheme.compounding], [t('fd.prematurePenalty'), pct(scheme.premature_penalty_rate)], [t('fd.lockIn'), `${scheme.min_lock_in_months} ${t('c.months')}`]];
    if (kind === 'RD') return [[t('c.rate'), pct(scheme.interest_rate)], [t('rd.minInstallment'), inr(scheme.min_installment)], [t('rd.multiple'), inr(scheme.installment_multiple)], [t('rd.penalty'), `${scheme.penalty_per_hundred} / ₹100`], [t('rd.grace'), `${scheme.grace_days} d`], [t('rd.maxMissed'), String(scheme.max_missed_installments)]];
    if (kind === 'DAILY_DEPOSIT') return [[t('c.rate'), pct(scheme.interest_rate)], [t('dd.minDaily'), inr(scheme.min_daily_amount)], [t('c.tenure'), `${scheme.tenure_months} ${t('c.months')}`], [t('dd.commission'), pct(scheme.agent_commission_rate)]];
    if (kind === 'CHIT_FUND') return [[t('chit.value'), inr(scheme.chit_value)], [t('chit.members'), String(scheme.member_count)], [t('chit.duration'), `${scheme.duration_months} ${t('c.months')}`], [t('chit.installment'), inr(scheme.installment_amount)], [t('chit.commission'), pct(scheme.foreman_commission_rate)]];
    return [];
  }, [scheme, kind, t]);
  return <div className="mt-4 rounded-md bg-slate-50 p-3"><KV cols={3} items={items} /></div>;
}

export function ApplicationDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can, me } = useAuth();
  const [cancel, setCancel] = useState(false);
  const [creds, setCreds] = useState<{ accountNo: string; username: string; tempPassword: string | null; mustChangePassword: boolean } | null>(null);
  const [credsBusy, setCredsBusy] = useState(false);
  const [credsErr, setCredsErr] = useState<unknown>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const a = useGet<any>(`/applications/${id}`);
  const loadCreds = async () => {
    setCredsErr(null);
    setCredsBusy(true);
    try {
      setCreds(await api.get(`/applications/${id}/portal-credentials`));
    } catch (e) { setCredsErr(e); } finally { setCredsBusy(false); }
  };
  const copyText = (key: string, val: string) => {
    navigator.clipboard?.writeText(val).catch(() => undefined);
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
  };
  const submit = useAction(() => api.post(`/applications/${id}/submit`), { success: t('app.submitted') });
  const cancelM = useAction(() => api.post(`/applications/${id}/cancel`), { success: t('c.saved'), onDone: () => setCancel(false), silentError: true });
  const fulfil = useAction(() => api.post(`/applications/${id}/fulfil`), { success: t('c.saved') });
  const [editAmt, setEditAmt] = useState<string | null>(null);
  const patch = useAction(() => api.patch(`/applications/${id}`, { amount: editAmt || undefined }), { success: t('c.saved'), onDone: () => setEditAmt(null) });
  if (a.isLoading) return <Spinner />;
  if (a.error) return <ErrorBox error={a.error} />;
  const x = a.data;
  const editable = ['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(x.status);
  const makerPendingCancel = ['MANAGER_PENDING', 'MANAGER_APPROVED', 'CEO_PENDING'].includes(x.status) && x.created_by === me?.id;
  const canCancel = (editable && can('applications.cancel')) || makerPendingCancel;
  const p = x.product_params ?? {};
  return (
    <div>
      <BackLink to="/applications" />
      <PageHeader
        title={<span className="flex items-center gap-3">{x.application_no} <StatusBadge status={x.status} /></span>}
        subtitle={`${tn(x.account_type)} · ${x.channel} · ${t('c.created')} ${dateTime(x.created_at)}`}
        actions={<>
          {editable && can('applications.create') && <Button onClick={() => submit.mutate()} loading={submit.isPending}>{x.status === 'DRAFT' ? t('c.submit') : t('app.resubmit')}</Button>}
          {canCancel && <Button variant="danger" onClick={() => setCancel(true)}>{t('c.cancel')}</Button>}
          {x.fulfilment_status === 'FAILED' && can('applications.create') && <Button variant="secondary" loading={fulfil.isPending} onClick={() => fulfil.mutate()}>{t('app.retryFulfil')}</Button>}
          {x.account && <Link to={`/accounts/${x.account.id}`}><Button variant="secondary">{t('app.viewAccount')}</Button></Link>}
        </>}
      />
      {x.status === 'RETURNED_FOR_CORRECTION' && <div className="mb-4"><Notice kind="warn">{t('app.returnedNotice')}</Notice></div>}
      {x.fulfilment_error && <div className="mb-4"><Notice kind="warn">{t('app.fulfilError')}: {x.fulfilment_error}</Notice></div>}
      {x.rejection_reason && <div className="mb-4"><Notice kind="warn">{t('c.reason')}: {x.rejection_reason}</Notice></div>}
      {submit.error ? <div className="mb-4"><ErrorBox error={submit.error} /></div> : null}
      {x.account && (
        <div className="mb-5">
          <Card title={t('app.credentialsTitle')}>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{t('app.accountNo')}</div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold">{x.account.account_no}</span>
                  <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => copyText('acc', x.account.account_no)}>
                    <Copy className="inline h-3.5 w-3.5" /> {copied === 'acc' ? t('c.copied') : t('emp.copy')}
                  </button>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{t('app.portalUsername')}</div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold">{x.portalUsername ?? x.customer.customer_no}</span>
                  <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => copyText('user', x.portalUsername ?? x.customer.customer_no)}>
                    <Copy className="inline h-3.5 w-3.5" /> {copied === 'user' ? t('c.copied') : t('emp.copy')}
                  </button>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{t('app.tempPassword')}</div>
                {creds?.tempPassword ? (
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold">{creds.tempPassword}</span>
                    <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => copyText('pw', creds.tempPassword!)}>
                      <Copy className="inline h-3.5 w-3.5" /> {copied === 'pw' ? t('c.copied') : t('emp.copy')}
                    </button>
                  </div>
                ) : x.hasPortalTempPassword ? (
                  <div className="mt-1">
                    <Button size="sm" variant="secondary" loading={credsBusy} onClick={loadCreds}>
                      <Eye className="h-3.5 w-3.5" /> {t('app.showTempPassword')}
                    </Button>
                  </div>
                ) : (
                  <div className="mt-1 text-sm text-slate-500">{t('app.passwordAlreadyChanged')}</div>
                )}
              </div>
            </div>
            {credsErr ? <div className="mt-3"><ErrorBox error={credsErr} /></div> : null}
            {x.hasPortalTempPassword && <p className="mt-2 text-xs text-slate-500">{t('app.tempPasswordHint')}</p>}
          </Card>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title={t('c.details')} actions={editable && can('applications.create') && x.requested_amount && <Button size="sm" variant="secondary" onClick={() => setEditAmt(x.requested_amount)}>{t('c.edit')}</Button>}>
            <KV items={[
              [t('c.customer'), <Link className="text-brand-700 hover:underline" to={`/customers/${x.customer.id}`}>{x.customer.full_name} ({x.customer.customer_no})</Link>],
              ['KYC', <StatusBadge status={x.customer.kyc_status} />],
              [t('c.product'), tn(x.account_type)],
              [t('c.amount'), x.requested_amount ? inr(x.requested_amount) : '—'],
              [t('c.tenure'), x.tenure_months ? `${x.tenure_months} ${t('c.months')}` : '—'],
              [t('fd.fundingSource'), t(`mode.${x.funding_source}`)],
              [t('fd.autoRenew'), p.autoRenew === undefined ? '—' : p.autoRenew ? t('c.yes') : t('c.no')],
              ...(x.account_type?.code === 'FD' ? [[t('fd.sourcedBy'), x.sourced_by ? `${x.sourced_by.full_name} (${x.sourced_by.employee_code})` : '—'] as [string, string]] : []),
              [t('c.by'), x.creator?.employee?.full_name ?? x.creator?.username],
              [t('app.submittedAt'), dateTime(x.submitted_at)],
              [t('app.fulfilment'), <StatusBadge status={x.fulfilment_status} />],
              [t('c.account'), x.account?.account_no ?? '—'],
            ]} />
            {editAmt !== null && (
              <div className="mt-4 flex items-end gap-2 rounded-md bg-slate-50 p-3">
                <div className="flex-1"><MoneyField label={t('c.amount')} value={editAmt} onChange={setEditAmt} /></div>
                <Button variant="secondary" onClick={() => setEditAmt(null)}>{t('c.cancel')}</Button>
                <Button loading={patch.isPending} disabled={!isMoney(editAmt)} onClick={() => patch.mutate()}>{t('c.save')}</Button>
              </div>
            )}
          </Card>
          {x.approvals?.map((ap: any) => (
            <Card key={ap.id} title={<Link className="hover:underline" to={`/approvals/${ap.id}`}>{t('nav.approvals')} · {ap.request_no}</Link>} actions={<StatusBadge status={ap.status} />}>
              <ApprovalTimeline approval={ap} />
            </Card>
          ))}
        </div>
        <Card title={t('app.history')}><StatusHistory rows={x.history} /></Card>
      </div>
      <CommentModal open={cancel} title={t('app.cancelTitle')} variant="danger" onClose={() => setCancel(false)} busy={cancelM.isPending} error={cancelM.error} onSubmit={() => cancelM.mutate()}>
        <p className="text-sm">{t('app.cancelConfirm')}</p>
      </CommentModal>
    </div>
  );
}
