import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Calculator, Plus, Trash2 } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr, isMoney, pct } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs, Textarea } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { ApprovalTimeline, BackLink, CommentModal, CustomerAccountSelect, CustomerPicker, ModeSelect, MoneyField, ReceiptModal, StatusHistory, type CustomerLite } from '@/components/domain';

const LA_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'CEO_PENDING', 'SANCTIONED', 'DISBURSED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'CANCELLED'];

/* ------------------------------------------------------------------ applications */

export function LoanApplicationsPage() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const [calc, setCalc] = useState(false);
  const { f, set, effective } = useFilters({ search: '', status: '' });
  const list = useList<any>('/loans/applications', effective);
  return (
    <div>
      <PageHeader title={t('nav.loanApps')} actions={<>
        <Button variant="secondary" onClick={() => setCalc(true)}><Calculator className="h-4 w-4" />{t('loan.emiCalc')}</Button>
        {can('loans.create') && <Button onClick={() => nav('/loan-applications/new')}><Plus className="h-4 w-4" />{t('loan.newApp')}</Button>}
      </>} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-52" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {LA_STATUSES.map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/loan-applications/${r.id}`)} cols={[
          { key: 'no', header: t('c.no'), className: 'font-mono text-xs', render: (r) => r.application_no },
          { key: 'c', header: t('c.customer'), render: (r) => <div><div className="font-medium">{r.customer.full_name}</div><div className="text-xs text-slate-500">{r.customer.customer_no}</div></div> },
          { key: 'sch', header: t('c.scheme'), render: (r) => tn(r.scheme) },
          { key: 'a', header: t('loan.requested'), align: 'right', render: (r) => inr(r.amount_requested) },
          { key: 'sa', header: t('loan.sanctioned'), align: 'right', render: (r) => (r.sanctioned_amount ? inr(r.sanctioned_amount) : '—') },
          { key: 'tn', header: t('c.tenure'), align: 'right', render: (r) => `${r.sanctioned_tenure ?? r.tenure_months} ${t('c.monthsShort')}` },
          { key: 'ch', header: t('c.channel'), render: (r) => r.channel },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'd', header: t('c.date'), render: (r) => date(r.created_at) },
        ]} />
      </Card>
      <EmiCalculator open={calc} onClose={() => setCalc(false)} />
    </div>
  );
}

interface Guarantor { fullName: string; mobile: string; relationship: string; address: string; monthlyIncome: string }
const blankG: Guarantor = { fullName: '', mobile: '', relationship: '', address: '', monthlyIncome: '' };

export function LoanApplicationNewPage() {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const products = useGet<any>('/products');
  const [customer, setCustomer] = useState<CustomerLite | null>(null);
  const presetId = sp.get('customerId');
  const preset = useGet<any>(presetId && !customer ? `/customers/${presetId}` : null);
  useEffect(() => { if (preset.data && !customer) setCustomer(preset.data); }, [preset.data, customer]);
  const [v, setV] = useState({ schemeId: '', amount: '', tenureMonths: '', purpose: '', monthlyIncome: '', disbursementAccountId: '' });
  const [gs, setGs] = useState<Guarantor[]>([]);
  const [submitNow, setSubmitNow] = useState(true);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const schemes: any[] = products.data?.schemes?.LOAN ?? [];
  const scheme = schemes.find((s) => String(s.id) === v.schemeId);
  const emi = useEmi(scheme && isMoney(v.amount) && Number(v.tenureMonths) > 0 ? { amount: v.amount, rate: String(scheme.interest_rate), tenureMonths: Number(v.tenureMonths), method: scheme.interest_method } : null);
  const needG = scheme?.guarantors_required ?? 0;
  const gOk = gs.every((g) => g.fullName.trim().length >= 2 && /^\d{10}$/.test(g.mobile) && (!g.monthlyIncome || isMoney(g.monthlyIncome)));
  const valid = !!customer && !!scheme && isMoney(v.amount) && Number(v.tenureMonths) > 0 && v.purpose.trim().length >= 3 && (!v.monthlyIncome || isMoney(v.monthlyIncome)) && gOk;
  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      const app = await api.post('/loans/applications', {
        customerId: customer!.id, schemeId: Number(v.schemeId), amount: v.amount, tenureMonths: Number(v.tenureMonths), purpose: v.purpose,
        monthlyIncome: v.monthlyIncome || undefined, disbursementAccountId: v.disbursementAccountId ? Number(v.disbursementAccountId) : undefined,
        guarantors: gs.map((g) => ({ fullName: g.fullName, mobile: g.mobile, relationship: g.relationship || undefined, address: g.address || undefined, monthlyIncome: g.monthlyIncome || undefined })),
      });
      if (submitNow) {
        try { await api.post(`/loans/applications/${app.id}/submit`); } catch (x) { setErr(x); nav(`/loan-applications/${app.id}`); return; }
      }
      nav(`/loan-applications/${app.id}`);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <div>
      <BackLink to="/loan-applications" />
      <PageHeader title={t('loan.newApp')} />
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title={t('c.customer')}>
            <CustomerPicker value={customer} onChange={setCustomer} />
            {customer && customer.kyc_status !== 'VERIFIED' && <div className="mt-3"><Notice kind="warn">{t('kyc.pendingNotice')}</Notice></div>}
          </Card>
          <Card title={t('loan.terms')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('c.scheme')} required>
                <Select value={v.schemeId} onChange={(e) => setV({ ...v, schemeId: e.target.value })}>
                  <option value="">{t('c.select')}</option>
                  {schemes.map((s) => <option key={s.id} value={s.id}>{tn(s)} · {pct(s.interest_rate)}</option>)}
                </Select>
              </Field>
              <MoneyField label={t('c.amount')} value={v.amount} onChange={(amount) => setV({ ...v, amount })} hint={scheme ? `${inr(scheme.min_amount)} – ${inr(scheme.max_amount)}` : undefined} />
              <Field label={`${t('c.tenure')} (${t('c.months')})`} required hint={scheme ? `${scheme.min_tenure_months}–${scheme.max_tenure_months}` : undefined}><Input type="number" value={v.tenureMonths} onChange={(e) => setV({ ...v, tenureMonths: e.target.value })} /></Field>
              <MoneyField label={t('loan.monthlyIncome')} required={false} value={v.monthlyIncome} onChange={(monthlyIncome) => setV({ ...v, monthlyIncome })} />
              <CustomerAccountSelect customerId={customer?.id} category="SAVINGS" value={v.disbursementAccountId} onChange={(x) => setV({ ...v, disbursementAccountId: x })} label={t('loan.disbAccount')} />
              <Field label={t('loan.purpose')} required className="sm:col-span-2"><Textarea value={v.purpose} onChange={(e) => setV({ ...v, purpose: e.target.value })} maxLength={255} /></Field>
            </div>
            {scheme && <div className="mt-4 rounded-md bg-slate-50 p-3"><KV cols={3} items={[[t('c.rate'), pct(scheme.interest_rate)], [t('loan.method'), t(`method.${scheme.interest_method}`)], [t('loan.processingFee'), pct(scheme.processing_fee_rate)], [t('loan.penalRate'), pct(scheme.penal_rate)], [t('loan.foreclosureCharge'), pct(scheme.foreclosure_charge_rate)], [t('loan.guarantorsReq'), scheme.guarantors_required]]} /></div>}
          </Card>
          <Card title={`${t('loan.guarantors')} (${gs.length}/${needG} ${t('loan.required')})`} actions={gs.length < 5 && <Button size="sm" variant="secondary" onClick={() => setGs([...gs, { ...blankG }])}><Plus className="h-3.5 w-3.5" />{t('c.new')}</Button>}>
            {gs.length === 0 && <p className="text-sm text-slate-500">{needG ? t('loan.guarantorsNeeded', { n: needG }) : t('loan.noGuarantors')}</p>}
            <div className="space-y-4">
              {gs.map((g, i) => {
                const s = (k: keyof Guarantor) => (e: React.ChangeEvent<HTMLInputElement>) => setGs(gs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
                return (
                  <div key={i} className="grid items-end gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-3">
                    <Field label={t('c.name')} required><Input value={g.fullName} onChange={s('fullName')} /></Field>
                    <Field label={t('c.mobile')} required><Input value={g.mobile} onChange={s('mobile')} maxLength={10} inputMode="numeric" /></Field>
                    <Field label={t('nom.relationship')}><Input value={g.relationship} onChange={s('relationship')} /></Field>
                    <Field label={t('cust.address')} className="sm:col-span-2"><Input value={g.address} onChange={s('address')} /></Field>
                    <div className="flex items-end gap-2"><Field label={t('loan.monthlyIncome')} className="flex-1"><Input value={g.monthlyIncome} onChange={s('monthlyIncome')} inputMode="decimal" /></Field><Button variant="ghost" onClick={() => setGs(gs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
        <div className="space-y-5">
          <Card title={t('loan.indicativeEmi')}>
            {emi.error ? <ErrorBox error={emi.error} /> : emi.data ? (
              <KV cols={2} items={[[t('loan.emi'), <span className="text-lg">{inr(emi.data.emi)}</span>], [t('loan.totalInterest'), inr(emi.data.totalInterest)], [t('loan.totalPayable'), inr(emi.data.totalPayable)]]} />
            ) : <p className="text-sm text-slate-500">{t('app.quoteHint')}</p>}
          </Card>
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

function useEmi(input: { amount: string; rate: string; tenureMonths: number; method: string } | null) {
  const key = input ? JSON.stringify(input) : null;
  const [s, setS] = useState<{ data?: any; error?: unknown }>({});
  useEffect(() => {
    if (!input) { setS({}); return; }
    const id = setTimeout(() => api.post('/loans/calculate-emi', input).then((data) => setS({ data }), (error) => setS({ error })), 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return s;
}

export function EmiCalculator({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [v, setV] = useState({ amount: '100000', rate: '12', tenureMonths: '12', method: 'REDUCING_BALANCE' });
  const ok = isMoney(v.amount) && /^\d{1,3}(\.\d{1,4})?$/.test(v.rate) && Number(v.tenureMonths) > 0;
  const r = useEmi(open && ok ? { ...v, tenureMonths: Number(v.tenureMonths) } : null);
  return (
    <Modal open={open} onClose={onClose} title={t('loan.emiCalc')} wide>
      <div className="grid gap-3 sm:grid-cols-4">
        <MoneyField label={t('c.amount')} value={v.amount} onChange={(amount) => setV({ ...v, amount })} />
        <Field label={`${t('c.rate')} %`}><Input value={v.rate} onChange={(e) => setV({ ...v, rate: e.target.value })} inputMode="decimal" /></Field>
        <Field label={`${t('c.tenure')} (${t('c.months')})`}><Input type="number" value={v.tenureMonths} onChange={(e) => setV({ ...v, tenureMonths: e.target.value })} /></Field>
        <Field label={t('loan.method')}><Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}><option value="REDUCING_BALANCE">{t('method.REDUCING_BALANCE')}</option><option value="FLAT">{t('method.FLAT')}</option></Select></Field>
      </div>
      {r.error ? <div className="mt-3"><ErrorBox error={r.error} /></div> : null}
      {r.data && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Stat label={t('loan.emi')} value={inr(r.data.emi)} />
            <Stat label={t('loan.totalInterest')} value={inr(r.data.totalInterest)} />
            <Stat label={t('loan.totalPayable')} value={inr(r.data.totalPayable)} />
          </div>
          <div className="max-h-72 overflow-y-auto">
            <DataTable dense rows={r.data.schedule} rowKey={(x) => x.installmentNo} cols={[
              { key: 'n', header: '#', render: (x) => x.installmentNo },
              { key: 'd', header: t('rd.due'), render: (x) => date(x.dueDate) },
              { key: 'o', header: t('loan.opening'), align: 'right', render: (x) => inr(x.openingPrincipal) },
              { key: 'p', header: t('loan.principal'), align: 'right', render: (x) => inr(x.principal) },
              { key: 'i', header: t('fd.interest'), align: 'right', render: (x) => inr(x.interest) },
              { key: 'e', header: t('loan.emi'), align: 'right', render: (x) => inr(x.emi) },
              { key: 'c', header: t('loan.closing'), align: 'right', render: (x) => inr(x.closingPrincipal) },
            ]} />
          </div>
          <p className="text-xs text-slate-500">{t('loan.calcNote')}</p>
        </div>
      )}
    </Modal>
  );
}

export function LoanApplicationDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can, me } = useAuth();
  const q = useGet<any>(`/loans/applications/${id}`);
  const [terms, setTerms] = useState(false);
  const [disb, setDisb] = useState(false);
  const [addG, setAddG] = useState(false);
  const [cancel, setCancel] = useState(false);
  const submit = useAction(() => api.post(`/loans/applications/${id}/submit`), { success: t('app.submitted') });
  const cancelM = useAction(() => api.post(`/loans/applications/${id}/cancel`), { success: t('c.saved'), onDone: () => setCancel(false), silentError: true });
  const verifyG = useAction((x: { gid: number; status: string }) => api.post(`/loans/guarantors/${x.gid}/verify`, { status: x.status }), { success: t('c.saved') });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const editable = ['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(x.status);
  const makerPendingCancel = ['UNDER_VERIFICATION', 'VERIFIED', 'CEO_PENDING'].includes(x.status) && x.created_by === me?.id;
  const canCancel = (editable && can('applications.cancel')) || makerPendingCancel;
  return (
    <div>
      <BackLink to="/loan-applications" />
      <PageHeader
        title={<span className="flex items-center gap-3">{x.application_no} <StatusBadge status={x.status} /></span>}
        subtitle={`${tn(x.scheme)} · ${x.channel} · ${dateTime(x.created_at)}`}
        actions={<>
          {editable && can('loans.create') && <Button loading={submit.isPending} onClick={() => submit.mutate()}>{x.status === 'DRAFT' ? t('c.submit') : t('app.resubmit')}</Button>}
          {canCancel && <Button variant="danger" onClick={() => setCancel(true)}>{t('c.cancel')}</Button>}
          {x.status === 'UNDER_VERIFICATION' && can('loans.verify') && <Button variant="secondary" onClick={() => setTerms(true)}>{t('loan.sanctionTerms')}</Button>}
          {x.status === 'SANCTIONED' && can('loans.disburse') && <Button onClick={() => setDisb(true)}>{t('loan.disburse')}</Button>}
          {x.loan && <Link to={`/loans/${x.loan.id}`}><Button variant="secondary">{t('loan.viewLoan')}</Button></Link>}
        </>}
      />
      {submit.error ? <div className="mb-4"><ErrorBox error={submit.error} /></div> : null}
      {x.rejection_reason && <div className="mb-4"><Notice kind="warn">{t('c.reason')}: {x.rejection_reason}</Notice></div>}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title={t('c.details')}>
            <KV items={[
              [t('c.customer'), <Link className="text-brand-700 hover:underline" to={`/customers/${x.customer.id}`}>{x.customer.full_name} ({x.customer.customer_no})</Link>],
              ['KYC', <StatusBadge status={x.customer.kyc_status} />],
              [t('c.mobile'), x.customer.mobile],
              [t('loan.requested'), inr(x.amount_requested)],
              [t('c.tenure'), `${x.tenure_months} ${t('c.months')}`],
              [t('loan.indicativeEmi'), inr(x.indicativeEmi)],
              [t('loan.purpose'), x.purpose],
              [t('loan.monthlyIncome'), x.monthly_income ? inr(x.monthly_income) : '—'],
              [t('cust.annualIncome'), x.customer.annual_income ? inr(x.customer.annual_income) : '—'],
              [t('loan.sanctioned'), x.sanctioned_amount ? inr(x.sanctioned_amount) : '—'],
              [t('loan.sanctionedRate'), x.sanctioned_rate ? pct(x.sanctioned_rate) : '—'],
              [t('loan.sanctionedTenure'), x.sanctioned_tenure ? `${x.sanctioned_tenure} ${t('c.months')}` : '—'],
            ]} />
            {x.verification_notes && <div className="mt-3 rounded-md bg-slate-50 p-3 text-sm"><b>{t('loan.verificationNotes')}:</b> {x.verification_notes}</div>}
          </Card>
          <Card title={t('loan.guarantors')} actions={editable && can('loans.create') && <Button size="sm" variant="secondary" onClick={() => setAddG(true)}><Plus className="h-3.5 w-3.5" />{t('c.new')}</Button>}>
            <DataTable dense rows={x.guarantors} cols={[
              { key: 'n', header: t('c.name'), render: (r) => r.full_name },
              { key: 'm', header: t('c.mobile'), render: (r) => r.mobile },
              { key: 'r', header: t('nom.relationship'), render: (r) => r.relationship ?? '—' },
              { key: 'i', header: t('loan.monthlyIncome'), align: 'right', render: (r) => (r.monthly_income ? inr(r.monthly_income) : '—') },
              { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
              { key: 'a', header: '', render: (r) => r.status === 'PENDING' && can('loans.verify') && (
                <div className="flex gap-1">
                  <Button size="sm" variant="success" onClick={() => verifyG.mutate({ gid: r.id, status: 'VERIFIED' })}>{t('kyc.verify')}</Button>
                  <Button size="sm" variant="danger" onClick={() => verifyG.mutate({ gid: r.id, status: 'REJECTED' })}>{t('act.REJECT')}</Button>
                </div>
              ) },
            ]} />
          </Card>
          {x.approvals?.map((ap: any) => (
            <Card key={ap.id} title={<Link className="hover:underline" to={`/approvals/${ap.id}`}>{t('nav.approvals')} · {ap.request_no}</Link>} actions={<StatusBadge status={ap.status} />}>
              <ApprovalTimeline approval={ap} />
            </Card>
          ))}
        </div>
        <Card title={t('app.history')}><StatusHistory rows={x.history} /></Card>
      </div>
      <SanctionTerms open={terms} onClose={() => setTerms(false)} app={x} />
      <Disburse open={disb} onClose={() => setDisb(false)} app={x} />
      <AddGuarantor open={addG} onClose={() => setAddG(false)} appId={x.id} />
      <CommentModal open={cancel} title={t('app.cancelTitle')} variant="danger" onClose={() => setCancel(false)} busy={cancelM.isPending} error={cancelM.error} onSubmit={() => cancelM.mutate()}>
        <p className="text-sm">{t('app.cancelConfirm')}</p>
      </CommentModal>
    </div>
  );
}

function SanctionTerms({ open, onClose, app }: { open: boolean; onClose: () => void; app: any }) {
  const { t } = useI18n();
  const [v, setV] = useState({ amount: app.sanctioned_amount ?? app.amount_requested, tenureMonths: String(app.sanctioned_tenure ?? app.tenure_months), rate: app.sanctioned_rate ?? '', notes: app.verification_notes ?? '' });
  const m = useAction(() => api.put(`/loans/applications/${app.id}/sanction-terms`, { amount: v.amount, tenureMonths: Number(v.tenureMonths), rate: v.rate || undefined, notes: v.notes }), { success: t('c.saved'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={t('loan.sanctionTerms')}>
      <div className="space-y-3">
        <Notice>{t('loan.termsHelp')}</Notice>
        <MoneyField label={t('c.amount')} value={v.amount} onChange={(amount) => setV({ ...v, amount })} />
        <Field label={`${t('c.tenure')} (${t('c.months')})`} required><Input type="number" value={v.tenureMonths} onChange={(e) => setV({ ...v, tenureMonths: e.target.value })} /></Field>
        <Field label={`${t('c.rate')} %`} hint={`${t('loan.schemeRate')}: ${pct(app.scheme.interest_rate)}`}><Input value={v.rate} onChange={(e) => setV({ ...v, rate: e.target.value })} inputMode="decimal" /></Field>
        <Field label={t('loan.verificationNotes')} required hint={t('c.minChars', { n: 5 })}><Textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!isMoney(v.amount) || v.notes.trim().length < 5} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

function Disburse({ open, onClose, app }: { open: boolean; onClose: () => void; app: any }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(app.disbursement_account_id ? 'SAVINGS_TRANSFER' : 'CASH');
  const [acc, setAcc] = useState(app.disbursement_account_id ? String(app.disbursement_account_id) : '');
  const [key] = useState(newIdempotencyKey);
  const m = useAction(() => api.post(`/loans/applications/${app.id}/disburse`, { mode, disbursementAccountId: mode === 'SAVINGS_TRANSFER' ? Number(acc) : undefined, idempotencyKey: key }), { success: t('loan.disbursed'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={t('loan.disburse')}>
      <div className="space-y-3">
        <Notice kind="warn">{t('loan.disburseNote', { amount: inr(app.sanctioned_amount), fee: pct(app.scheme.processing_fee_rate) })}</Notice>
        <ModeSelect value={mode} onChange={setMode} />
        {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={app.customer_id} category="SAVINGS" value={acc} onChange={setAcc} label={t('loan.disbAccount')} required />}
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={mode === 'SAVINGS_TRANSFER' && !acc} onClick={() => m.mutate()}>{t('loan.disburse')}</Button></div>
      </div>
    </Modal>
  );
}

function AddGuarantor({ open, onClose, appId }: { open: boolean; onClose: () => void; appId: number }) {
  const { t } = useI18n();
  const [g, setG] = useState<Guarantor>({ ...blankG });
  const m = useAction(() => api.post(`/loans/applications/${appId}/guarantors`, { fullName: g.fullName, mobile: g.mobile, relationship: g.relationship || undefined, address: g.address || undefined, monthlyIncome: g.monthlyIncome || undefined }), { success: t('c.saved'), silentError: true, onDone: () => { setG({ ...blankG }); onClose(); } });
  const s = (k: keyof Guarantor) => (e: React.ChangeEvent<HTMLInputElement>) => setG({ ...g, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title={t('loan.addGuarantor')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('c.name')} required><Input value={g.fullName} onChange={s('fullName')} /></Field>
        <Field label={t('c.mobile')} required><Input value={g.mobile} onChange={s('mobile')} maxLength={10} /></Field>
        <Field label={t('nom.relationship')}><Input value={g.relationship} onChange={s('relationship')} /></Field>
        <Field label={t('loan.monthlyIncome')}><Input value={g.monthlyIncome} onChange={s('monthlyIncome')} inputMode="decimal" /></Field>
        <Field label={t('cust.address')} className="sm:col-span-2"><Input value={g.address} onChange={s('address')} /></Field>
      </div>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={g.fullName.trim().length < 2 || !/^\d{10}$/.test(g.mobile)} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ loans */

export function LoansPage() {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', status: '', overdue: '' });
  const list = useList<any>('/loans', effective);
  return (
    <div>
      <PageHeader title={t('nav.loans')} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['ACTIVE', 'CLOSED', 'FORECLOSED', 'WRITTEN_OFF'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
          <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={f.overdue === 'true'} onChange={(e) => set('overdue', e.target.checked ? 'true' : '')} />{t('loan.overdueOnly')}</label>
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/loans/${r.id}`)} cols={[
          { key: 'no', header: t('c.accountNo'), className: 'font-mono text-xs', render: (r) => r.account.account_no },
          { key: 'c', header: t('c.customer'), render: (r) => r.account.customer.full_name },
          { key: 'sch', header: t('c.scheme'), render: (r) => tn(r.scheme) },
          { key: 'p', header: t('loan.principal'), align: 'right', render: (r) => inr(r.principal) },
          { key: 'e', header: t('loan.emi'), align: 'right', render: (r) => inr(r.emi_amount) },
          { key: 'o', header: t('loan.outstanding'), align: 'right', render: (r) => inr(r.account.balance?.ledger_balance ?? '0') },
          { key: 'd', header: t('loan.disbursedOn'), render: (r) => date(r.disbursed_on) },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      </Card>
    </div>
  );
}

export function LoanDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const [tab, setTab] = useState<'schedule' | 'repayments'>('schedule');
  const [repay, setRepay] = useState(false);
  const [fc, setFc] = useState(false);
  const q = useGet<any>(`/loans/${id}`);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const p = x.position;
  return (
    <div>
      <BackLink to="/loans" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{x.account.account_no}</span> <StatusBadge status={x.status} /></span>}
        subtitle={<>{tn(x.scheme)} · <Link className="text-brand-700 hover:underline" to={`/customers/${x.account.customer.id}`}>{x.account.customer.full_name}</Link> · {pct(x.interest_rate)} {t(`method.${x.interest_method}`)}</>}
        actions={x.status === 'ACTIVE' && can('loans.repay') && <>
          <Button onClick={() => setRepay(true)}>{t('loan.repay')}</Button>
          <Button variant="danger" onClick={() => setFc(true)}>{t('loan.foreclose')}</Button>
        </>}
      />
      {p.overdueAmount !== '0.00' && <div className="mb-4"><Notice kind="warn">{t('loan.overdueNotice', { amount: inr(p.overdueAmount) })}</Notice></div>}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('loan.principal')} value={inr(x.principal)} sub={`${t('loan.fee')} ${inr(x.processing_fee)}`} />
        <Stat label={t('loan.emi')} value={inr(x.emi_amount)} sub={`${x.tenure_months} ${t('c.months')}`} />
        <Stat label={t('loan.outstanding')} value={inr(p.outstandingPrincipal)} />
        <Stat label={t('loan.dueNow')} value={inr(p.totalDueNow)} sub={`${t('fd.interest')} ${inr(p.interestDue)} · ${t('rd.penalty')} ${inr(p.penaltyDue)}`} />
        <Stat label={t('loan.nextDue')} value={p.nextDue ? date(p.nextDue.due_date) : '—'} sub={p.nextDue ? inr(p.nextDue.emi_amount) : undefined} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'schedule', label: t('loan.schedule') }, { id: 'repayments', label: `${t('loan.repayments')} (${x.repayments.length})` }]} />
      {tab === 'schedule' ? (
        <Card>
          <DataTable dense rows={p.rows} cols={[
            { key: 'n', header: '#', render: (r) => r.installment_no },
            { key: 'd', header: t('rd.due'), render: (r) => date(r.due_date) },
            { key: 'e', header: t('loan.emi'), align: 'right', render: (r) => inr(r.emi_amount) },
            { key: 'p', header: t('loan.principal'), align: 'right', render: (r) => inr(r.principal_component) },
            { key: 'i', header: t('fd.interest'), align: 'right', render: (r) => inr(r.interest_component) },
            { key: 'pp', header: t('loan.paidPrincipal'), align: 'right', render: (r) => inr(r.paid_principal) },
            { key: 'pi', header: t('loan.paidInterest'), align: 'right', render: (r) => inr(r.paid_interest) },
            { key: 'pen', header: t('rd.penalty'), align: 'right', render: (r) => (r.penalty !== '0.00' ? <span className="text-red-700">{inr(r.penalty)}</span> : '—') },
            { key: 'od', header: t('loan.daysOverdue'), align: 'right', render: (r) => r.daysOverdue || '—' },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.daysOverdue > 0 && r.status !== 'PAID' ? 'OVERDUE' : r.status} /> },
          ]} />
        </Card>
      ) : (
        <Card>
          <DataTable dense rows={x.repayments} cols={[
            { key: 'd', header: t('c.date'), render: (r) => date(r.paid_on) },
            { key: 'a', header: t('c.amount'), align: 'right', render: (r) => inr(r.amount) },
            { key: 'p', header: t('loan.principal'), align: 'right', render: (r) => inr(r.principal_component) },
            { key: 'i', header: t('fd.interest'), align: 'right', render: (r) => inr(r.interest_component) },
            { key: 'pen', header: t('rd.penalty'), align: 'right', render: (r) => inr(r.penalty_component) },
            { key: 'ch', header: t('loan.charges'), align: 'right', render: (r) => inr(r.charges_component) },
            { key: 't', header: t('c.txnNo'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/transactions/${r.transaction_id}`}>#{r.transaction_id}</Link> },
          ]} />
        </Card>
      )}
      <Repay open={repay} onClose={() => setRepay(false)} loan={x} />
      <Foreclose open={fc} onClose={() => setFc(false)} loan={x} />
    </div>
  );
}

function Repay({ open, onClose, loan }: { open: boolean; onClose: () => void; loan: any }) {
  const { t } = useI18n();
  const p = loan.position;
  const [amount, setAmount] = useState(p.totalDueNow !== '0.00' ? p.totalDueNow : loan.emi_amount);
  const [mode, setMode] = useState('CASH');
  const [sav, setSav] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const [receipt, setReceipt] = useState<number | null>(null);
  const m = useAction(() => api.post(`/loans/${loan.id}/repay`, { amount, mode, savingsAccountId: mode === 'SAVINGS_TRANSFER' ? Number(sav) : undefined, idempotencyKey: key }), {
    success: t('loan.repaid'), silentError: true, onDone: (r: any) => { setKey(newIdempotencyKey()); onClose(); const id = r?.txn?.id ?? r?.transaction?.id ?? r?.id; if (id) setReceipt(id); },
  });
  return (
    <>
      <Modal open={open} onClose={onClose} title={t('loan.repay')}>
        <div className="space-y-3">
          <KV cols={2} items={[[t('loan.dueNow'), inr(p.totalDueNow)], [t('loan.maxPayable'), inr(p.maxPayable)]]} />
          <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} hint={t('loan.allocation')} />
          <ModeSelect value={mode} onChange={setMode} />
          {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={loan.account.customer_id} category="SAVINGS" value={sav} onChange={setSav} label={t('fd.fundingAccount')} required />}
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!isMoney(amount) || (mode === 'SAVINGS_TRANSFER' && !sav)} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
        </div>
      </Modal>
      <ReceiptModal txnId={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}

function Foreclose({ open, onClose, loan }: { open: boolean; onClose: () => void; loan: any }) {
  const { t } = useI18n();
  const fq = loan.foreclosureQuote;
  const [mode, setMode] = useState('CASH');
  const [sav, setSav] = useState('');
  const [key] = useState(newIdempotencyKey);
  const m = useAction(() => api.post(`/loans/${loan.id}/foreclose`, { mode, savingsAccountId: mode === 'SAVINGS_TRANSFER' ? Number(sav) : undefined, idempotencyKey: key, confirmTotal: fq.total }), { success: t('loan.foreclosed'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={t('loan.foreclose')}>
      {!fq ? <Notice>{t('c.noData')}</Notice> : (
        <div className="space-y-3">
          <KV cols={2} items={[
            [t('loan.outstanding'), inr(fq.outstandingPrincipal)], [t('loan.interestDue'), inr(fq.interestDue)], [t('loan.accrued'), inr(fq.accruedInterest)],
            [t('rd.penalty'), inr(fq.penalty)], [t('loan.foreclosureCharge'), inr(fq.foreclosureCharge)], [t('c.total'), <span className="text-lg">{inr(fq.total)}</span>],
          ]} />
          <p className="text-xs text-slate-500">{t('loan.quoteChangeNote')}</p>
          <ModeSelect value={mode} onChange={setMode} />
          {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={loan.account.customer_id} category="SAVINGS" value={sav} onChange={setSav} label={t('fd.fundingAccount')} required />}
          {m.error ? <ErrorBox error={m.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button variant="danger" loading={m.isPending} disabled={mode === 'SAVINGS_TRANSFER' && !sav} onClick={() => m.mutate()}>{t('loan.foreclose')}</Button></div>
        </div>
      )}
    </Modal>
  );
}
