import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, KV, PageHeader, Select, Spinner, StatusBadge, Textarea } from '@/components/ui';
import { BackLink, List, RowLink } from '@/components/domain';

const CATEGORIES = ['ADDRESS_CHANGE', 'CHEQUE_BOOK', 'STATEMENT', 'NOMINEE_UPDATE', 'MOBILE_UPDATE', 'COMPLAINT', 'OTHER'] as const;

export function ServiceRequestsPage() {
  const { t } = useI18n();
  const q = useGet<any[]>('/me/service-requests');
  return (
    <div>
      <BackLink to="/more" />
      <PageHeader title={t('nav.service')} actions={<Link to="/service-requests/new"><Button size="sm"><Plus className="h-4 w-4" />{t('sr.new')}</Button></Link>} />
      {q.error ? <ErrorBox error={q.error} /> : !q.data ? <Spinner /> : !q.data.length ? <Card><Empty>{t('sr.none')}</Empty></Card> : (
        <List>{q.data.map((s) => <RowLink key={s.id} to={`/service-requests/${s.id}`} title={s.subject} sub={`${s.request_no} · ${t(`sr.${s.category}`)} · ${dateTime(s.created_at)}`} rightSub={<StatusBadge status={s.status} />} />)}</List>
      )}
    </div>
  );
}

export function NewServiceRequestPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [category, setCategory] = useState<string>('STATEMENT');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const ok = subject.trim().length >= 3 && description.trim().length >= 5;
  const submit = useAction(() => api.post('/me/service-requests', { category, subject: subject.trim(), description: description.trim() }), {
    success: t('sr.created'),
    onDone: (r: any) => nav(`/service-requests/${r.id}`, { replace: true }),
  });
  return (
    <div className="space-y-4">
      <BackLink to="/service-requests" />
      <PageHeader title={t('sr.new')} subtitle={t('sr.help')} />
      <Card>
        <div className="space-y-3">
          <Field label={t('sr.category')} required>
            <Select className="h-11" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{t(`sr.${c}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('sr.subject')} required error={subject && subject.trim().length < 3 ? t('c.minChars', { n: 3 }) : undefined}>
            <Input className="h-11" maxLength={160} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label={t('sr.description')} required error={description && description.trim().length < 5 ? t('c.minChars', { n: 5 }) : undefined}>
            <Textarea rows={5} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <p className="text-xs text-slate-500">{t('sr.privacy')}</p>
          <Button className="h-11 w-full" disabled={!ok} loading={submit.isPending} onClick={() => submit.mutate()}>{t('c.submit')}</Button>
        </div>
      </Card>
    </div>
  );
}

export function ServiceRequestDetailPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const q = useGet<any>(`/me/service-requests/${id}`);
  if (q.error) return <><BackLink to="/service-requests" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const s = q.data;
  return (
    <div className="space-y-4">
      <BackLink to="/service-requests" />
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-lg font-semibold">{s.subject}</h1><div className="font-mono text-sm text-slate-500">{s.request_no}</div></div>
        <StatusBadge status={s.status} />
      </div>
      <Card>
        <KV cols={2} items={[[t('sr.category'), t(`sr.${s.category}`)], [t('c.created'), dateTime(s.created_at)], [t('sr.updated'), dateTime(s.updated_at)], [t('sr.resolvedAt'), dateTime(s.resolved_at)]]} />
        <div className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm">{s.description}</div>
      </Card>
      {s.resolution && <Card title={t('sr.resolution')}><p className="whitespace-pre-wrap text-sm">{s.resolution}</p></Card>}
    </div>
  );
}
