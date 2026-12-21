import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, FileUp, Landmark, ShieldCheck, Trash2, User } from 'lucide-react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Notice, PageHeader, Select, Spinner, StatusBadge } from '@/components/ui';
import { BackLink } from '@/components/domain';

const ID_TYPES = ['AADHAAR', 'PAN', 'VOTER_ID', 'PASSPORT', 'DRIVING_LICENSE'] as const;
const DOC_TYPES = ['PHOTO', 'ID_PROOF', 'ADDRESS_PROOF', 'SIGNATURE', 'INCOME_PROOF', 'OTHER'] as const;
const REQUIRED_DOCS = ['PHOTO', 'ID_PROOF'] as const;

type Step = 'details' | 'kyc' | 'review';

/**
 * Self-service Account Opening Wizard for Savings & Current Accounts:
 *  1. Personal Details, Contact, Address & Account Type (Savings / Current)
 *  2. Upload KYC IDs (Aadhaar, PAN, etc.) and KYC Documents (Photo, ID Proof, Address Proof, Other)
 *  3. Save as Draft or Submit Application -> Manager Verification -> CEO Approval -> Account Created
 */
export function OpenAccountPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const profileQ = useGet<any>('/me/profile');
  const kycQ = useGet<any>('/me/kyc');
  const [step, setStep] = useState<Step>('details');
  const [accountType, setAccountType] = useState<'SAVINGS' | 'CURRENT'>('SAVINGS');
  const [form, setForm] = useState({
    fullName: '',
    dateOfBirth: '',
    gender: 'MALE',
    email: '',
    mobile: '',
    occupation: '',
    line1: '',
    line2: '',
    city: '',
    district: '',
    state: 'Maharashtra',
    pincode: '',
  });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (profileQ.data && !loaded) {
      const p = profileQ.data;
      const addr = p.addresses?.find((a: any) => a.is_primary) ?? p.addresses?.[0] ?? {};
      setForm({
        fullName: p.full_name ?? '',
        dateOfBirth: p.date_of_birth ? String(p.date_of_birth).slice(0, 10) : '',
        gender: p.gender ?? 'MALE',
        email: p.email ?? '',
        mobile: p.mobile ?? '',
        occupation: p.occupation ?? '',
        line1: addr.line1 ?? '',
        line2: addr.line2 ?? '',
        city: addr.city ?? '',
        district: addr.district ?? '',
        state: addr.state ?? 'Maharashtra',
        pincode: addr.pincode ?? '',
      });
      setLoaded(true);
    }
  }, [profileQ.data, loaded]);

  // KYC state
  const [idType, setIdType] = useState<(typeof ID_TYPES)[number]>('AADHAAR');
  const [idNumber, setIdNumber] = useState('');
  const [docType, setDocType] = useState<(typeof DOC_TYPES)[number]>('PHOTO');
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  void fileRef;

  const saveProfile = useAction(
    () =>
      api.put('/me/profile', {
        fullName: form.fullName.trim(),
        dateOfBirth: form.dateOfBirth || undefined,
        gender: form.gender,
        email: form.email.trim() || undefined,
        mobile: form.mobile.trim() || undefined,
        occupation: form.occupation.trim() || undefined,
        address: {
          line1: form.line1.trim(),
          line2: form.line2.trim() || undefined,
          city: form.city.trim(),
          district: form.district.trim() || undefined,
          state: form.state.trim() || 'Maharashtra',
          pincode: form.pincode.trim(),
        },
      }),
    { success: t('c.saved'), onDone: () => setStep('kyc') },
  );

  const addKycM = useAction(() => api.post('/me/kyc', { idType, idNumber: idNumber.trim() }), {
    success: t('c.saved'),
    onDone: () => {
      setIdNumber('');
      kycQ.refetch();
    },
  });

  const uploadM = useAction(
    () => {
      const fd = new FormData();
      fd.append('docType', docType);
      fd.append('file', file!);
      return api.upload('/me/documents', fd);
    },
    {
      success: t('open.docUploaded'),
      onDone: () => {
        setFile(null);
        setFileKey((k) => k + 1);
        kycQ.refetch();
      },
    },
  );

  const deleteDocM = useAction((docId: number) => api.del(`/me/documents/${docId}`), {
    success: t('c.saved'),
    onDone: () => kycQ.refetch(),
  });

  const submitApp = useAction(
    (submitNow: boolean) =>
      api.post('/me/applications', {
        accountTypeCode: accountType,
        fundingSource: 'NONE',
        submitNow,
      }),
    {
      success: (r: any) => (r?.status === 'DRAFT' ? t('open.draftSaved') : t('app.submitted')),
      onDone: (r: any) => nav(`/applications/${r.id}`),
    },
  );

  if (profileQ.error) return <ErrorBox error={profileQ.error} />;
  if (!profileQ.data || !kycQ.data) return <Spinner />;

  const kyc = kycQ.data;
  const docs: any[] = kyc.documents ?? [];
  const hasDoc = (dt: string) => docs.some((d) => d.doc_type === dt);
  const requiredComplete = REQUIRED_DOCS.every((dt) => hasDoc(dt));
  const detailsValid =
    form.fullName.trim().length >= 2 &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.dateOfBirth) &&
    /^\d{10}$/.test(form.mobile) &&
    form.line1.trim().length >= 3 &&
    form.city.trim().length >= 2 &&
    /^\d{6}$/.test(form.pincode);

  const s = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((x) => ({ ...x, [k]: e.target.value }));

  const steps: { id: Step; label: string; icon: typeof User }[] = [
    { id: 'details', label: t('open.stepDetails'), icon: User },
    { id: 'kyc', label: t('open.stepKyc'), icon: ShieldCheck },
    { id: 'review', label: t('open.stepReview'), icon: CheckCircle2 },
  ];

  return (
    <div className="space-y-4">
      <BackLink to="/" />
      <PageHeader title={t('open.title')} subtitle={t('open.subtitle')} />

      <div className="grid grid-cols-3 gap-2">
        {steps.map((st, idx) => {
          const active = step === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => setStep(st.id)}
              className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-xs font-medium ${
                active ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              <st.icon className="h-4 w-4" />
              <span className="truncate">{idx + 1}. {st.label}</span>
            </button>
          );
        })}
      </div>

      {step === 'details' && (
        <div className="space-y-4">
          <Card title={t('open.accountType')}>
            <div className="grid grid-cols-2 gap-3">
              {(['SAVINGS', 'CURRENT'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setAccountType(code)}
                  className={`flex flex-col items-start gap-1 rounded-xl border-2 p-3 text-left transition ${
                    accountType === code ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <Landmark className={`h-5 w-5 ${accountType === code ? 'text-brand-600' : 'text-slate-400'}`} />
                  <div className="text-sm font-semibold">{t(`p.${code}`)}</div>
                  <div className="text-[11px] text-slate-500">{t(`open.desc.${code}`)}</div>
                </button>
              ))}
            </div>
          </Card>

          <Card title={t('open.personalDetails')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('c.name')} required className="sm:col-span-2"><Input value={form.fullName} onChange={s('fullName')} /></Field>
              <Field label={t('cust.dob')} required><Input type="date" value={form.dateOfBirth} onChange={s('dateOfBirth')} /></Field>
              <Field label={t('cust.gender')} required>
                <Select value={form.gender} onChange={s('gender')}>
                  {['MALE', 'FEMALE', 'OTHER'].map((g) => <option key={g} value={g}>{t(`gender.${g}`)}</option>)}
                </Select>
              </Field>
              <Field label={t('c.mobile')} required><Input value={form.mobile} onChange={s('mobile')} maxLength={10} inputMode="numeric" /></Field>
              <Field label={t('c.email')}><Input type="email" value={form.email} onChange={s('email')} /></Field>
              <Field label={t('cust.occupation')} className="sm:col-span-2"><Input value={form.occupation} onChange={s('occupation')} /></Field>
            </div>
          </Card>

          <Card title={t('cust.addresses')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('open.line1')} required className="sm:col-span-2"><Input value={form.line1} onChange={s('line1')} /></Field>
              <Field label={t('open.line2')} className="sm:col-span-2"><Input value={form.line2} onChange={s('line2')} /></Field>
              <Field label={t('open.city')} required><Input value={form.city} onChange={s('city')} /></Field>
              <Field label={t('open.district')}><Input value={form.district} onChange={s('district')} /></Field>
              <Field label={t('open.state')} required><Input value={form.state} onChange={s('state')} /></Field>
              <Field label={t('open.pincode')} required><Input value={form.pincode} onChange={s('pincode')} maxLength={6} inputMode="numeric" /></Field>
            </div>
          </Card>

          {saveProfile.error ? <ErrorBox error={saveProfile.error} /> : null}
          <Button className="h-11 w-full" disabled={!detailsValid} loading={saveProfile.isPending} onClick={() => saveProfile.mutate()}>
            {t('open.saveContinue')}
          </Button>
        </div>
      )}

      {step === 'kyc' && (
        <div className="space-y-4">
          <Card title={t('open.requiredChecklist')}>
            <div className="flex flex-wrap gap-2 text-xs">
              {REQUIRED_DOCS.map((dt) => (
                <span key={dt} className={`rounded-full px-3 py-1 font-medium ${hasDoc(dt) ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20' : 'bg-amber-50 text-amber-800 ring-1 ring-amber-600/20'}`}>
                  {hasDoc(dt) ? '✓' : '✗'} {t(`doc.${dt}`)}
                </span>
              ))}
              <span className={`rounded-full px-3 py-1 font-medium ${hasDoc('ADDRESS_PROOF') ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20' : 'bg-slate-100 text-slate-600'}`}>
                {hasDoc('ADDRESS_PROOF') ? '✓' : '○'} {t('doc.ADDRESS_PROOF')}
              </span>
            </div>
          </Card>

          <Card title={t('open.kycIds')}>
            {kyc.records?.length > 0 && (
              <ul className="mb-3 divide-y divide-slate-100 text-sm">
                {kyc.records.map((r: any, i: number) => (
                  <li key={i} className="flex items-center justify-between py-2">
                    <span>{t(`id.${r.id_type}`)} · <span className="font-mono">{r.idNumberMasked}</span></span>
                    <StatusBadge status={r.status} />
                  </li>
                ))}
              </ul>
            )}
            <div className="grid gap-3 sm:grid-cols-[160px_1fr_auto] sm:items-end">
              <Field label={t('open.idType')}>
                <Select value={idType} onChange={(e) => setIdType(e.target.value as any)}>
                  {ID_TYPES.map((x) => <option key={x} value={x}>{t(`id.${x}`)}</option>)}
                </Select>
              </Field>
              <Field label={t('open.idNumber')}>
                <Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} placeholder={idType === 'AADHAAR' ? '12 digits' : idType === 'PAN' ? 'ABCDE1234F' : ''} />
              </Field>
              <Button loading={addKycM.isPending} disabled={idNumber.trim().length < 5} onClick={() => addKycM.mutate()}>{t('c.save')}</Button>
            </div>
            {addKycM.error ? <div className="mt-2"><ErrorBox error={addKycM.error} /></div> : null}
          </Card>

          <Card title={t('open.uploadDocs')}>
            <div className="grid gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
              <Field label={t('open.docType')}>
                <Select value={docType} onChange={(e) => setDocType(e.target.value as any)}>
                  {DOC_TYPES.map((d) => <option key={d} value={d}>{t(`doc.${d}`)}</option>)}
                </Select>
              </Field>
              <Field label={t('open.file')} hint={t('open.fileHint')}>
                <Input key={fileKey} type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Field>
              <Button loading={uploadM.isPending} disabled={!file} onClick={() => uploadM.mutate()}>
                <FileUp className="h-4 w-4" />{t('open.uploadBtn')}
              </Button>
            </div>
            {uploadM.error ? <div className="mt-2"><ErrorBox error={uploadM.error} /></div> : null}
            {docs.length > 0 && (
              <ul className="mt-4 divide-y divide-slate-100 text-sm">
                {docs.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <div className="font-medium">{t(`doc.${d.doc_type}`)}</div>
                      <div className="truncate text-xs text-slate-500">{d.original_name} · {dateTime(d.created_at)}</div>
                    </div>
                    {kyc.kycStatus !== 'VERIFIED' && (
                      <Button size="sm" variant="ghost" loading={deleteDocM.isPending} onClick={() => deleteDocM.mutate(d.id)}>
                        <Trash2 className="h-4 w-4 text-red-600" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="flex gap-2">
            <Button variant="secondary" className="h-11 flex-1" onClick={() => setStep('details')}>{t('open.back')}</Button>
            <Button className="h-11 flex-1" onClick={() => setStep('review')}>{t('open.continueReview')}</Button>
          </div>
        </div>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          <Card title={t('open.stepReview')}>
            <KV cols={2} items={[
              [t('open.accountType'), t(`p.${accountType}`)],
              [t('c.name'), form.fullName],
              [t('c.mobile'), form.mobile],
              [t('cust.dob'), form.dateOfBirth],
              [t('open.city'), `${form.city} - ${form.pincode}`],
              [t('prof.docsOnFile'), docs.length ? docs.map((d) => t(`doc.${d.doc_type}`)).join(', ') : '—'],
            ]} />
          </Card>
          {!requiredComplete && <Notice kind="warn">{t('open.missingDocsNotice')}</Notice>}
          <Notice>{t('open.approvalFlowNote')}</Notice>
          {submitApp.error ? <ErrorBox error={submitApp.error} /> : null}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="secondary" className="h-11" loading={submitApp.isPending} onClick={() => submitApp.mutate(false)}>
              {t('open.saveDraft')}
            </Button>
            <Button className="h-11" disabled={!requiredComplete} loading={submitApp.isPending} onClick={() => submitApp.mutate(true)}>
              {t('open.submitToManager')}
            </Button>
          </div>
          <Button variant="ghost" className="w-full" onClick={() => setStep('kyc')}>{t('open.back')}</Button>
        </div>
      )}
    </div>
  );
}
