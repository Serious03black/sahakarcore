import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, FileUp, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr, MONEY_RE } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs, useToast } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, CommentModal, CustomerPicker, type CustomerLite } from '@/components/domain';

const ID_TYPES = ['AADHAAR', 'PAN', 'VOTER_ID', 'PASSPORT', 'DRIVING_LICENSE'] as const;
const DOC_TYPES = ['PHOTO', 'SIGNATURE', 'ID_PROOF', 'ADDRESS_PROOF', 'INCOME_PROOF', 'OTHER'] as const;

export function CustomersPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const { f, set, effective } = useFilters({ search: '', kycStatus: '', status: '' });
  const list = useList<any>('/customers', effective);
  return (
    <div>
      <PageHeader title={t('nav.customers')} actions={can('customers.create') && <Button onClick={() => nav('/customers/new')}><Plus className="h-4 w-4" />{t('cust.new')}</Button>} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} placeholder={t('cust.searchHint')} />
          <Select className="w-40" value={f.kycStatus} onChange={(e) => set('kycStatus', e.target.value)}>
            <option value="">KYC: {t('c.all')}</option>
            {['PENDING', 'VERIFIED', 'REJECTED'].map((s) => <option key={s} value={s}>KYC: {t(`s.${s}`)}</option>)}
          </Select>
          <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('c.status')}: {t('c.all')}</option>
            {['ACTIVE', 'INACTIVE', 'BLOCKED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
          </Select>
        </FilterBar>
        <DataTable
          {...list}
          error={list.error}
          loading={list.isFetching}
          onPage={list.setPage}
          onRowClick={(r) => nav(`/customers/${r.id}`)}
          cols={[
            { key: 'customer_no', header: t('c.customerNo'), className: 'font-mono text-xs' },
            { key: 'full_name', header: t('c.name'), className: 'font-medium' },
            { key: 'mobile', header: t('c.mobile') },
            { key: 'kyc', header: 'KYC', render: (r) => <StatusBadge status={r.kyc_status} /> },
            { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'acc', header: t('c.accounts'), align: 'right', render: (r) => r._count?.accounts ?? 0 },
            { key: 'created', header: t('c.created'), render: (r) => date(r.created_at) },
          ]}
        />
      </Card>
    </div>
  );
}

const custSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
  mobile: z.string().regex(/^\d{10}$/),
  email: z.string().email().or(z.literal('')),
  occupation: z.string().max(80),
  annualIncome: z.string().refine((v) => v === '' || MONEY_RE.test(v)),
  branchId: z.string(),
  accountTypeCode: z.enum(['SAVINGS', 'CURRENT']),
  referralCode: z.string().trim().regex(/^([A-Za-z0-9]{6,12})?$/),
  address: z.object({
    addressType: z.enum(['PERMANENT', 'CURRENT', 'OFFICE']),
    line1: z.string().trim().min(3).max(160),
    line2: z.string().max(160),
    city: z.string().trim().min(2).max(80),
    district: z.string().max(80),
    state: z.string().trim().min(2).max(80),
    pincode: z.string().regex(/^\d{6}$/),
  }),
  kyc: z.array(z.object({ idType: z.enum(ID_TYPES), idNumber: z.string().trim().min(5).max(30) })).max(4),
  addNominee: z.boolean(),
  nominee: z.object({ fullName: z.string(), relationship: z.string(), dateOfBirth: z.string(), sharePercent: z.string(), guardianName: z.string() }),
}).superRefine((v, ctx) => {
  if (v.addNominee) {
    if (v.nominee.fullName.trim().length < 2) ctx.addIssue({ code: 'custom', path: ['nominee', 'fullName'], message: 'required' });
    if (v.nominee.relationship.trim().length < 2) ctx.addIssue({ code: 'custom', path: ['nominee', 'relationship'], message: 'required' });
  }
});
type CustForm = z.infer<typeof custSchema>;
const opt = (s: string) => (s.trim() === '' ? undefined : s.trim());

export function CustomerNewPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const branches = useGet<any[]>('/settings/branches');
  const [err, setErr] = useState<unknown>(null);
  const { register, handleSubmit, control, watch, formState: { errors, isSubmitting } } = useForm<CustForm>({
    resolver: zodResolver(custSchema),
    defaultValues: {
      fullName: '', dateOfBirth: '', gender: 'MALE', mobile: '', email: '', occupation: '', annualIncome: '', branchId: '', accountTypeCode: 'SAVINGS', referralCode: '',
      address: { addressType: 'PERMANENT', line1: '', line2: '', city: '', district: '', state: 'Maharashtra', pincode: '' },
      kyc: [{ idType: 'AADHAAR', idNumber: '' }],
      addNominee: false,
      nominee: { fullName: '', relationship: '', dateOfBirth: '', sharePercent: '100', guardianName: '' },
    },
  });
  const kyc = useFieldArray({ control, name: 'kyc' });
  const e = (m?: { message?: string }) => (m ? t('c.invalid') : undefined);
  const submit = handleSubmit(async (v) => {
    setErr(null);
    try {
      const body = {
        fullName: v.fullName, dateOfBirth: v.dateOfBirth, gender: v.gender, mobile: v.mobile, email: opt(v.email), occupation: opt(v.occupation),
        annualIncome: opt(v.annualIncome), branchId: v.branchId ? Number(v.branchId) : undefined,
        accountTypeCode: v.accountTypeCode,
        referralCode: opt(v.referralCode)?.toUpperCase(),
        address: { ...v.address, line2: opt(v.address.line2), district: opt(v.address.district) },
        kyc: v.kyc.filter((k) => k.idNumber.trim()),
        nominee: v.addNominee ? { fullName: v.nominee.fullName, relationship: v.nominee.relationship, dateOfBirth: opt(v.nominee.dateOfBirth), sharePercent: Number(v.nominee.sharePercent || 100), guardianName: opt(v.nominee.guardianName) } : undefined,
      };
      const c = await api.post('/customers', body);
      nav(`/customers/${c.id}`);
    } catch (x) { setErr(x); }
  });
  return (
    <div>
      <BackLink to="/customers" />
      <PageHeader title={t('cust.new')} subtitle={t('cust.newHelp')} />
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Card title={t('cust.accountType')}>
          <div className="grid gap-3 sm:grid-cols-2">
            {([
              { value: 'SAVINGS', label: t('p.SAVINGS') },
              { value: 'CURRENT', label: t('p.CURRENT') },
            ] as const).map((optItem) => {
              const selected = watch('accountTypeCode') === optItem.value;
              return (
                <label
                  key={optItem.value}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition ${selected ? 'border-brand-600 bg-brand-50/50 font-medium text-brand-900' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <input type="radio" value={optItem.value} {...register('accountTypeCode')} className="accent-brand-600" />
                  <span>{optItem.label}</span>
                </label>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('cust.accountTypeHint')}</p>
        </Card>
        <Card title={t('cust.personal')}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('c.name')} required error={e(errors.fullName)}><Input {...register('fullName')} /></Field>
            <Field label={t('cust.dob')} required error={e(errors.dateOfBirth)}><Input type="date" {...register('dateOfBirth')} /></Field>
            <Field label={t('cust.gender')} required><Select {...register('gender')}>{['MALE', 'FEMALE', 'OTHER'].map((g) => <option key={g} value={g}>{t(`gender.${g}`)}</option>)}</Select></Field>
            <Field label={t('c.mobile')} required error={e(errors.mobile)} hint="10 digits"><Input inputMode="numeric" maxLength={10} {...register('mobile')} /></Field>
            <Field label={t('c.email')} error={e(errors.email)}><Input type="email" {...register('email')} /></Field>
            <Field label={t('cust.occupation')}><Input {...register('occupation')} /></Field>
            <Field label={t('cust.annualIncome')} error={e(errors.annualIncome)}><Input inputMode="decimal" {...register('annualIncome')} /></Field>
            <Field label={t('cust.branch')}>
              <Select {...register('branchId')}>
                <option value="">{t('cust.myBranch')}</option>
                {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
              </Select>
            </Field>
            {can('referrals.manage') && (
              <Field label={t('ref.referredByCode')} hint={t('ref.referredByHint')} error={e(errors.referralCode)}>
                <Input className="uppercase" maxLength={12} autoComplete="off" {...register('referralCode')} />
              </Field>
            )}
          </div>
        </Card>
        <Card title={t('cust.address')}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('c.type')}><Select {...register('address.addressType')}>{['PERMANENT', 'CURRENT', 'OFFICE'].map((a) => <option key={a} value={a}>{t(`addr.${a}`)}</option>)}</Select></Field>
            <Field label={t('cust.line1')} required error={e(errors.address?.line1)} className="lg:col-span-2"><Input {...register('address.line1')} /></Field>
            <Field label={t('cust.line2')} className="lg:col-span-3"><Input {...register('address.line2')} /></Field>
            <Field label={t('cust.city')} required error={e(errors.address?.city)}><Input {...register('address.city')} /></Field>
            <Field label={t('cust.district')}><Input {...register('address.district')} /></Field>
            <Field label={t('cust.state')} required error={e(errors.address?.state)}><Input {...register('address.state')} /></Field>
            <Field label={t('cust.pincode')} required error={e(errors.address?.pincode)}><Input inputMode="numeric" maxLength={6} {...register('address.pincode')} /></Field>
          </div>
        </Card>
        <Card title="KYC" actions={kyc.fields.length < 4 && <Button type="button" size="sm" variant="secondary" onClick={() => kyc.append({ idType: 'PAN', idNumber: '' })}><Plus className="h-3.5 w-3.5" />{t('kyc.add')}</Button>}>
          <Notice>{t('kyc.storageNote')}</Notice>
          <div className="mt-3 space-y-3">
            {kyc.fields.map((fl, i) => (
              <div key={fl.id} className="grid items-end gap-3 sm:grid-cols-[180px_1fr_auto]">
                <Field label={t('kyc.idType')}><Select {...register(`kyc.${i}.idType`)}>{ID_TYPES.map((x) => <option key={x} value={x}>{t(`id.${x}`)}</option>)}</Select></Field>
                <Field label={t('kyc.idNumber')} error={e(errors.kyc?.[i]?.idNumber)}><Input autoComplete="off" {...register(`kyc.${i}.idNumber`)} /></Field>
                <Button type="button" variant="ghost" onClick={() => kyc.remove(i)} aria-label="remove"><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
        </Card>
        <Card title={<label className="flex items-center gap-2"><input type="checkbox" {...register('addNominee')} /> {t('cust.addNominee')}</label>}>
          {watch('addNominee') ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label={t('c.name')} required error={e(errors.nominee?.fullName)}><Input {...register('nominee.fullName')} /></Field>
              <Field label={t('nom.relationship')} required error={e(errors.nominee?.relationship)}><Input {...register('nominee.relationship')} /></Field>
              <Field label={t('cust.dob')}><Input type="date" {...register('nominee.dateOfBirth')} /></Field>
              <Field label={t('nom.share')}><Input type="number" min={1} max={100} {...register('nominee.sharePercent')} /></Field>
              <Field label={t('nom.guardian')} hint={t('nom.guardianHint')}><Input {...register('nominee.guardianName')} /></Field>
            </div>
          ) : <p className="text-sm text-slate-500">{t('cust.nomineeLater')}</p>}
        </Card>
        {err ? <ErrorBox error={err} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => nav('/customers')}>{t('c.cancel')}</Button>
          <Button loading={isSubmitting}>{t('cust.register')}</Button>
        </div>
      </form>
    </div>
  );
}

export function CustomerDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const [tab, setTab] = useState<'overview' | 'kyc' | 'docs' | 'accounts' | 'nominees' | 'family'>('overview');
  const [edit, setEdit] = useState(false);
  const c = useGet<any>(`/customers/${id}`);
  if (c.isLoading) return <Spinner />;
  if (c.error) return <ErrorBox error={c.error} />;
  const x = c.data;
  return (
    <div>
      <BackLink to="/customers" />
      <PageHeader
        title={<span className="flex items-center gap-3">{x.full_name} <StatusBadge status={x.status} /></span>}
        subtitle={`${x.customer_no} · ${x.branch?.name} · KYC: ${t(`s.${x.kyc_status}`)}`}
        actions={<>
          {can('customers.update') && <Button variant="secondary" onClick={() => setEdit(true)}>{t('c.edit')}</Button>}
          {can('applications.create') && <Link to={`/applications/new?customerId=${x.id}`}><Button>{t('app.new')}</Button></Link>}
          {can('loans.create') && <Link to={`/loan-applications/new?customerId=${x.id}`}><Button variant="secondary">{t('loan.newApp')}</Button></Link>}
        </>}
      />
      {x.kyc_status !== 'VERIFIED' && <div className="mb-4"><Notice kind="warn">{t('kyc.pendingNotice')}</Notice></div>}
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'overview', label: t('cust.overview') },
        { id: 'kyc', label: `KYC (${x.kyc_records.length})` },
        { id: 'docs', label: `${t('cust.documents')} (${x.documents.length})` },
        { id: 'accounts', label: `${t('c.accounts')} (${x.accounts?.length ?? 0})` },
        { id: 'nominees', label: `${t('cust.nominees')} (${x.nominees.length})` },
        { id: 'family', label: `${t('cust.family')} (${x.family_members.length})` },
      ]} />
      {tab === 'overview' && (
        <div className="space-y-5">
          <Card title={t('cust.personal')}>
            <KV items={[
              [t('cust.dob'), date(x.date_of_birth)], [t('cust.gender'), t(`gender.${x.gender}`)], [t('c.mobile'), x.mobile], [t('c.email'), x.email],
              [t('cust.occupation'), x.occupation], [t('cust.annualIncome'), x.annual_income ? inr(x.annual_income) : null],
              [t('cust.portalUser'), x.user ? `${x.user.username} · ${t(`s.${x.user.status}`)}` : t('cust.noPortal')], [t('cust.lastLogin'), dateTime(x.user?.last_login_at)], [t('c.created'), dateTime(x.created_at)],
            ]} />
          </Card>
          <AddressesCard customer={x} />
          {x.referral && <ReferralCard customer={x} />}
          <Card title={t('nav.applications')}>
            <DataTable dense rows={x.applications ?? []} cols={[
              { key: 'no', header: t('c.no'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/applications/${r.id}`}>{r.application_no}</Link> },
              { key: 'p', header: t('c.product'), render: (r) => tn(r.account_type) },
              { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
              { key: 'd', header: t('c.date'), render: (r) => date(r.created_at) },
            ]} />
          </Card>
        </div>
      )}
      {tab === 'kyc' && <KycTab customer={x} />}
      {tab === 'docs' && <DocsTab customer={x} />}
      {tab === 'accounts' && (
        <Card>
          <DataTable rows={x.accounts ?? []} cols={[
            { key: 'no', header: t('c.accountNo'), render: (r) => <Link className="font-mono text-brand-700 hover:underline" to={`/accounts/${r.id}`}>{r.account_no}</Link> },
            { key: 'p', header: t('c.product'), render: (r) => tn(r.account_type) },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'o', header: t('acc.openedOn'), render: (r) => date(r.opened_on) },
            { key: 'b', header: t('c.balance'), align: 'right', render: (r) => inr(r.balance?.ledger_balance ?? '0') },
          ]} />
        </Card>
      )}
      {tab === 'nominees' && <NomineesTab customer={x} />}
      {tab === 'family' && <FamilyTab customer={x} />}
      <EditCustomer open={edit} onClose={() => setEdit(false)} customer={x} />
    </div>
  );
}

function EditCustomer({ open, onClose, customer }: { open: boolean; onClose: () => void; customer: any }) {
  const { t } = useI18n();
  const [v, setV] = useState({ fullName: customer.full_name, mobile: customer.mobile, email: customer.email ?? '', occupation: customer.occupation ?? '', annualIncome: customer.annual_income ?? '' });
  const m = useAction(() => api.patch(`/customers/${customer.id}`, { fullName: v.fullName, mobile: v.mobile, email: opt(v.email) ?? '', occupation: opt(v.occupation), annualIncome: opt(String(v.annualIncome)) }), { success: t('c.saved'), onDone: onClose });
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title={t('c.edit')}>
      <div className="space-y-3">
        <Field label={t('c.name')}><Input value={v.fullName} onChange={s('fullName')} /></Field>
        <Field label={t('c.mobile')}><Input value={v.mobile} onChange={s('mobile')} maxLength={10} /></Field>
        <Field label={t('c.email')}><Input value={v.email} onChange={s('email')} /></Field>
        <Field label={t('cust.occupation')}><Input value={v.occupation} onChange={s('occupation')} /></Field>
        <Field label={t('cust.annualIncome')}><Input value={v.annualIncome} onChange={s('annualIncome')} inputMode="decimal" /></Field>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

function AddressesCard({ customer }: { customer: any }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [a, setA] = useState({ addressType: 'CURRENT', line1: '', line2: '', city: '', district: '', state: 'Maharashtra', pincode: '', isPrimary: false });
  const m = useAction(() => api.post(`/customers/${customer.id}/addresses`, { ...a, line2: opt(a.line2), district: opt(a.district) }), { success: t('c.saved'), onDone: () => setOpen(false) });
  const s = (k: keyof typeof a) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setA({ ...a, [k]: e.target.value });
  return (
    <Card title={t('cust.addresses')} actions={can('customers.update') && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />{t('c.new')}</Button>}>
      <ul className="space-y-2 text-sm">
        {customer.addresses.map((ad: any) => (
          <li key={ad.id}><span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs">{t(`addr.${ad.address_type}`)}{ad.is_primary ? ' ★' : ''}</span>{[ad.line1, ad.line2, ad.city, ad.district, ad.state, ad.pincode].filter(Boolean).join(', ')}</li>
        ))}
      </ul>
      <Modal open={open} onClose={() => setOpen(false)} title={t('cust.addAddress')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('c.type')}><Select value={a.addressType} onChange={s('addressType')}>{['PERMANENT', 'CURRENT', 'OFFICE'].map((x) => <option key={x} value={x}>{t(`addr.${x}`)}</option>)}</Select></Field>
          <Field label={t('cust.pincode')} required><Input value={a.pincode} onChange={s('pincode')} maxLength={6} /></Field>
          <Field label={t('cust.line1')} required className="sm:col-span-2"><Input value={a.line1} onChange={s('line1')} /></Field>
          <Field label={t('cust.line2')} className="sm:col-span-2"><Input value={a.line2} onChange={s('line2')} /></Field>
          <Field label={t('cust.city')} required><Input value={a.city} onChange={s('city')} /></Field>
          <Field label={t('cust.district')}><Input value={a.district} onChange={s('district')} /></Field>
          <Field label={t('cust.state')} required><Input value={a.state} onChange={s('state')} /></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={a.isPrimary} onChange={(e) => setA({ ...a, isPrimary: e.target.checked })} />{t('cust.primary')}</label>
        </div>
        {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
        <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </Modal>
    </Card>
  );
}

function KycTab({ customer }: { customer: any }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [add, setAdd] = useState({ idType: 'PAN', idNumber: '' });
  const [verify, setVerify] = useState<{ id: number; status: 'VERIFIED' | 'REJECTED' } | null>(null);
  const addM = useAction(() => api.post(`/customers/${customer.id}/kyc`, add), { success: t('c.saved'), onDone: () => setAdd({ ...add, idNumber: '' }) });
  const verM = useAction((remarks: string) => api.post(`/kyc/${verify!.id}/verify`, { status: verify!.status, remarks: remarks || undefined }), { success: t('c.saved'), onDone: () => setVerify(null), silentError: true });
  return (
    <div className="space-y-5">
      <Card title={t('kyc.records')}>
        <DataTable rows={customer.kyc_records} cols={[
          { key: 'type', header: t('kyc.idType'), render: (r) => t(`id.${r.id_type}`) },
          { key: 'no', header: t('kyc.idNumber'), render: (r) => <span className="font-mono">•••• {r.id_number_last4}</span> },
          { key: 'status', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'v', header: t('kyc.verifiedAt'), render: (r) => dateTime(r.verified_at) },
          { key: 'rem', header: t('c.remarks'), render: (r) => r.remarks ?? '—' },
          { key: 'a', header: '', render: (r) => can('kyc.verify') && r.status === 'PENDING' && (
            <div className="flex gap-1">
              <Button size="sm" variant="success" onClick={() => setVerify({ id: r.id, status: 'VERIFIED' })}>{t('kyc.verify')}</Button>
              <Button size="sm" variant="danger" onClick={() => setVerify({ id: r.id, status: 'REJECTED' })}>{t('act.REJECT')}</Button>
            </div>
          ) },
        ]} />
        <p className="mt-3 text-xs text-slate-500">{t('kyc.maskNote')}</p>
      </Card>
      {can('kyc.manage') && (
        <Card title={t('kyc.add')}>
          <div className="grid items-end gap-3 sm:grid-cols-[180px_1fr_auto]">
            <Field label={t('kyc.idType')}><Select value={add.idType} onChange={(e) => setAdd({ ...add, idType: e.target.value })}>{ID_TYPES.map((x) => <option key={x} value={x}>{t(`id.${x}`)}</option>)}</Select></Field>
            <Field label={t('kyc.idNumber')}><Input autoComplete="off" value={add.idNumber} onChange={(e) => setAdd({ ...add, idNumber: e.target.value })} /></Field>
            <Button loading={addM.isPending} disabled={add.idNumber.trim().length < 5} onClick={() => addM.mutate()}>{t('c.save')}</Button>
          </div>
        </Card>
      )}
      <CommentModal
        open={!!verify}
        title={verify?.status === 'VERIFIED' ? t('kyc.verify') : t('kyc.reject')}
        variant={verify?.status === 'VERIFIED' ? 'success' : 'danger'}
        required={verify?.status === 'REJECTED'}
        label={t('c.remarks')}
        onClose={() => setVerify(null)}
        busy={verM.isPending}
        error={verM.error}
        onSubmit={(c) => verM.mutate(c)}
      >
        <Notice>{t('kyc.verifyNote')}</Notice>
      </CommentModal>
    </div>
  );
}

function DocsTab({ customer }: { customer: any }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [docType, setDocType] = useState<string>('ID_PROOF');
  const [kycId, setKycId] = useState('');
  const [del, setDel] = useState<number | null>(null);
  const up = useAction(() => {
    const fd = new FormData();
    fd.append('docType', docType);
    if (kycId) fd.append('kycId', kycId);
    fd.append('file', file!);
    return api.upload(`/customers/${customer.id}/documents`, fd);
  }, { success: t('doc.uploaded'), onDone: () => setFile(null) });
  const delM = useAction(() => api.del(`/documents/${del}`), { success: t('c.saved'), onDone: () => setDel(null), silentError: true });
  const toast = useToast();
  return (
    <div className="space-y-5">
      <Card title={t('cust.documents')}>
        <div className="mb-3 flex flex-wrap gap-2 text-xs">
          {(['PHOTO', 'ID_PROOF'] as const).map((dt) => {
            const okDoc = customer.documents?.some((d: any) => d.doc_type === dt);
            return (
              <span key={dt} className={`rounded-full px-2.5 py-0.5 font-medium ${okDoc ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20' : 'bg-amber-50 text-amber-800 ring-1 ring-amber-600/20'}`}>
                {okDoc ? '✓' : '✗'} {t(`doc.${dt}`)}
              </span>
            );
          })}
        </div>
        <DataTable rows={customer.documents} cols={[
          { key: 't', header: t('c.type'), render: (r) => t(`doc.${r.doc_type}`) },
          { key: 'n', header: t('doc.file'), render: (r) => r.original_name },
          { key: 's', header: t('doc.size'), align: 'right', render: (r) => `${Math.ceil(r.size_bytes / 1024)} KB` },
          { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
          { key: 'a', header: '', render: (r) => (
            <div className="flex gap-1">
              {can('documents.read') && <Button size="sm" variant="secondary" onClick={() => api.download(`/documents/${r.id}/download`, r.original_name).catch(toast.err)}><Download className="h-3.5 w-3.5" /></Button>}
              {can('documents.upload', 'kyc.verify') && <Button size="sm" variant="ghost" onClick={() => setDel(r.id)}><Trash2 className="h-3.5 w-3.5" /></Button>}
            </div>
          ) },
        ]} />
        <p className="mt-3 text-xs text-slate-500">{t('doc.encryptedNote')}</p>
      </Card>
      {can('documents.upload') && (
        <Card title={t('doc.upload')}>
          <div className="grid items-end gap-3 sm:grid-cols-4">
            <Field label={t('c.type')}><Select value={docType} onChange={(e) => setDocType(e.target.value)}>{DOC_TYPES.map((d) => <option key={d} value={d}>{t(`doc.${d}`)}</option>)}</Select></Field>
            <Field label={t('doc.linkKyc')}>
              <Select value={kycId} onChange={(e) => setKycId(e.target.value)}>
                <option value="">—</option>
                {customer.kyc_records.map((k: any) => <option key={k.id} value={k.id}>{t(`id.${k.id_type}`)} •••• {k.id_number_last4}</option>)}
              </Select>
            </Field>
            <Field label={t('doc.file')} hint={t('doc.allowed')}><Input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <Button loading={up.isPending} disabled={!file} onClick={() => up.mutate()}><FileUp className="h-4 w-4" />{t('doc.upload')}</Button>
          </div>
        </Card>
      )}
      <CommentModal open={del !== null} title={t('doc.delete')} variant="danger" label={t('c.remarks')} onClose={() => setDel(null)} busy={delM.isPending} error={delM.error} onSubmit={() => delM.mutate()} />
    </div>
  );
}

function NomineesTab({ customer }: { customer: any }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [n, setN] = useState({ fullName: '', relationship: '', dateOfBirth: '', sharePercent: '100', guardianName: '', address: '', accountId: '' });
  const m = useAction(() => api.post(`/customers/${customer.id}/nominees`, {
    fullName: n.fullName, relationship: n.relationship, dateOfBirth: opt(n.dateOfBirth), sharePercent: Number(n.sharePercent || 100), guardianName: opt(n.guardianName), address: opt(n.address), accountId: n.accountId ? Number(n.accountId) : undefined,
  }), { success: t('c.saved'), onDone: () => setOpen(false) });
  const s = (k: keyof typeof n) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setN({ ...n, [k]: e.target.value });
  return (
    <Card title={t('cust.nominees')} actions={can('customers.update') && <Button size="sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />{t('c.new')}</Button>}>
      <DataTable rows={customer.nominees} cols={[
        { key: 'n', header: t('c.name'), render: (r) => r.full_name },
        { key: 'r', header: t('nom.relationship'), render: (r) => r.relationship },
        { key: 'd', header: t('cust.dob'), render: (r) => date(r.date_of_birth) },
        { key: 's', header: t('nom.share'), align: 'right', render: (r) => `${r.share_percent}%` },
        { key: 'g', header: t('nom.guardian'), render: (r) => r.guardian_name ?? '—' },
        { key: 'a', header: t('c.account'), render: (r) => customer.accounts?.find((a: any) => a.id === r.account_id)?.account_no ?? t('nom.allAccounts') },
      ]} />
      <Modal open={open} onClose={() => setOpen(false)} title={t('cust.addNominee')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('c.name')} required><Input value={n.fullName} onChange={s('fullName')} /></Field>
          <Field label={t('nom.relationship')} required><Input value={n.relationship} onChange={s('relationship')} /></Field>
          <Field label={t('cust.dob')}><Input type="date" value={n.dateOfBirth} onChange={s('dateOfBirth')} /></Field>
          <Field label={t('nom.share')}><Input type="number" value={n.sharePercent} onChange={s('sharePercent')} /></Field>
          <Field label={t('nom.guardian')}><Input value={n.guardianName} onChange={s('guardianName')} /></Field>
          <Field label={t('c.account')}>
            <Select value={n.accountId} onChange={s('accountId')}>
              <option value="">{t('nom.allAccounts')}</option>
              {customer.accounts?.map((a: any) => <option key={a.id} value={a.id}>{a.account_no}</option>)}
            </Select>
          </Field>
          <Field label={t('cust.address')} className="sm:col-span-2"><Input value={n.address} onChange={s('address')} /></Field>
        </div>
        {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
        <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </Modal>
    </Card>
  );
}

function FamilyTab({ customer }: { customer: any }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [rel, setRel] = useState<CustomerLite | null>(null);
  const [relationship, setRelationship] = useState('');
  const m = useAction(() => api.post(`/customers/${customer.id}/family`, { relatedCustomerId: rel!.id, relationship }), { success: t('c.saved'), onDone: () => { setRel(null); setRelationship(''); } });
  return (
    <div className="space-y-5">
      <Card title={t('cust.family')}>
        <DataTable rows={customer.family_members} cols={[
          { key: 'n', header: t('c.name'), render: (r) => <Link className="text-brand-700 hover:underline" to={`/customers/${r.related_customer.id}`}>{r.related_customer.full_name}</Link> },
          { key: 'c', header: t('c.customerNo'), render: (r) => r.related_customer.customer_no },
          { key: 'r', header: t('nom.relationship'), render: (r) => r.relationship },
        ]} />
      </Card>
      {can('customers.update') && (
        <Card title={t('cust.linkFamily')}>
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_200px_auto]">
            <Field label={t('c.customer')}><CustomerPicker value={rel} onChange={setRel} /></Field>
            <Field label={t('nom.relationship')}><Input value={relationship} onChange={(e) => setRelationship(e.target.value)} /></Field>
            <Button loading={m.isPending} disabled={!rel || relationship.trim().length < 2 || rel.id === customer.id} onClick={() => m.mutate()}>{t('c.save')}</Button>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Staff-only referral details. Returned by the API only to staff holding referrals.read. */
function ReferralCard({ customer: x }: { customer: any }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const r = x.referral;
  const link = useAction(() => api.post(`/customers/${x.id}/referrer`, { referralCode: code.trim().toUpperCase() }), { success: t('ref.linked'), silentError: true, onDone: () => { setOpen(false); setCode(''); } });
  return (
    <Card
      title={t('ref.title')}
      actions={!r.referredBy && can('referrals.manage') && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('ref.linkReferrer')}</Button>}
    >
      <KV items={[
        [t('ref.code'), r.code ? <span className="font-mono">{r.code}</span> : '—'],
        [t('ref.referredBy'), r.referredBy ? <Link className="text-brand-700 hover:underline" to={`/customers/${r.referredBy.id}`}>{r.referredBy.full_name} ({r.referredBy.customer_no})</Link> : '—'],
        [t('ref.referredAt'), r.referredAt ? dateTime(r.referredAt) : '—'],
        [t('ref.referredCount'), r.referredCount],
        [t('ref.commissionEarned'), inr(r.commissionEarned)],
      ]} />
      {can('referrals.read') && r.referredCount > 0 && <Link className="mt-3 inline-block text-sm text-brand-700 hover:underline" to={`/referrals?referrerId=${x.id}`}>{t('ref.viewCommissions')}</Link>}
      <Modal open={open} onClose={() => setOpen(false)} title={t('ref.linkReferrer')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t('ref.linkHelp')}</p>
          <Field label={t('ref.referredByCode')} required><Input className="uppercase" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} autoFocus /></Field>
          {link.error ? <ErrorBox error={link.error} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>{t('c.cancel')}</Button>
            <Button loading={link.isPending} disabled={!/^[A-Za-z0-9]{6,12}$/.test(code.trim())} onClick={() => link.mutate()}>{t('c.save')}</Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
