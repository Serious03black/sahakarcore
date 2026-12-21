import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { KeyRound, Pencil, Plus, Trash2, Trophy, UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useFilters, useGet, useList } from '@/lib/hooks';
import { date, dateTime, inr, MONEY_RE, todayIso } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs, Textarea, cx } from '@/components/ui';
import { DataTable, FilterBar, SearchBox } from '@/components/DataTable';
import { CommentModal } from '@/components/domain';

/** Validated categorical slot 1 (dataviz reference palette), same as the dashboard charts. */
const BAR = '#257de0';
const PRODUCTS = ['SAVINGS', 'FD', 'RD', 'DAILY_DEPOSIT', 'CHIT_FUND', 'LOAN', 'OTHER'];
const thisMonth = () => todayIso().slice(0, 7);
const isAmount = (s: string) => MONEY_RE.test(s.trim());

/** Month (YYYY-MM) picker that never offers a future month. */
function MonthPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      {t('sales.month')}
      <Input type="month" className="w-40" value={value} max={thisMonth()} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  );
}

/** Manager / CEO oversight: pick which team leader's team to look at. */
function LeaderPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const leaders = useGet<any[]>('/sales/leaders');
  useEffect(() => {
    if (!value && leaders.data?.length) onChange(String(leaders.data[0].id));
  }, [leaders.data, value, onChange]);
  if (leaders.error) return <ErrorBox error={leaders.error} />;
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      {t('sales.teamLeader')}
      <Select className="w-64" value={value} onChange={(e) => onChange(e.target.value)}>
        {!leaders.data?.length && <option value="">{t('sales.noLeaders')}</option>}
        {leaders.data?.map((l) => <option key={l.id} value={l.id}>{l.full_name} ({l.employee_code}) · {l.activeMembers}</option>)}
      </Select>
    </label>
  );
}

// ------------------------------------------------------------------ leaderboard

/** Monthly ranking. Highest sales first; the API ranks and orders, the UI only displays. */
export function Leaderboard({ period, leaderId, compact }: { period: string; leaderId?: string; compact?: boolean }) {
  const { t } = useI18n();
  const q = useGet<any>('/sales/leaderboard', { period, leaderId: leaderId || undefined });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const b = q.data;
  if (!b.team) return <Notice>{t('sales.noTeam')}</Notice>;
  if (!b.rows.length) return <Empty>{t('sales.noMembers')}</Empty>;
  // Bar length only: money strings become numbers for geometry, never for display.
  const top = Math.max(...b.rows.map((r: any) => Number(r.salesAmount)), 0);
  const rows = compact ? b.rows.slice(0, 5) : b.rows;
  const mine = compact ? b.rows.find((r: any) => r.isMe && r.rank > 5) : null;
  return (
    <div>
      {!compact && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t('sales.teamSales')} value={inr(b.totals.salesAmount)} />
          <Stat label={t('sales.customersAcquired')} value={b.totals.customersAcquired} />
          <Stat label={t('sales.members')} value={b.totals.members} />
          <Stat label={t('sales.lastUpdated')} value={<span className="text-base">{b.lastUpdated ? dateTime(b.lastUpdated) : '—'}</span>} sub={`${t('sales.teamLeader')}: ${b.team.leaderName}`} />
        </div>
      )}
      <ol className="divide-y divide-slate-100" aria-label={t('sales.leaderboard')}>
        {[...rows, ...(mine ? [mine] : [])].map((r: any) => (
          <li key={r.employeeId} className={cx('flex items-center gap-3 px-1 py-2.5', r.isMe && 'rounded-md bg-brand-50')}>
            <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
              r.rank === 1 ? 'bg-amber-100 text-amber-800' : r.rank === 2 ? 'bg-slate-200 text-slate-700' : r.rank === 3 ? 'bg-orange-100 text-orange-800' : 'bg-slate-50 text-slate-500')}
              title={`${t('sales.rank')} ${r.rank}`}>
              {r.rank === 1 ? <Trophy className="h-3.5 w-3.5" aria-label="1" /> : r.rank}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-sm font-medium text-slate-900">
                  {r.fullName}
                  {r.isMe && <span className="ml-2 rounded bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-brand-800">{t('sales.you')}</span>}
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{inr(r.salesAmount)}</span>
              </div>
              <div className="mt-1 flex items-center gap-3">
                <div className="h-1.5 flex-1 rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full" style={{ width: `${top > 0 ? Math.max(2, (Number(r.salesAmount) / top) * 100) : 0}%`, background: BAR }} />
                </div>
                <span className="w-28 shrink-0 text-right text-xs tabular-nums text-slate-500">{t('sales.nCustomers', { n: r.customersAcquired })}</span>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function LeaderboardPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const oversee = can('sales_team.oversee') && !can('sales_team.view');
  const [period, setPeriod] = useState(thisMonth());
  const [leaderId, setLeaderId] = useState('');
  return (
    <div>
      <PageHeader title={t('sales.leaderboard')} subtitle={t('sales.leaderboardHelp')} />
      <Card>
        <FilterBar>
          <MonthPicker value={period} onChange={setPeriod} />
          {oversee && <LeaderPicker value={leaderId} onChange={setLeaderId} />}
        </FilterBar>
        {oversee && !leaderId ? <Empty>{t('sales.noLeaders')}</Empty> : <Leaderboard period={period} leaderId={oversee ? leaderId : undefined} />}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ team (leader)

export function SalesTeamPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const isLeader = can('sales_team.manage');
  const [leaderId, setLeaderId] = useState('');
  const [tab, setTab] = useState<'members' | 'figures'>('members');
  const [create, setCreate] = useState(params.get('new') === '1');
  const [edit, setEdit] = useState<any>(null);
  const [status, setStatus] = useState<{ m: any; to: 'ACTIVE' | 'SUSPENDED' } | null>(null);
  const [reset, setReset] = useState<any>(null);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const team = useGet<any>(isLeader || leaderId ? '/sales/team' : null, { leaderId: isLeader ? undefined : leaderId });
  const st = useAction(({ id, to, reason }: { id: number; to: string; reason: string }) => api.post(`/sales/team/members/${id}/status`, { status: to, reason }), { success: t('c.saved'), silentError: true, onDone: () => setStatus(null) });
  const rp = useAction((id: number) => api.post<{ temporaryPassword: string }>(`/sales/team/members/${id}/reset-password`), {
    silentError: true,
    onDone: (r) => { setSecret({ username: reset.user.username, password: r.temporaryPassword }); setReset(null); },
  });
  const closeCreate = () => { setCreate(false); if (params.get('new')) setParams({}, { replace: true }); };
  const manage = !!team.data?.canManage;
  return (
    <div>
      <PageHeader
        title={t('sales.team')}
        subtitle={team.data ? `${t('sales.teamLeader')}: ${team.data.leader.full_name} · ${team.data.leader.branch.name}` : t('sales.teamHelp')}
        actions={manage && <Button onClick={() => setCreate(true)}><UserPlus className="h-4 w-4" />{t('sales.addMember')}</Button>}
      />
      {!isLeader && <div className="mb-4"><LeaderPicker value={leaderId} onChange={setLeaderId} /></div>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'members', label: t('sales.members') }, { id: 'figures', label: t('sales.monthlyFigures') }]} />
      {tab === 'members' && (
        <Card>
          {team.isLoading ? <Spinner /> : team.error ? <ErrorBox error={team.error} /> : (
            <DataTable rows={team.data?.members ?? []} empty={t('sales.noMembers')} cols={[
              { key: 'c', header: t('c.code'), render: (m) => <span className="font-mono text-xs">{m.employee_code}</span> },
              { key: 'n', header: t('c.name'), render: (m) => <div><div className="font-medium">{m.full_name}</div><div className="text-xs text-slate-500">{m.user.username}{m.roles?.[0] ? ` · ${t(`role.${m.roles[0]}`)}` : ''}</div></div> },
              { key: 'm', header: t('c.mobile'), render: (m) => m.user.mobile ?? '—' },
              { key: 's', header: t('c.status'), render: (m) => <StatusBadge status={m.status} /> },
              { key: 'l', header: t('cust.lastLogin'), render: (m) => (m.user.last_login_at ? dateTime(m.user.last_login_at) : m.user.must_change_password ? t('sales.firstLoginPending') : '—') },
              { key: 'cu', header: t('sales.customersThisMonth'), align: 'right', render: (m) => m.currentMonth.customersAcquired },
              { key: 'sa', header: t('sales.salesThisMonth'), align: 'right', render: (m) => inr(m.currentMonth.salesAmount) },
              {
                key: 'x', header: '', render: (m) => manage && m.status !== 'EXITED' && (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" title={t('c.edit')} onClick={() => setEdit(m)}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="sm" variant="ghost" title={t('sales.resetPassword')} onClick={() => setReset(m)}><KeyRound className="h-3.5 w-3.5" /></Button>
                    {m.status === 'ACTIVE'
                      ? <Button size="sm" variant="secondary" onClick={() => setStatus({ m, to: 'SUSPENDED' })}>{t('sales.suspend')}</Button>
                      : <Button size="sm" variant="secondary" onClick={() => setStatus({ m, to: 'ACTIVE' })}>{t('sales.activate')}</Button>}
                  </div>
                ),
              },
            ]} />
          )}
        </Card>
      )}
      {tab === 'figures' && <FiguresTab leaderId={isLeader ? undefined : leaderId} />}
      {(create || edit) && <MemberForm member={edit} onClose={() => { closeCreate(); setEdit(null); }} onCreated={(r) => setSecret({ username: r.employee.user.username, password: r.temporaryPassword })} />}
      <CommentModal
        open={!!status} required minLength={3}
        title={status?.to === 'SUSPENDED' ? t('sales.suspendTitle', { name: status?.m.full_name ?? '' }) : t('sales.activateTitle', { name: status?.m.full_name ?? '' })}
        label={t('c.reason')} variant={status?.to === 'SUSPENDED' ? 'danger' : 'primary'}
        onClose={() => setStatus(null)} busy={st.isPending} error={st.error}
        onSubmit={(reason) => st.mutate({ id: status!.m.id, to: status!.to, reason })}
      >
        {status?.to === 'SUSPENDED' && <Notice kind="warn">{t('sales.suspendHelp')}</Notice>}
      </CommentModal>
      <Modal open={!!reset} onClose={() => setReset(null)} title={t('sales.resetPassword')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t('sales.resetHelp', { name: reset?.full_name ?? '' })}</p>
          {rp.error ? <ErrorBox error={rp.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setReset(null)}>{t('c.cancel')}</Button><Button loading={rp.isPending} onClick={() => rp.mutate(reset.id)}>{t('sales.resetPassword')}</Button></div>
        </div>
      </Modal>
      <TempPasswordModal secret={secret} onClose={() => setSecret(null)} />
    </div>
  );
}

/** The temporary password is shown exactly once; it is never stored or shown again. */
function TempPasswordModal({ secret, onClose }: { secret: { username: string; password: string } | null; onClose: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [secret]);
  return (
    <Modal open={!!secret} onClose={onClose} title={t('sales.tempPasswordTitle')}>
      <div className="space-y-3">
        <Notice kind="warn">{t('sales.tempPasswordHelp')}</Notice>
        <div className="grid grid-cols-[120px_1fr] gap-2 text-sm">
          <span className="text-slate-500">{t('sales.username')}</span><span className="font-mono">{secret?.username}</span>
          <span className="text-slate-500">{t('sales.tempPassword')}</span><span className="select-all font-mono text-base font-semibold">{secret?.password}</span>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(secret?.password ?? ''); setCopied(true); }}>{copied ? t('sales.copied') : t('sales.copy')}</Button>
          <Button onClick={onClose}>{t('sales.done')}</Button>
        </div>
      </div>
    </Modal>
  );
}

function MemberForm({ member, onClose, onCreated }: { member?: any; onClose: () => void; onCreated: (r: any) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState({
    fullName: member?.full_name ?? '', username: member?.user.username ?? '', mobile: member?.user.mobile ?? '', email: member?.user.email ?? '',
    designation: member?.designation ?? '', joinedOn: todayIso(),
    roleCode: member?.roles?.[0] ?? member?.user?.user_roles?.[0]?.role?.code ?? 'SALES_EXECUTIVE',
  });
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  const m = useAction(
    () => member
      ? api.patch(`/sales/team/members/${member.id}`, { fullName: v.fullName, mobile: v.mobile, email: v.email, designation: v.designation })
      : api.post('/sales/team/members', { ...v, username: v.username.trim().toLowerCase() }),
    { success: t('c.saved'), silentError: true, onDone: (r) => { onClose(); if (!member) onCreated(r); } },
  );
  const valid = v.fullName.trim().length >= 2 && /^\d{10}$/.test(v.mobile) && (member || /^[a-z0-9._-]{4,60}$/i.test(v.username.trim()));
  return (
    <Modal open onClose={onClose} title={member ? `${t('c.edit')} · ${member.full_name}` : t('sales.addMember')}>
      {!member && <p className="mb-3 text-sm text-slate-600">{t('sales.addMemberHelp')}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('c.name')} required><Input value={v.fullName} onChange={s('fullName')} autoFocus /></Field>
        <Field label={t('sales.username')} required hint={member ? undefined : t('sales.usernameHint')}><Input value={v.username} onChange={s('username')} disabled={!!member} autoComplete="off" /></Field>
        <Field label={t('c.mobile')} required><Input value={v.mobile} onChange={s('mobile')} maxLength={10} inputMode="numeric" /></Field>
        <Field label={t('c.email')}><Input type="email" value={v.email} onChange={s('email')} /></Field>
        {!member && (
          <Field label={t('sales.memberRole')} required>
            <Select value={v.roleCode} onChange={s('roleCode')}>
              <option value="SALES_EXECUTIVE">{t('role.SALES_EXECUTIVE')}</option>
              <option value="TELECALLER">{t('role.TELECALLER')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('sales.designation')}><Input value={v.designation} onChange={s('designation')} placeholder={t(`role.${v.roleCode}`)} /></Field>
        {!member && <Field label={t('sales.joinedOn')}><Input type="date" value={v.joinedOn} max={todayIso()} onChange={s('joinedOn')} /></Field>}
      </div>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>{member ? t('c.save') : t('sales.createLogin')}</Button></div>
    </Modal>
  );
}

function FiguresTab({ leaderId }: { leaderId?: string }) {
  const { t } = useI18n();
  const [period, setPeriod] = useState(thisMonth());
  const q = useGet<any>(leaderId === '' ? null : '/sales/performance', { period, leaderId: leaderId || undefined });
  return (
    <Card>
      <FilterBar><MonthPicker value={period} onChange={setPeriod} /></FilterBar>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data ? null : (
        <>
          {q.data.editable && <p className="mb-3 text-sm text-slate-600">{t('sales.figuresHelp')}</p>}
          {!q.data.rows.length ? <Empty>{t('sales.noMembers')}</Empty> : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2">{t('c.name')}</th>
                    <th className="px-3 py-2 text-right">{t('sales.customersAcquired')}</th>
                    <th className="px-3 py-2 text-right">{t('sales.salesAmount')}</th>
                    <th className="px-3 py-2">{t('c.remarks')}</th>
                    <th className="px-3 py-2">{t('sales.lastUpdated')}</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {q.data.rows.map((r: any) => <FigureRow key={`${period}-${r.employeeId}-${r.updatedAt ?? ''}`} row={r} period={period} editable={q.data.editable} />)}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function FigureRow({ row, period, editable }: { row: any; period: string; editable: boolean }) {
  const { t } = useI18n();
  const [c, setC] = useState(String(row.customersAcquired));
  const [a, setA] = useState(row.salesAmount);
  const [n, setN] = useState(row.notes ?? '');
  const dirty = c !== String(row.customersAcquired) || a !== row.salesAmount || n !== (row.notes ?? '') || !row.recorded;
  const valid = /^\d{1,6}$/.test(c) && isAmount(a);
  const save = useAction(() => api.put('/sales/performance', { employeeId: row.employeeId, period, customersAcquired: Number(c), salesAmount: a.trim(), notes: n }), { success: t('c.saved') });
  return (
    <tr className="border-b border-slate-100 align-top">
      <td className="px-3 py-2"><div className="font-medium">{row.fullName}</div><div className="text-xs text-slate-500">{row.employeeCode}{row.status !== 'ACTIVE' && <> · <StatusBadge status={row.status} /></>}</div></td>
      {editable ? (
        <>
          <td className="px-3 py-2"><Input className="ml-auto w-24 text-right" inputMode="numeric" value={c} onChange={(e) => setC(e.target.value)} aria-label={t('sales.customersAcquired')} /></td>
          <td className="px-3 py-2"><Input className="ml-auto w-36 text-right" inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} aria-label={t('sales.salesAmount')} /></td>
          <td className="px-3 py-2"><Input className="w-48" maxLength={255} value={n} onChange={(e) => setN(e.target.value)} aria-label={t('c.remarks')} /></td>
        </>
      ) : (
        <>
          <td className="px-3 py-2 text-right tabular-nums">{row.customersAcquired}</td>
          <td className="px-3 py-2 text-right tabular-nums">{inr(row.salesAmount)}</td>
          <td className="px-3 py-2">{row.notes ?? '—'}</td>
        </>
      )}
      <td className="px-3 py-2 text-xs text-slate-500">{row.updatedAt ? `${dateTime(row.updatedAt)} · ${row.recordedBy}` : t('sales.notRecorded')}</td>
      <td className="px-3 py-2 text-right">{editable && <Button size="sm" disabled={!valid || !dirty} loading={save.isPending} onClick={() => save.mutate()}>{t('c.save')}</Button>}</td>
    </tr>
  );
}

// ------------------------------------------------------------------ customer records

export function SalesCustomersPage() {
  const { t, tp } = useI18n();
  const { can } = useAuth();
  const write = can('sales_records.manage');
  const isLeader = can('sales_team.manage');
  const { f, set, effective } = useFilters({ search: '', productInterest: '', ownerId: '' });
  const list = useList<any>('/sales/customers', effective);
  const team = useGet<any>(isLeader ? '/sales/team' : null);
  const [form, setForm] = useState<any>(null);
  const [del, setDel] = useState<any>(null);
  const rm = useAction((id: number) => api.del(`/sales/customers/${id}`), { success: t('sales.recordDeleted'), silentError: true, onDone: () => setDel(null) });
  return (
    <div>
      <PageHeader title={t('sales.customerRecords')} subtitle={t('sales.customerRecordsHelp')} actions={write && <Button onClick={() => setForm({})}><Plus className="h-4 w-4" />{t('sales.addRecord')}</Button>} />
      <Card>
        <FilterBar>
          <SearchBox value={f.search} onChange={(v) => set('search', v)} />
          <Select className="w-44" value={f.productInterest} onChange={(e) => set('productInterest', e.target.value)}>
            <option value="">{t('crm.interest')}: {t('c.all')}</option>
            {PRODUCTS.map((p) => <option key={p} value={p}>{tp(p)}</option>)}
          </Select>
          {isLeader && team.data && (
            <Select className="w-52" value={f.ownerId} onChange={(e) => set('ownerId', e.target.value)}>
              <option value="">{t('sales.owner')}: {t('c.all')}</option>
              <option value={team.data.leader.id}>{team.data.leader.full_name} ({t('crm.me')})</option>
              {team.data.members.map((m: any) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
            </Select>
          )}
        </FilterBar>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} empty={t('sales.noRecords')} cols={[
          { key: 'n', header: t('c.name'), render: (r) => <div><div className="font-medium">{r.full_name}</div>{r.customer_ref && <div className="font-mono text-xs text-slate-500">{r.customer_ref}</div>}</div> },
          { key: 'm', header: t('c.mobile'), render: (r) => r.mobile },
          { key: 'city', header: t('cust.city'), render: (r) => r.city ?? '—' },
          { key: 'p', header: t('crm.interest'), render: (r) => (r.product_interest ? tp(r.product_interest) : '—') },
          { key: 'a', header: t('sales.investment'), align: 'right', render: (r) => (r.investment_amount ? inr(r.investment_amount) : '—') },
          { key: 'd', header: t('sales.acquiredOn'), render: (r) => (r.acquired_on ? date(r.acquired_on) : '—') },
          { key: 'o', header: t('sales.owner'), render: (r) => r.owner?.full_name },
          { key: 'u', header: t('c.updated'), render: (r) => date(r.updated_at) },
          {
            key: 'x', header: '', render: (r) => write && (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" title={t('c.edit')} onClick={() => setForm(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="ghost" title={t('c.delete')} onClick={() => setDel(r)}><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>
              </div>
            ),
          },
        ]} />
      </Card>
      {form && <RecordForm record={form.id ? form : null} team={isLeader ? team.data : null} onClose={() => setForm(null)} />}
      <Modal open={!!del} onClose={() => setDel(null)} title={t('sales.deleteRecord')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t('sales.deleteConfirm', { name: del?.full_name ?? '' })}</p>
          {rm.error ? <ErrorBox error={rm.error} /> : null}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDel(null)}>{t('c.cancel')}</Button><Button variant="danger" loading={rm.isPending} onClick={() => rm.mutate(del.id)}>{t('c.delete')}</Button></div>
        </div>
      </Modal>
    </div>
  );
}

function RecordForm({ record, team, onClose }: { record: any | null; team: any | null; onClose: () => void }) {
  const { t, tp } = useI18n();
  const [v, setV] = useState({
    fullName: record?.full_name ?? '', mobile: record?.mobile ?? '', email: record?.email ?? '', address: record?.address ?? '', city: record?.city ?? '',
    productInterest: record?.product_interest ?? '', investmentAmount: record?.investment_amount ?? '', acquiredOn: record?.acquired_on?.slice(0, 10) ?? todayIso(),
    customerRef: record?.customer_ref ?? '', notes: record?.notes ?? '', ownerEmployeeId: record ? String(record.owner_employee_id) : '',
  });
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const body = () => ({
    ...v,
    productInterest: v.productInterest || undefined,
    investmentAmount: v.investmentAmount.trim(),
    ownerEmployeeId: v.ownerEmployeeId ? Number(v.ownerEmployeeId) : undefined,
  });
  const m = useAction(() => (record ? api.patch(`/sales/customers/${record.id}`, body()) : api.post('/sales/customers', body())), { success: t('c.saved'), silentError: true, onDone: onClose });
  const valid = v.fullName.trim().length >= 2 && /^\d{10}$/.test(v.mobile) && (v.investmentAmount.trim() === '' || isAmount(v.investmentAmount));
  return (
    <Modal open wide onClose={onClose} title={record ? `${t('c.edit')} · ${record.full_name}` : t('sales.addRecord')}>
      <p className="mb-3 text-sm text-slate-600">{t('sales.recordNote')}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t('c.name')} required><Input value={v.fullName} onChange={s('fullName')} autoFocus /></Field>
        <Field label={t('c.mobile')} required><Input value={v.mobile} onChange={s('mobile')} maxLength={10} inputMode="numeric" /></Field>
        <Field label={t('c.email')}><Input type="email" value={v.email} onChange={s('email')} /></Field>
        <Field label={t('cust.city')}><Input value={v.city} onChange={s('city')} maxLength={80} /></Field>
        <Field label={t('crm.interest')}><Select value={v.productInterest} onChange={s('productInterest')}><option value="">—</option>{PRODUCTS.map((p) => <option key={p} value={p}>{tp(p)}</option>)}</Select></Field>
        <Field label={t('sales.investment')} hint="e.g. 25000.00"><Input inputMode="decimal" value={v.investmentAmount} onChange={s('investmentAmount')} /></Field>
        <Field label={t('sales.acquiredOn')}><Input type="date" value={v.acquiredOn} max={todayIso()} onChange={s('acquiredOn')} /></Field>
        <Field label={t('sales.customerRef')} hint={t('sales.customerRefHint')}><Input value={v.customerRef} onChange={s('customerRef')} maxLength={20} /></Field>
        {team && (
          <Field label={t('sales.owner')}>
            <Select value={v.ownerEmployeeId} onChange={s('ownerEmployeeId')}>
              <option value="">{record ? '' : `${team.leader.full_name} (${t('crm.me')})`}</option>
              {record && <option value={team.leader.id}>{team.leader.full_name} ({t('crm.me')})</option>}
              {team.members.map((x: any) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
            </Select>
          </Field>
        )}
        <Field label={t('cust.address')} className="sm:col-span-2 lg:col-span-3"><Input value={v.address} onChange={s('address')} maxLength={255} /></Field>
        <Field label={t('c.remarks')} className="sm:col-span-2 lg:col-span-3"><Textarea value={v.notes} onChange={s('notes')} maxLength={1000} /></Field>
      </div>
      {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
    </Modal>
  );
}
