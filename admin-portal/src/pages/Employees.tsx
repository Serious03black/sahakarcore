import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Copy, Eye, KeyRound, Plus, ShieldOff } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs, Textarea } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { BackLink, CommentModal } from '@/components/domain';

const STAFF_ROLES = ['SUPER_ADMIN', 'MANAGER', 'ACCOUNTANT', 'CUSTOMER_SERVICE_ASSOCIATE', 'CASHIER', 'FD_RD_OPERATOR', 'SALES_EXECUTIVE', 'TELECALLER'];

export function EmployeesPage() {
  const { t } = useI18n();
  const { can, hasRole } = useAuth();
  const nav = useNavigate();
  const canCredentials = hasRole('SUPER_ADMIN') || hasRole('MANAGER');
  const [tab, setTab] = useState<'list' | 'credentials' | 'activity'>('list');
  const { f, set, effective } = useFilters({ search: '', role: '', status: '' });
  const list = useList<any>('/employees', effective);
  const tabs: { id: 'list' | 'credentials' | 'activity'; label: string }[] = [
    { id: 'list', label: t('nav.employees') },
    ...(canCredentials ? [{ id: 'credentials' as const, label: t('emp.credentials') }] : []),
    ...(can('employees.activity') ? [{ id: 'activity' as const, label: t('emp.activity') }] : []),
  ];
  return (
    <div>
      <PageHeader title={t('nav.employees')} actions={can('employees.create') && <Button onClick={() => nav('/employees/new')}><Plus className="h-4 w-4" />{t('emp.new')}</Button>} />
      {tabs.length > 1 && <Tabs value={tab} onChange={setTab} tabs={tabs} />}
      {tab === 'activity' ? <Activity /> : tab === 'credentials' ? <CredentialsTab /> : (
        <Card>
          <FilterBar>
            <SearchBox value={f.search} onChange={(v) => set('search', v)} />
            <Select className="w-56" value={f.role} onChange={(e) => set('role', e.target.value)}>
              <option value="">{t('emp.roles')}: {t('c.all')}</option>
              {STAFF_ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
            </Select>
            <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">{t('c.status')}: {t('c.all')}</option>
              {['ACTIVE', 'SUSPENDED', 'EXITED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
            </Select>
          </FilterBar>
          <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} onRowClick={(r) => nav(`/employees/${r.id}`)} cols={[
            { key: 'c', header: t('emp.code'), className: 'font-mono text-xs', render: (r) => r.employee_code },
            { key: 'n', header: t('c.name'), render: (r) => <div><div className="font-medium">{r.full_name}</div><div className="text-xs text-slate-500">{r.user.username}</div></div> },
            { key: 'r', header: t('emp.roles'), render: (r) => r.roles.map((x: string) => t(`role.${x}`)).join(', ') },
            { key: 'd', header: t('emp.designation'), render: (r) => r.designation ?? '—' },
            { key: 'b', header: t('cust.branch'), render: (r) => r.branch?.name },
            { key: 'mfa', header: 'MFA', render: (r) => (r.user.mfa_enabled ? '✓' : '—') },
            { key: 'l', header: t('cust.lastLogin'), render: (r) => dateTime(r.user.last_login_at) },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
      )}
    </div>
  );
}

function CredentialsTab() {
  const { t } = useI18n();
  const { can, hasRole } = useAuth();
  const isCeo = hasRole('SUPER_ADMIN');
  const scopeRoles = isCeo ? ['MANAGER', 'CASHIER'] : ['CASHIER'];
  const { f, set, effective } = useFilters({ search: '', role: '', status: '' });
  const list = useList<any>('/employees/credentials', effective);
  const [revealed, setRevealed] = useState<{
    id: number; employeeCode: string; fullName: string; username: string; roles: string[]; password: string; mfaEnabled: boolean; mustChangePassword: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const reveal = useAction((id: number) => api.post<any>(`/employees/credentials/${id}/reveal`), {
    onDone: (r) => { setCopied(false); setRevealed(r); },
  });
  const resetPw = useAction(
    async (emp: any) => ({ emp, r: await api.post<{ temporaryPassword: string }>(`/employees/${emp.id}/reset-password`) }),
    {
      success: t('emp.pwReset'),
      onDone: ({ emp, r }) => {
        setCopied(false);
        setRevealed({
          id: emp.id,
          employeeCode: emp.employee_code,
          fullName: emp.full_name,
          username: emp.username,
          roles: emp.roles,
          password: r.temporaryPassword,
          mfaEnabled: emp.mfaEnabled,
          mustChangePassword: true,
        });
      },
    },
  );
  const resetMfa = useAction((id: number) => api.post(`/employees/${id}/reset-mfa`), {
    success: t('emp.mfaReset'),
    onDone: () => setRevealed((prev) => (prev ? { ...prev, mfaEnabled: false } : null)),
  });

  return (
    <Card>
      <div className="mb-4"><Notice>{t('emp.credentialsHelp')}</Notice></div>
      <FilterBar>
        <SearchBox value={f.search} onChange={(v) => set('search', v)} />
        {scopeRoles.length > 1 && (
          <Select className="w-48" value={f.role} onChange={(e) => set('role', e.target.value)}>
            <option value="">{t('emp.roles')}: {t('c.all')}</option>
            {scopeRoles.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
          </Select>
        )}
        <Select className="w-40" value={f.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">{t('c.status')}: {t('c.all')}</option>
          {['ACTIVE', 'SUSPENDED', 'EXITED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
        </Select>
      </FilterBar>
      <DataTable
        rows={list.rows}
        meta={list.meta}
        error={list.error}
        loading={list.isFetching}
        onPage={list.setPage}
        cols={[
          { key: 'c', header: t('emp.code'), className: 'font-mono text-xs', render: (r) => r.employee_code },
          { key: 'n', header: t('c.name'), render: (r) => <div><div className="font-medium">{r.full_name}</div><div className="font-mono text-xs text-slate-500">{r.username}</div></div> },
          { key: 'r', header: t('emp.roles'), render: (r) => r.roles.map((x: string) => t(`role.${x}`)).join(', ') },
          { key: 'm', header: t('c.mobile'), render: (r) => r.mobile ?? '—' },
          { key: 'mfa', header: 'MFA', render: (r) => (r.mfaEnabled ? '✓' : '—') },
          { key: 'l', header: t('cust.lastLogin'), render: (r) => dateTime(r.lastLoginAt) },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'act',
            header: '',
            render: (r) => (
              <div className="flex justify-end gap-1">
                {r.passwordAvailable ? (
                  <Button size="sm" variant="secondary" loading={reveal.isPending} onClick={() => reveal.mutate(r.id)}>
                    <Eye className="h-3.5 w-3.5" />{t('emp.revealPw')}
                  </Button>
                ) : (
                  <span className="self-center px-2 text-xs text-slate-500">{t('emp.passwordNotStored')}</span>
                )}
                {can('employees.reset_password') && (
                  <Button size="sm" variant="ghost" title={t('emp.resetPw')} loading={resetPw.isPending} onClick={() => resetPw.mutate(r)}>
                    <KeyRound className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
      <Modal open={!!revealed} onClose={() => setRevealed(null)} title={t('emp.revealedPwTitle')}>
        {revealed && (
          <div className="space-y-4">
            <div className="text-sm">
              <b>{revealed.fullName}</b> ({revealed.employeeCode}) · {revealed.roles.map((x) => t(`role.${x}`)).join(', ')}
            </div>
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 text-sm">
              <span className="text-slate-500">{t('sales.username')}</span>
              <span className="select-all font-mono font-medium">{revealed.username}</span>
              <span className="text-slate-500">{t('auth.password')}</span>
              <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="select-all font-mono font-semibold">{revealed.password}</span>
                <Button size="sm" variant="secondary" onClick={() => navigator.clipboard?.writeText(revealed.password).then(() => setCopied(true))}>
                  <Copy className="h-3.5 w-3.5" />{copied ? '✓' : t('emp.copy')}
                </Button>
              </div>
            </div>
            {revealed.mfaEnabled && can('employees.reset_password') && (
              <Notice kind="warn">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span>{t('emp.mfaResetFirstNote')}</span>
                  <Button size="sm" variant="secondary" loading={resetMfa.isPending} onClick={() => resetMfa.mutate(revealed.id)}>
                    <ShieldOff className="h-3.5 w-3.5" />{t('emp.resetMfa')}
                  </Button>
                </div>
              </Notice>
            )}
            <Notice>{t('emp.credentialAudited')}</Notice>
            <div className="flex justify-end"><Button onClick={() => setRevealed(null)}>{t('emp.done')}</Button></div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function Activity({ employeeId }: { employeeId?: number }) {
  const { t } = useI18n();
  const list = useList<any>('/employees/activity', { employeeId });
  return (
    <Card>
      <DataTable dense rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        ...(employeeId ? [] : [{ key: 'e', header: t('emp.employee'), render: (r: any) => `${r.employee?.full_name} (${r.employee?.employee_code})` }]),
        { key: 'a', header: t('audit.action'), render: (r) => r.activity },
        { key: 'en', header: t('audit.entity'), render: (r) => `${r.entity_type ?? ''} ${r.entity_id ?? ''}` },
        { key: 'ip', header: 'IP', className: 'font-mono text-xs', render: (r) => r.ip_address ?? '—' },
      ]} />
    </Card>
  );
}

const empSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().min(4).max(60).regex(/^[a-z0-9._-]+$/i),
  email: z.string().email().or(z.literal('')),
  mobile: z.string().regex(/^\d{10}$/),
  designation: z.string().max(80),
  branchId: z.string().min(1),
  reportsToId: z.string(),
  roleCodes: z.array(z.string()).min(1).max(3),
  joinedOn: z.string(),
  dateOfBirth: z.string(),
  gender: z.string(),
  address: z.string().max(255),
});
type EmpForm = z.infer<typeof empSchema>;

/** Roles the current user may assign. UI hint only: the backend enforces it (Manager can never create a CEO). */
function useAssignableRoles() {
  const { hasRole } = useAuth();
  // mirrors the backend rule: only roles ranked strictly below the actor's own
  return STAFF_ROLES.filter((r) => r !== 'SUPER_ADMIN' && (hasRole('SUPER_ADMIN') || r !== 'MANAGER'));
}

export function EmployeeNewPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const branches = useGet<any[]>('/settings/branches');
  const managers = useGet<any[]>('/employees', { role: 'MANAGER', status: 'ACTIVE', pageSize: 100 });
  const assignable = useAssignableRoles();
  const [err, setErr] = useState<unknown>(null);
  const [created, setCreated] = useState<{ employee: any; temporaryPassword: string } | null>(null);
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<EmpForm>({
    resolver: zodResolver(empSchema),
    defaultValues: { fullName: '', username: '', email: '', mobile: '', designation: '', branchId: '', reportsToId: '', roleCodes: [], joinedOn: '', dateOfBirth: '', gender: '', address: '' },
  });
  const roles = watch('roleCodes');
  const o = (s: string) => (s.trim() ? s.trim() : undefined);
  const submit = handleSubmit(async (v) => {
    setErr(null);
    try {
      setCreated(await api.post('/employees', {
        fullName: v.fullName, username: v.username, email: o(v.email), mobile: v.mobile, designation: o(v.designation), branchId: Number(v.branchId),
        reportsToId: v.reportsToId ? Number(v.reportsToId) : undefined, roleCodes: v.roleCodes, joinedOn: o(v.joinedOn), dateOfBirth: o(v.dateOfBirth), gender: o(v.gender), address: o(v.address),
      }));
    } catch (x) { setErr(x); }
  });
  const e = (m?: { message?: string }) => (m ? t('c.invalid') : undefined);
  if (created) return <TempPassword title={t('emp.created')} who={`${created.employee.full_name} · ${created.employee.user?.username ?? ''}`} password={created.temporaryPassword} onDone={() => nav(`/employees/${created.employee.id}`)} />;
  return (
    <div>
      <BackLink to="/employees" />
      <PageHeader title={t('emp.new')} />
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Card title={t('emp.identity')}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('c.name')} required error={e(errors.fullName)}><Input {...register('fullName')} /></Field>
            <Field label={t('auth.username')} required error={e(errors.username)} hint="a-z 0-9 . _ -"><Input {...register('username')} autoComplete="off" /></Field>
            <Field label={t('c.mobile')} required error={e(errors.mobile)}><Input {...register('mobile')} maxLength={10} inputMode="numeric" /></Field>
            <Field label={t('c.email')} error={e(errors.email)}><Input type="email" {...register('email')} /></Field>
            <Field label={t('cust.dob')}><Input type="date" {...register('dateOfBirth')} /></Field>
            <Field label={t('cust.gender')}><Select {...register('gender')}><option value="">—</option>{['MALE', 'FEMALE', 'OTHER'].map((g) => <option key={g} value={g}>{t(`gender.${g}`)}</option>)}</Select></Field>
            <Field label={t('cust.address')} className="lg:col-span-3"><Input {...register('address')} /></Field>
          </div>
        </Card>
        <Card title={t('emp.job')}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('emp.designation')}><Input {...register('designation')} /></Field>
            <Field label={t('cust.branch')} required error={e(errors.branchId)}><Select {...register('branchId')}><option value="">{t('c.select')}</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Select></Field>
            <Field label={t('emp.reportsTo')}><Select {...register('reportsToId')}><option value="">—</option>{managers.data?.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</Select></Field>
            <Field label={t('emp.joinedOn')}><Input type="date" {...register('joinedOn')} /></Field>
          </div>
          <div className="mt-4">
            <div className="mb-1 text-xs font-medium text-slate-600">{t('emp.roles')} <span className="text-red-500">*</span> <span className="font-normal text-slate-400">({t('emp.max3')})</span></div>
            <div className="flex flex-wrap gap-2">
              {assignable.map((r) => (
                <label key={r} className="flex items-center gap-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm">
                  <input type="checkbox" checked={roles.includes(r)} onChange={(ev) => setValue('roleCodes', ev.target.checked ? [...roles, r] : roles.filter((x) => x !== r), { shouldValidate: true })} disabled={!roles.includes(r) && roles.length >= 3} />
                  {t(`role.${r}`)}
                </label>
              ))}
            </div>
            {errors.roleCodes && <p className="mt-1 text-xs text-red-600">{t('emp.pickRole')}</p>}
          </div>
        </Card>
        <Notice>{t('emp.tempPwNote')}</Notice>
        {err ? <ErrorBox error={err} /> : null}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => nav('/employees')}>{t('c.cancel')}</Button><Button loading={isSubmitting}>{t('c.create')}</Button></div>
      </form>
    </div>
  );
}

/** Shows a one-time temporary password. It is never stored client-side and cannot be retrieved again. */
function TempPassword({ title, who, password, onDone }: { title: string; who: string; password: string; onDone: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <Card title={title} className="mx-auto max-w-lg">
      <div className="space-y-4">
        <p className="text-sm">{who}</p>
        <div className="flex items-center justify-between rounded-md border-2 border-dashed border-amber-400 bg-amber-50 px-4 py-3">
          <span className="font-mono text-lg font-semibold tracking-wider">{password}</span>
          <Button size="sm" variant="secondary" onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true))}><Copy className="h-3.5 w-3.5" />{copied ? '✓' : t('emp.copy')}</Button>
        </div>
        <Notice kind="warn">{t('emp.tempPwOnce')}</Notice>
        <Button onClick={onDone}>{t('emp.done')}</Button>
      </div>
    </Card>
  );
}

export function EmployeeDetailPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const { can, me } = useAuth();
  const [tab, setTab] = useState<'profile' | 'perms' | 'activity'>('profile');
  const [edit, setEdit] = useState(false);
  const [status, setStatus] = useState(false);
  const [tmp, setTmp] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState<'pw' | 'mfa' | null>(null);
  const q = useGet<any>(`/employees/${id}`);
  const resetPw = useAction(() => api.post(`/employees/${id}/reset-password`), { onDone: (r: any) => { setConfirmReset(null); setTmp(r.temporaryPassword); }, silentError: true });
  const resetMfa = useAction(() => api.post(`/employees/${id}/reset-mfa`), { success: t('emp.mfaReset'), onDone: () => setConfirmReset(null), silentError: true });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const x = q.data;
  const self = x.user_id === me?.id;
  if (tmp) return <TempPassword title={t('emp.pwReset')} who={`${x.full_name} · ${x.user.username}`} password={tmp} onDone={() => setTmp(null)} />;
  return (
    <div>
      <BackLink to="/employees" />
      <PageHeader
        title={<span className="flex items-center gap-3">{x.full_name} <StatusBadge status={x.status} /></span>}
        subtitle={`${x.employee_code} · ${x.user.username} · ${x.roles.map((r: string) => t(`role.${r}`)).join(', ')}`}
        actions={!self && <>
          {can('employees.update') && <Button variant="secondary" onClick={() => setEdit(true)}>{t('c.edit')}</Button>}
          {can('employees.update') && <Button variant="secondary" onClick={() => setStatus(true)}>{t('emp.changeStatus')}</Button>}
          {can('employees.reset_password') && <Button variant="secondary" onClick={() => setConfirmReset('pw')}><KeyRound className="h-4 w-4" />{t('emp.resetPw')}</Button>}
          {can('employees.reset_password') && x.user.mfa_enabled && <Button variant="secondary" onClick={() => setConfirmReset('mfa')}><ShieldOff className="h-4 w-4" />{t('emp.resetMfa')}</Button>}
        </>}
      />
      {self && <div className="mb-4"><Notice>{t('emp.selfNote')}</Notice></div>}
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'profile', label: t('emp.profile') },
        ...(can('employees.permissions') || can('employees.read') ? [{ id: 'perms' as const, label: t('emp.permissions') }] : []),
        ...(can('employees.activity') ? [{ id: 'activity' as const, label: t('emp.activity') }] : []),
      ]} />
      {tab === 'profile' && (
        <Card>
          <KV items={[
            [t('c.mobile'), x.user.mobile], [t('c.email'), x.user.email], [t('emp.designation'), x.designation], [t('cust.branch'), x.branch?.name],
            [t('emp.reportsTo'), x.reports_to?.full_name], [t('emp.joinedOn'), date(x.joined_on)], ['MFA', x.user.mfa_enabled ? t('auth.mfaEnabled') : t('auth.mfaDisabled')],
            [t('cust.lastLogin'), dateTime(x.user.last_login_at)], [t('cust.dob'), date(x.profile?.date_of_birth)], [t('cust.gender'), x.profile?.gender ? t(`gender.${x.profile.gender}`) : '—'],
            [t('cust.address'), x.profile?.address], [t('c.created'), dateTime(x.created_at)],
          ]} />
        </Card>
      )}
      {tab === 'perms' && <Permissions emp={x} editable={can('employees.permissions') && !self} />}
      {tab === 'activity' && <Activity employeeId={x.id} />}
      <EditEmployee open={edit} onClose={() => setEdit(false)} emp={x} />
      <StatusModal open={status} onClose={() => setStatus(false)} emp={x} />
      <CommentModal
        open={!!confirmReset}
        title={confirmReset === 'pw' ? t('emp.resetPw') : t('emp.resetMfa')}
        variant="danger"
        label={t('c.remarks')}
        onClose={() => setConfirmReset(null)}
        busy={resetPw.isPending || resetMfa.isPending}
        error={resetPw.error ?? resetMfa.error}
        onSubmit={() => (confirmReset === 'pw' ? resetPw.mutate() : resetMfa.mutate())}
      >
        <Notice kind="warn">{confirmReset === 'pw' ? t('emp.resetPwNote') : t('emp.resetMfaNote')}</Notice>
      </CommentModal>
    </div>
  );
}

function EditEmployee({ open, onClose, emp }: { open: boolean; onClose: () => void; emp: any }) {
  const { t } = useI18n();
  const assignable = useAssignableRoles();
  const branches = useGet<any[]>(open ? '/settings/branches' : null);
  const [v, setV] = useState({ fullName: emp.full_name, email: emp.user.email ?? '', mobile: emp.user.mobile ?? '', designation: emp.designation ?? '', branchId: String(emp.branch_id), roleCodes: emp.roles as string[] });
  const m = useAction(() => api.patch(`/employees/${emp.id}`, { ...v, email: v.email || undefined, designation: v.designation || undefined, branchId: Number(v.branchId) }), { success: t('c.saved'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={t('c.edit')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('c.name')} className="sm:col-span-2"><Input value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} /></Field>
        <Field label={t('c.mobile')}><Input value={v.mobile} onChange={(e) => setV({ ...v, mobile: e.target.value })} maxLength={10} /></Field>
        <Field label={t('c.email')}><Input value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label={t('emp.designation')}><Input value={v.designation} onChange={(e) => setV({ ...v, designation: e.target.value })} /></Field>
        <Field label={t('cust.branch')}><Select value={v.branchId} onChange={(e) => setV({ ...v, branchId: e.target.value })}>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-medium text-slate-600">{t('emp.roles')}</div>
          <div className="flex flex-wrap gap-2">
            {assignable.map((r) => (
              <label key={r} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={v.roleCodes.includes(r)} onChange={(e) => setV({ ...v, roleCodes: e.target.checked ? [...v.roleCodes, r] : v.roleCodes.filter((x) => x !== r) })} />{t(`role.${r}`)}</label>
            ))}
          </div>
        </div>
      </div>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!v.roleCodes.length || v.roleCodes.length > 3} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
    </Modal>
  );
}

function StatusModal({ open, onClose, emp }: { open: boolean; onClose: () => void; emp: any }) {
  const { t } = useI18n();
  const [status, setStatus] = useState(emp.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE');
  const [reason, setReason] = useState('');
  const m = useAction(() => api.post(`/employees/${emp.id}/status`, { status, reason }), { success: t('c.saved'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={t('emp.changeStatus')}>
      <div className="space-y-3">
        <Field label={t('c.status')}><Select value={status} onChange={(e) => setStatus(e.target.value)}>{['ACTIVE', 'SUSPENDED', 'EXITED'].filter((s) => s !== emp.status).map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}</Select></Field>
        <Field label={t('c.reason')} required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {status !== 'ACTIVE' && <Notice kind="warn">{t('emp.suspendNote')}</Notice>}
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button variant="danger" loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </div>
    </Modal>
  );
}

function Permissions({ emp, editable }: { emp: any; editable: boolean }) {
  const { t } = useI18n();
  const perms = useGet<any[]>('/employees/permissions');
  const initial = useMemo(() => Object.fromEntries((emp.permission_overrides ?? []).map((o: any) => [o.permission.code, o.effect])) as Record<string, string>, [emp]);
  const [ov, setOv] = useState<Record<string, string>>(initial);
  const m = useAction(() => api.put(`/employees/${emp.id}/permissions`, { overrides: Object.entries(ov).filter(([, e]) => e).map(([permissionCode, effect]) => ({ permissionCode, effect })) }), { success: t('c.saved') });
  if (perms.isLoading) return <Spinner />;
  if (perms.error) return <ErrorBox error={perms.error} />;
  const byModule = new Map<string, any[]>();
  for (const p of perms.data ?? []) byModule.set(p.module, [...(byModule.get(p.module) ?? []), p]);
  const fromRole = (p: any) => p.role_permissions.some((rp: any) => emp.roles.includes(rp.role.code));
  return (
    <Card title={t('emp.permissions')} actions={editable && <Button size="sm" loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button>}>
      <Notice>{t('emp.permNote')}</Notice>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 grid gap-5 md:grid-cols-2">
        {[...byModule.entries()].map(([mod, list]) => (
          <div key={mod}>
            <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">{mod}</h3>
            <table className="w-full text-sm">
              <tbody>
                {list.map((p) => {
                  const role = fromRole(p);
                  const o = ov[p.code] ?? '';
                  const effective = o === 'GRANT' ? true : o === 'DENY' ? false : role;
                  return (
                    <tr key={p.code} className="border-b border-slate-100">
                      <td className="py-1"><div className="font-mono text-xs">{p.code}</div><div className="text-[11px] text-slate-500">{p.description}</div></td>
                      <td className="w-16 text-center text-xs">{role ? t('emp.viaRole') : '—'}</td>
                      <td className="w-28">
                        <Select className="py-1 text-xs" disabled={!editable} value={o} onChange={(e) => setOv({ ...ov, [p.code]: e.target.value })}>
                          <option value="">{t('emp.inherit')}</option>
                          <option value="GRANT">{t('emp.grant')}</option>
                          <option value="DENY">{t('emp.deny')}</option>
                        </Select>
                      </td>
                      <td className="w-6 text-center">{effective ? <span className="text-emerald-600">●</span> : <span className="text-slate-300">●</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </Card>
  );
}
