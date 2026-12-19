import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Gavel, Plus } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet, useList } from '@/lib/hooks';
import { date, inr, MONEY_RE, pct, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs } from '@/components/ui';
import { DataTable } from '@/components/DataTable';
import { BackLink, CustomerAccountSelect, ModeSelect, ReceiptModal } from '@/components/domain';

export function ChitPage() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState<'groups' | 'schemes' | 'defaulters'>('groups');
  const [status, setStatus] = useState('');
  const [create, setCreate] = useState(false);
  const groups = useList<any>('/chit-fund/groups', { status });
  const schemes = useGet<any[]>('/chit-fund/schemes');
  const defaulters = useGet<any[]>(tab === 'defaulters' ? '/chit-fund/defaulters' : null);
  return (
    <div>
      <PageHeader title={t('nav.chit')} subtitle={t('chit.help')} actions={can('chit.operate') && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />{t('chit.newGroup')}</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'groups', label: t('chit.groups') }, { id: 'schemes', label: t('chit.schemes') }, { id: 'defaulters', label: t('chit.defaulters') }]} />
      {tab === 'groups' && (
        <Card>
          <div className="mb-3">
            <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t('c.status')}: {t('c.all')}</option>
              {['FORMING', 'ACTIVE', 'COMPLETED', 'CANCELLED'].map((s) => <option key={s} value={s}>{t(`s.${s}`)}</option>)}
            </Select>
          </div>
          <DataTable rows={groups.rows} meta={groups.meta} error={groups.error} loading={groups.isFetching} onPage={groups.setPage} onRowClick={(r) => nav(`/chit-fund/groups/${r.id}`)} cols={[
            { key: 'g', header: t('chit.group'), className: 'font-mono', render: (r) => r.group_code },
            { key: 's', header: t('c.scheme'), render: (r) => tn(r.scheme) },
            { key: 'v', header: t('chit.value'), align: 'right', render: (r) => inr(r.scheme.chit_value) },
            { key: 'm', header: t('chit.members'), align: 'right', render: (r) => `${r._count.members} / ${r.scheme.member_count}` },
            { key: 'start', header: t('fd.startDate'), render: (r) => date(r.start_date) },
            { key: 'day', header: t('chit.auctionDay'), align: 'right', render: (r) => r.auction_day },
            { key: 'st', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
      )}
      {tab === 'schemes' && (
        <Card>
          <DataTable rows={schemes.data ?? []} loading={schemes.isLoading} error={schemes.error} cols={[
            { key: 'c', header: t('c.scheme'), render: (r) => <div><div className="font-medium">{tn(r)}</div><div className="font-mono text-xs text-slate-500">{r.code} v{r.version}</div></div> },
            { key: 'v', header: t('chit.value'), align: 'right', render: (r) => inr(r.chit_value) },
            { key: 'm', header: t('chit.members'), align: 'right', render: (r) => r.member_count },
            { key: 'd', header: t('chit.duration'), align: 'right', render: (r) => `${r.duration_months} ${t('c.months')}` },
            { key: 'i', header: t('chit.installment'), align: 'right', render: (r) => inr(r.installment_amount) },
            { key: 'f', header: t('chit.commission'), align: 'right', render: (r) => pct(r.foreman_commission_rate) },
            { key: 'x', header: t('chit.maxDiscount'), align: 'right', render: (r) => pct(r.max_discount_rate) },
          ]} />
        </Card>
      )}
      {tab === 'defaulters' && (
        <Card>
          <Notice>{t('chit.defaulterRule')}</Notice>
          <div className="mt-3">
            <DataTable rows={defaulters.data ?? []} loading={defaulters.isLoading} error={defaulters.error} cols={[
              { key: 'g', header: t('chit.group'), render: (r) => <Link className="font-mono text-brand-700 hover:underline" to={`/chit-fund/groups/${r.group_id}`}>{r.group?.group_code}</Link> },
              { key: 't', header: t('chit.ticket'), align: 'right', render: (r) => r.ticket_no },
              { key: 'c', header: t('c.customer'), render: (r) => `${r.customer.full_name} (${r.customer.customer_no})` },
              { key: 'm', header: t('c.mobile'), render: (r) => r.customer.mobile },
              { key: 'n', header: t('chit.overdueCount'), align: 'right', render: (r) => r.overdueCount },
              { key: 'a', header: t('chit.overdueAmount'), align: 'right', render: (r) => inr(r.overdueAmount) },
            ]} />
          </div>
        </Card>
      )}
      <CreateGroup open={create} onClose={() => setCreate(false)} schemes={schemes.data ?? []} />
    </div>
  );
}

function CreateGroup({ open, onClose, schemes }: { open: boolean; onClose: () => void; schemes: any[] }) {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const [v, setV] = useState({ schemeId: '', groupCode: '', startDate: todayIso(), auctionDay: '10' });
  const m = useAction(() => api.post('/chit-fund/groups', { schemeId: Number(v.schemeId), groupCode: v.groupCode, startDate: v.startDate, auctionDay: Number(v.auctionDay) }), {
    success: t('c.saved'), silentError: true, onDone: (g: any) => { onClose(); nav(`/chit-fund/groups/${g.id}`); },
  });
  return (
    <Modal open={open} onClose={onClose} title={t('chit.newGroup')}>
      <div className="space-y-3">
        <Field label={t('c.scheme')} required>
          <Select value={v.schemeId} onChange={(e) => setV({ ...v, schemeId: e.target.value })}>
            <option value="">{t('c.select')}</option>
            {schemes.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{tn(s)}</option>)}
          </Select>
        </Field>
        <Field label={t('chit.groupCode')} required hint="A-Z, 0-9, - (3–20)"><Input value={v.groupCode} onChange={(e) => setV({ ...v, groupCode: e.target.value.toUpperCase() })} maxLength={20} /></Field>
        <Field label={t('fd.startDate')} required><Input type="date" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} /></Field>
        <Field label={t('chit.auctionDay')} required hint="1–28"><Input type="number" min={1} max={28} value={v.auctionDay} onChange={(e) => setV({ ...v, auctionDay: e.target.value })} /></Field>
        <p className="text-xs text-slate-500">{t('chit.membersVia')}</p>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!v.schemeId || !/^[A-Z0-9-]{3,20}$/.test(v.groupCode)} onClick={() => m.mutate()}>{t('c.create')}</Button></div>
      </div>
    </Modal>
  );
}

export function ChitGroupPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const q = useGet<any>(`/chit-fund/groups/${id}`);
  const [auction, setAuction] = useState(false);
  const [pay, setPay] = useState<any>(null);
  const [member, setMember] = useState<any>(null);
  const activate = useAction(() => api.post(`/chit-fund/groups/${id}/activate`), { success: t('chit.activated') });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const g = q.data;
  const next = g.auctions.find((a: any) => a.status === 'SCHEDULED');
  return (
    <div>
      <BackLink to="/chit-fund" />
      <PageHeader
        title={<span className="flex items-center gap-3"><span className="font-mono">{g.group_code}</span> <StatusBadge status={g.status} /></span>}
        subtitle={tn(g.scheme)}
        actions={<>
          {g.status === 'FORMING' && can('chit.operate') && <Button loading={activate.isPending} onClick={() => activate.mutate()}>{t('chit.activate')}</Button>}
          {g.status === 'ACTIVE' && next && can('chit.operate') && <Button onClick={() => setAuction(true)}><Gavel className="h-4 w-4" />{t('chit.conductAuction')} #{next.month_no}</Button>}
        </>}
      />
      {activate.error ? <div className="mb-4"><ErrorBox error={activate.error} /></div> : null}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('chit.value')} value={inr(g.scheme.chit_value)} />
        <Stat label={t('chit.members')} value={`${g.members.length} / ${g.scheme.member_count}`} />
        <Stat label={t('chit.installment')} value={inr(g.scheme.installment_amount)} />
        <Stat label={t('chit.auctionsDone')} value={`${g.auctions.filter((a: any) => a.status === 'COMPLETED').length} / ${g.scheme.duration_months}`} />
        <Stat label={t('chit.nextAuction')} value={next ? date(next.auction_date) : '—'} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('chit.members')}>
          <DataTable dense rows={g.members} onRowClick={setMember} cols={[
            { key: 't', header: t('chit.ticket'), render: (r) => r.ticket_no },
            { key: 'c', header: t('c.customer'), render: (r) => r.customer.full_name },
            { key: 'a', header: t('c.account'), className: 'font-mono text-xs', render: (r) => r.account.account_no },
            { key: 'p', header: t('chit.prized'), render: (r) => (r.prized_month ? `#${r.prized_month}` : '—') },
            { key: 'due', header: t('chit.dues'), align: 'right', render: (r) => r.installments.filter((i: any) => i.status !== 'PAID' && i.status !== 'WAIVED').length },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
        <Card title={t('chit.auctions')}>
          <DataTable dense rows={g.auctions} cols={[
            { key: 'm', header: '#', render: (r) => r.month_no },
            { key: 'd', header: t('c.date'), render: (r) => date(r.auction_date) },
            { key: 'w', header: t('chit.winner'), render: (r) => (r.winner ? `${r.winner.ticket_no} · ${r.winner.customer.full_name}` : '—') },
            { key: 'disc', header: t('chit.discount'), align: 'right', render: (r) => (r.winning_discount ? inr(r.winning_discount) : '—') },
            { key: 'div', header: t('chit.dividend'), align: 'right', render: (r) => (r.dividend_per_member ? inr(r.dividend_per_member) : '—') },
            { key: 'prize', header: t('chit.prize'), align: 'right', render: (r) => (r.prize_amount ? inr(r.prize_amount) : '—') },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </Card>
      </div>
      <Modal open={!!member} onClose={() => setMember(null)} title={member ? `${t('chit.ticket')} ${member.ticket_no} · ${member.customer.full_name}` : ''} wide>
        {member && (
          <DataTable dense rows={member.installments} cols={[
            { key: 'm', header: '#', render: (r) => r.month_no },
            { key: 'd', header: t('rd.due'), render: (r) => date(r.due_date) },
            { key: 'g', header: t('chit.gross'), align: 'right', render: (r) => inr(r.gross_amount) },
            { key: 'div', header: t('chit.dividend'), align: 'right', render: (r) => inr(r.dividend_amount) },
            { key: 'n', header: t('chit.net'), align: 'right', render: (r) => inr(r.net_amount) },
            { key: 'p', header: t('rd.paidAmount'), align: 'right', render: (r) => inr(r.paid_amount) },
            { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
            { key: 'a', header: '', render: (r) => r.status !== 'PAID' && r.status !== 'WAIVED' && can('chit.operate') && <Button size="sm" onClick={() => setPay({ inst: r, member })}>{t('chit.pay')}</Button> },
          ]} />
        )}
      </Modal>
      {next && <Auction open={auction} onClose={() => setAuction(false)} group={g} monthNo={next.month_no} />}
      <PayInstallment data={pay} onClose={() => setPay(null)} />
    </div>
  );
}

function Auction({ open, onClose, group, monthNo }: { open: boolean; onClose: () => void; group: any; monthNo: number }) {
  const { t } = useI18n();
  const eligible = group.members.filter((m: any) => m.status === 'ACTIVE' && !m.prized_month);
  const [bids, setBids] = useState<Record<number, string>>({});
  const [key] = useState(newIdempotencyKey);
  const maxDisc = (BigInt(Math.round(Number(group.scheme.max_discount_rate) * 100)) * BigInt(group.scheme.chit_value.split('.')[0])) / 10000n;
  const list = Object.entries(bids).filter(([, v]) => v && MONEY_RE.test(v)).map(([memberId, discountAmount]) => ({ memberId: Number(memberId), discountAmount }));
  const m = useAction(() => api.post(`/chit-fund/groups/${group.id}/auctions`, { monthNo, bids: list, idempotencyKey: key }), { success: t('chit.auctionDone'), silentError: true, onDone: onClose });
  return (
    <Modal open={open} onClose={onClose} title={`${t('chit.conductAuction')} #${monthNo}`} wide>
      <div className="space-y-3">
        <Notice>{t('chit.auctionHelp', { max: inr(String(maxDisc)) })}</Notice>
        <div className="max-h-80 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">{t('chit.ticket')}</th><th>{t('c.customer')}</th><th className="text-right">{t('chit.discountBid')}</th></tr></thead>
            <tbody>
              {eligible.map((mb: any) => (
                <tr key={mb.id} className="border-t">
                  <td className="py-1.5">{mb.ticket_no}</td>
                  <td>{mb.customer.full_name}</td>
                  <td className="text-right"><Input className="ml-auto w-32 text-right" inputMode="decimal" value={bids[mb.id] ?? ''} onChange={(e) => setBids({ ...bids, [mb.id]: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0.00" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">{t('chit.noBidsNote')}</p>
        {m.error ? <ErrorBox error={m.error} /> : null}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('chit.conductAuction')}</Button></div>
      </div>
    </Modal>
  );
}

function PayInstallment({ data, onClose }: { data: { inst: any; member: any } | null; onClose: () => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState('CASH');
  const [sav, setSav] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const [receipt, setReceipt] = useState<number | null>(null);
  const m = useAction(() => api.post(`/chit-fund/installments/${data!.inst.id}/pay`, { mode, savingsAccountId: mode === 'SAVINGS_TRANSFER' ? Number(sav) : undefined, idempotencyKey: key }), {
    success: t('rd.paidOk'), silentError: true, onDone: (r: any) => { setKey(newIdempotencyKey()); onClose(); const id = r?.txn?.id ?? r?.transaction?.id ?? r?.id; if (id) setReceipt(id); },
  });
  return (
    <>
      <Modal open={!!data} onClose={onClose} title={t('chit.pay')}>
        {data && (
          <div className="space-y-3">
            <KV cols={2} items={[[t('chit.month'), `#${data.inst.month_no}`], [t('chit.net'), inr(data.inst.net_amount)], [t('rd.paidAmount'), inr(data.inst.paid_amount)], [t('rd.due'), date(data.inst.due_date)]]} />
            <p className="text-xs text-slate-500">{t('chit.lateFeeNote')}</p>
            <ModeSelect value={mode} onChange={setMode} />
            {mode === 'SAVINGS_TRANSFER' && <CustomerAccountSelect customerId={data.member.customer_id} category="SAVINGS" value={sav} onChange={setSav} label={t('fd.fundingAccount')} required />}
            {m.error ? <ErrorBox error={m.error} /> : null}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={mode === 'SAVINGS_TRANSFER' && !sav} onClick={() => m.mutate()}>{t('c.confirm')}</Button></div>
          </div>
        )}
      </Modal>
      <ReceiptModal txnId={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}
