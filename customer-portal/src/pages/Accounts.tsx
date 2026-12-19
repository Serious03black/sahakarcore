import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, FileText } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet } from '@/lib/hooks';
import { date, daysAgoIso, inr, pct, sumMoney, todayIso } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, KV, Notice, PageHeader, Spinner, StatusBadge, Tabs, useToast } from '@/components/ui';
import { BackLink, EntryRow, List, RowLink, SavingsSelect, accountLink } from '@/components/domain';

export function AccountsPage() {
  const { t, tn } = useI18n();
  const q = useGet<any[]>('/me/accounts');
  const [closed, setClosed] = useState(false);
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const rows = q.data.filter((a) => closed || !['CLOSED', 'PREMATURE_CLOSED'].includes(a.status));
  return (
    <div>
      <PageHeader title={t('nav.accounts')} actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{t('acc.showClosed')}</label>} />
      {!rows.length ? <Card><Empty>{t('acc.none')}</Empty></Card> : (
        <List>
          {rows.map((a) => (
            <RowLink key={a.id} to={accountLink(a.account_type?.category, a.id)} title={tn(a.account_type)} sub={a.account_no}
              right={inr(a.account_type?.category === 'LOAN' ? a.ledgerBalance : a.availableBalance)}
              rightSub={a.status !== 'ACTIVE' ? <StatusBadge status={a.status} /> : a.account_type?.category === 'LOAN' ? t('loan.outstanding') : t('c.available')} />
          ))}
        </List>
      )}
      <div className="mt-4 text-center"><Link to="/products" className="text-sm text-brand-700 hover:underline">{t('acc.openNew')}</Link></div>
    </div>
  );
}

/** Statement for any own account, from the server's double-entry statement (exact debit/credit/balance). */
export function Statement({ accountId }: { accountId: number }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [from, setFrom] = useState(daysAgoIso(30));
  const [to, setTo] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const s = useGet<any>(`/me/accounts/${accountId}/statement`, { from, to });
  const pdf = async () => {
    setBusy(true);
    try { await api.download(`/me/accounts/${accountId}/statement.pdf`, `statement-${from}-${to}.pdf`, { from, to, lang }); } catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('c.from')}><Input type="date" className="h-11" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t('c.to')}><Input type="date" className="h-11" value={to} min={from} max={todayIso()} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <Button variant="secondary" className="w-full" loading={busy} onClick={pdf}><Download className="h-4 w-4" />{t('acc.downloadPdf')}</Button>
      {s.error ? <ErrorBox error={s.error} /> : !s.data ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('acc.opening')}</div><div className="font-semibold tabular-nums">{inr(s.data.openingBalance)}</div></div>
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('acc.closing')}</div><div className="font-semibold tabular-nums">{inr(s.data.closingBalance)}</div></div>
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('acc.totalCredit')}</div><div className="font-semibold tabular-nums text-emerald-700">{inr(s.data.totalCredit)}</div></div>
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('acc.totalDebit')}</div><div className="font-semibold tabular-nums">{inr(s.data.totalDebit)}</div></div>
          </div>
          {!s.data.entries.length ? <Card><Empty>{t('txn.noneInPeriod')}</Empty></Card> : <List>{[...s.data.entries].reverse().map((e: any, i: number) => <EntryRow key={`${e.entryNo}-${i}`} e={e} />)}</List>}
        </>
      )}
    </div>
  );
}

export function AccountDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const a = useGet<any>(`/me/accounts/${id}`);
  const [tab, setTab] = useState<'statement' | 'details'>('statement');
  if (a.error) return <><BackLink to="/accounts" /><ErrorBox error={a.error} /></>;
  if (!a.data) return <Spinner />;
  const x = a.data;
  const cat = x.account_type?.category;
  return (
    <div className="space-y-4">
      <BackLink to="/accounts" />
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <div className="flex items-start justify-between gap-2">
          <div><div className="text-sm text-slate-500">{tn(x.account_type)}</div><div className="font-mono text-sm">{x.account_no}</div></div>
          <StatusBadge status={x.status} />
        </div>
        <div className="mt-3 text-xs text-slate-500">{cat === 'LOAN' ? t('loan.outstanding') : t('c.available')}</div>
        <div className="text-2xl font-semibold tabular-nums">{inr(cat === 'LOAN' ? x.ledgerBalance : x.availableBalance)}</div>
        {x.holdAmount !== '0.00' && <div className="mt-1 text-xs text-slate-500">{t('c.ledgerBalance')} {inr(x.ledgerBalance)} · {t('c.hold')} {inr(x.holdAmount)}</div>}
        {cat !== 'SAVINGS' && <Link to={accountLink(cat, x.id)} className="mt-2 inline-block text-sm text-brand-700 hover:underline">{t('acc.productDetails')} →</Link>}
      </div>
      {x.status === 'FROZEN' && <Notice kind="warn">{t('acc.frozenNotice')}</Notice>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'statement', label: t('acc.statement') }, { id: 'details', label: t('c.details') }]} />
      {tab === 'statement' ? <Statement accountId={x.id} /> : (
        <div className="space-y-4">
          <Card><KV cols={2} items={[[t('acc.openedOn'), date(x.opened_on)], [t('acc.minBalance'), inr(x.minimum_balance)], [t('c.ledgerBalance'), inr(x.ledgerBalance)], [t('c.hold'), inr(x.holdAmount)]]} /></Card>
          {x.holds.length > 0 && (
            <Card title={t('acc.holds')}>
              <ul className="space-y-1 text-sm">{x.holds.map((h: any) => <li key={h.id} className="flex justify-between"><span>{h.reason}</span><span className="tabular-nums">{inr(h.amount)}</span></li>)}</ul>
            </Card>
          )}
          <Card title={t('cust.nominees')}>
            {!x.nominees.length ? <p className="text-sm text-slate-500">{t('acc.noNominee')}</p> : (
              <ul className="space-y-1 text-sm">{x.nominees.map((n: any) => <li key={n.id}>{n.full_name} · {n.relationship} · {n.share_percent}%</li>)}</ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function Header({ title, no, status }: { title: string; no?: string; status?: string }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-2">
      <div><h1 className="text-lg font-semibold">{title}</h1><div className="font-mono text-sm text-slate-500">{no}</div></div>
      <StatusBadge status={status} />
    </div>
  );
}

export function FdPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const q = useGet<any>(`/me/fd/${id}`);
  if (q.error) return <><BackLink to="/accounts" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const x = q.data;
  const pq = x.prematureClosureEstimate;
  return (
    <div className="space-y-4">
      <BackLink to="/accounts" />
      <Header title={tn(x.scheme)} no={x.account?.account_no} status={x.status} />
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('fd.principal')}</div><div className="text-lg font-semibold tabular-nums">{inr(x.principal)}</div></div>
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('fd.maturityAmount')}</div><div className="text-lg font-semibold tabular-nums text-emerald-700">{inr(x.maturity_amount)}</div></div>
      </div>
      <Card>
        <KV cols={2} items={[
          [t('c.rate'), pct(x.interest_rate)], [t('fd.compounding'), t(`comp.${x.compounding}`)],
          [t('fd.startDate'), date(x.start_date)], [t('fd.maturityDate'), date(x.maturity_date)],
          [t('c.tenure'), x.tenure_months], [t('fd.autoRenew'), x.auto_renew ? t('c.yes') : t('c.no')],
          [t('fd.payoutAccount'), x.payout_account?.account_no ?? '—'],
          ...(x.closed_on ? [[t('fd.closedOn'), date(x.closed_on)], [t('fd.closureAmount'), inr(x.closure_amount)]] as [string, string][] : []),
        ]} />
      </Card>
      {x.status === 'PENDING_FUNDING' && <Notice kind="warn">{t('fd.pendingFunding')}</Notice>}
      {x.status === 'ACTIVE' && pq && (
        <Card title={t('fd.prematureQuote')}>
          <KV cols={2} items={[[t('fd.monthsCompleted'), pq.monthsCompleted], [t('fd.effectiveRate'), pct(pq.effectiveRate)], [t('fd.interest'), inr(pq.interest)], [t('fd.payout'), inr(pq.payout)]]} />
          <p className="mt-3 text-xs text-slate-500">{t('fd.prematureVisit')}</p>
        </Card>
      )}
      <Link to={`/accounts/${x.account_id}`} className="flex items-center gap-2 text-sm text-brand-700"><FileText className="h-4 w-4" />{t('acc.statement')}</Link>
    </div>
  );
}

export function RdPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const q = useGet<any>(`/me/rd/${id}`);
  const [count, setCount] = useState('1');
  const [savings, setSavings] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const unpaid = useMemo(() => (q.data?.installments ?? []).filter((i: any) => i.status !== 'PAID' && i.status !== 'WAIVED'), [q.data]);
  const n = Math.max(0, Math.min(Number(count) || 0, unpaid.length));
  const preview = sumMoney(unpaid.slice(0, n).flatMap((i: any) => [i.amount, i.livePenalty]));
  const pay = useAction(() => api.post(`/me/rd/${id}/pay`, { count: n, savingsAccountId: Number(savings), idempotencyKey: key }), {
    success: t('rd.paidOk'),
    onDone: () => { setKey(newIdempotencyKey()); setCount('1'); },
  });
  if (q.error) return <><BackLink to="/accounts" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const x = q.data;
  return (
    <div className="space-y-4">
      <BackLink to="/accounts" />
      <Header title={tn(x.scheme)} no={x.account?.account_no} status={x.status} />
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('rd.totalDeposited')}</div><div className="text-lg font-semibold tabular-nums">{inr(x.ledgerBalance)}</div></div>
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('rd.expectedMaturity')}</div><div className="text-lg font-semibold tabular-nums text-emerald-700">{inr(x.expected_maturity)}</div></div>
      </div>
      <Card>
        <KV cols={2} items={[
          [t('rd.installment'), inr(x.installment_amount)], [t('c.rate'), pct(x.interest_rate)],
          [t('fd.startDate'), date(x.start_date)], [t('fd.maturityDate'), date(x.maturity_date)],
          [t('rd.paid'), `${x.paidInstallments} / ${x.tenure_months}`], [t('rd.missed'), x.missedInstallments],
        ]} />
      </Card>
      {x.exceedsMissLimit && <Notice kind="warn">{t('rd.missLimit', { n: x.scheme.max_missed_installments })}</Notice>}
      {x.status === 'ACTIVE' && unpaid.length > 0 && (
        <Card title={t('rd.payInstallment')}>
          <div className="space-y-3">
            <Field label={t('rd.count')} hint={t('rd.countHint', { n: unpaid.length })}>
              <Input className="h-11" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 2))} />
            </Field>
            <SavingsSelect value={savings} onChange={setSavings} />
            <div className="flex justify-between rounded-lg bg-slate-50 p-3 text-sm"><span>{t('rd.payable')}</span><span className="font-semibold tabular-nums">{inr(preview)}</span></div>
            <p className="text-xs text-slate-500">{t('rd.payNote')}</p>
            <Button className="h-11 w-full" disabled={!n || !savings} loading={pay.isPending} onClick={() => pay.mutate()}>{t('rd.payNow')}</Button>
          </div>
        </Card>
      )}
      <Card title={t('rd.schedule')} bodyClass="p-0">
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">{t('rd.due')}</th><th className="px-3 py-2 text-right">{t('c.amount')}</th><th className="px-3 py-2 text-right">{t('rd.penalty')}</th><th className="px-3 py-2 text-right">{t('c.status')}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {x.installments.map((i: any) => (
                <tr key={i.id}><td className="px-3 py-2">{i.installment_no}</td><td className="px-3 py-2">{date(i.due_date)}</td><td className="px-3 py-2 text-right tabular-nums">{inr(i.amount)}</td><td className="px-3 py-2 text-right tabular-nums">{i.livePenalty !== '0.00' ? inr(i.livePenalty) : '—'}</td><td className="px-3 py-2 text-right"><StatusBadge status={i.overdue && i.status !== 'PAID' ? 'OVERDUE' : i.status} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Link to={`/accounts/${x.account_id}`} className="flex items-center gap-2 text-sm text-brand-700"><FileText className="h-4 w-4" />{t('acc.statement')}</Link>
    </div>
  );
}

export function DdPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const q = useGet<any>(`/me/daily-deposit/${id}`);
  if (q.error) return <><BackLink to="/accounts" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const x = q.data;
  return (
    <div className="space-y-4">
      <BackLink to="/accounts" />
      <Header title={tn(x.scheme)} no={x.account?.account_no} status={x.status} />
      <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('dd.balance')}</div><div className="text-2xl font-semibold tabular-nums">{inr(x.ledgerBalance)}</div></div>
      <Card>
        <KV cols={2} items={[
          [t('dd.dailyAmount'), inr(x.daily_amount)], [t('c.rate'), pct(x.interest_rate)],
          [t('fd.startDate'), date(x.start_date)], [t('fd.maturityDate'), date(x.maturity_date)],
          [t('dd.agent'), x.agent?.full_name ?? '—'], [t('dd.missedDays'), x.missedDates?.length ?? 0],
        ]} />
      </Card>
      <Card title={t('dd.collections')} bodyClass="p-0">
        {!x.collections.length ? <Empty>{t('dd.noCollections')}</Empty> : (
          <List className="rounded-none border-0 shadow-none">
            {x.collections.map((c: any, i: number) => <RowLink key={i} title={date(c.collection_date)} right={inr(c.amount)} />)}
          </List>
        )}
      </Card>
      <Link to={`/accounts/${x.account_id}`} className="flex items-center gap-2 text-sm text-brand-700"><FileText className="h-4 w-4" />{t('acc.statement')}</Link>
    </div>
  );
}

export function ChitsPage() {
  const { t, tn } = useI18n();
  const q = useGet<any[]>('/me/chits');
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <PageHeader title={t('nav.chits')} />
      {!q.data.length ? <Card><Empty>{t('chit.none')}</Empty></Card> : q.data.map((m) => {
        const due = m.installments.filter((i: any) => i.status !== 'PAID' && i.status !== 'WAIVED');
        return (
          <Card key={m.id} title={`${tn(m.group.scheme)} · ${m.group.group_code}`} actions={<StatusBadge status={m.status} />}>
            <KV cols={2} items={[
              [t('chit.ticket'), m.ticket_no], [t('c.accountNo'), m.account?.account_no],
              [t('chit.value'), inr(m.group.scheme.chit_value)], [t('chit.installment'), inr(m.group.scheme.installment_amount)],
              [t('chit.duration'), `${m.group.scheme.duration_months} ${t('c.months')}`], [t('chit.auctionDay'), m.group.auction_day],
              [t('chit.prizedMonth'), m.prized_month ?? '—'], [t('chit.dues'), due.length ? inr(sumMoney(due.map((i: any) => sumMoney([i.net_amount, i.late_fee, `-${i.paid_amount}`])))) : '—'],
            ]} />
            {m.group.auctions.length > 0 && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-brand-700">{t('chit.auctions')} ({m.group.auctions.length})</summary>
                <table className="mt-2 w-full text-xs">
                  <thead className="text-slate-500"><tr><th className="py-1 text-left">{t('chit.month')}</th><th className="text-right">{t('chit.discount')}</th><th className="text-right">{t('chit.dividend')}</th><th className="text-right">{t('chit.prize')}</th></tr></thead>
                  <tbody>{m.group.auctions.map((a: any) => <tr key={a.month_no} className="border-t border-slate-100"><td className="py-1">{a.month_no}</td><td className="text-right tabular-nums">{inr(a.winning_discount)}</td><td className="text-right tabular-nums">{inr(a.dividend_per_member)}</td><td className="text-right tabular-nums">{inr(a.prize_amount)}</td></tr>)}</tbody>
                </table>
              </details>
            )}
            {m.installments.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-brand-700">{t('chit.myInstallments')}</summary>
                <ul className="mt-2 divide-y divide-slate-100 text-xs">
                  {m.installments.map((i: any) => <li key={i.id} className="flex items-center justify-between py-1.5"><span>{t('chit.month')} {i.month_no} · {date(i.due_date)}</span><span className="flex items-center gap-2 tabular-nums">{inr(i.net_amount)}<StatusBadge status={i.status} /></span></li>)}
                </ul>
              </details>
            )}
            <p className="mt-3 text-xs text-slate-500">{t('chit.payAtBranch')}</p>
          </Card>
        );
      })}
    </div>
  );
}
