import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet, useList } from '@/lib/hooks';
import { date, dateTime, daysAgoIso, inr, todayIso } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs } from '@/components/ui';
import { DataTable } from '@/components/DataTable';
import { CommentModal } from '@/components/domain';

type Tab = 'tb' | 'journal' | 'gl' | 'coa' | 'mappings' | 'dayclose' | 'recon' | 'fy';

export function LedgerPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('tb');
  return (
    <div>
      <PageHeader title={t('nav.ledger')} subtitle={t('ledger.help')} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'tb', label: t('ledger.trialBalance') }, { id: 'journal', label: t('ledger.journal') }, { id: 'gl', label: t('ledger.gl') },
        { id: 'coa', label: t('ledger.coa') }, { id: 'mappings', label: t('ledger.mappings') }, { id: 'dayclose', label: t('ledger.dayClose') },
        { id: 'recon', label: t('ledger.recon') }, { id: 'fy', label: t('ledger.fy') },
      ]} />
      {tab === 'tb' && <TrialBalance />}
      {tab === 'journal' && <Journal />}
      {tab === 'gl' && <GeneralLedger />}
      {tab === 'coa' && <ChartOfAccounts />}
      {tab === 'mappings' && <Mappings />}
      {tab === 'dayclose' && <DayClose />}
      {tab === 'recon' && <Recon />}
      {tab === 'fy' && <FinancialYears />}
    </div>
  );
}

function TrialBalance() {
  const { t, tn } = useI18n();
  const [asOf, setAsOf] = useState(todayIso());
  const q = useGet<any>('/ledger/trial-balance', { asOf });
  return (
    <Card className="print-area" title={`${t('ledger.trialBalance')} · ${date(asOf)}`} actions={<div className="flex gap-2 print:hidden"><Input type="date" className="w-40" value={asOf} max={todayIso()} onChange={(e) => setAsOf(e.target.value)} /><Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" />{t('c.print')}</Button></div>}>
      {q.error ? <ErrorBox error={q.error} /> : !q.data ? <Spinner /> : (
        <>
          <div className="mb-3"><Notice kind={q.data.balanced ? 'success' : 'warn'}>{q.data.balanced ? t('ledger.balanced') : t('ledger.notBalanced')}</Notice></div>
          <DataTable dense rows={q.data.lines} rowKey={(r) => r.code} cols={[
            { key: 'c', header: t('ledger.code'), className: 'font-mono text-xs', render: (r) => r.code },
            { key: 'n', header: t('c.name'), render: (r) => tn(r) },
            { key: 't', header: t('c.type'), render: (r) => t(`gl.${r.account_type}`) },
            { key: 'dr', header: t('acc.debit'), align: 'right', render: (r) => (r.debitBalance !== '0.00' ? inr(r.debitBalance) : '') },
            { key: 'cr', header: t('acc.credit'), align: 'right', render: (r) => (r.creditBalance !== '0.00' ? inr(r.creditBalance) : '') },
          ]} footer={<tr><td colSpan={3} className="px-3 py-2 text-right text-xs uppercase text-slate-500">{t('c.total')}</td><td className="px-3 py-2 text-right tabular-nums">{inr(q.data.totalDebit)}</td><td className="px-3 py-2 text-right tabular-nums">{inr(q.data.totalCredit)}</td></tr>} />
        </>
      )}
    </Card>
  );
}

function useLedgerAccounts() {
  return useGet<any[]>('/ledger/accounts');
}

function Journal() {
  const { t, tn } = useI18n();
  const [from, setFrom] = useState(daysAgoIso(7));
  const [to, setTo] = useState(todayIso());
  const [gl, setGl] = useState('');
  const accounts = useLedgerAccounts();
  const list = useList<any>('/ledger/journal', { from, to, ledgerAccountId: gl || undefined });
  const name = (id: number) => { const a = accounts.data?.find((x) => x.id === id); return a ? `${a.code} ${tn(a)}` : `#${id}`; };
  return (
    <Card title={t('ledger.journal')} actions={<div className="flex flex-wrap gap-2">
      <Select className="w-56" value={gl} onChange={(e) => setGl(e.target.value)}>
        <option value="">{t('ledger.allAccounts')}</option>
        {accounts.data?.filter((a) => a.is_postable).map((a) => <option key={a.id} value={a.id}>{a.code} · {tn(a)}</option>)}
      </Select>
      <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
      <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
    </div>}>
      {list.error ? <ErrorBox error={list.error} /> : list.isLoading ? <Spinner /> : (
        <div className="space-y-3">
          {list.rows.map((je) => (
            <div key={je.id} className="rounded-md border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-sm">
                <div><span className="font-mono text-xs">{je.entry_no}</span> · {date(je.business_date)} · {je.narration}</div>
                <div className="text-xs text-slate-500">{je.transaction ? <Link className="text-brand-700 hover:underline" to={`/transactions/${je.transaction_id}`}>{je.transaction.txn_no}</Link> : '—'}{je.reversal_of_entry_id && ` · ${t('ledger.reversalEntry')}`}</div>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {je.lines.map((l: any) => (
                    <tr key={l.id} className="border-t border-slate-100">
                      <td className={l.credit !== '0' ? 'py-1 pl-10' : 'py-1 pl-3'}>{l.ledger_account ? `${l.ledger_account.code} ${tn(l.ledger_account)}` : name(l.ledger_account_id)}{l.account && <span className="ml-1 font-mono text-xs text-slate-500">({l.account.account_no})</span>}</td>
                      <td className="w-36 px-3 text-right tabular-nums">{l.debit !== '0' ? inr(l.debit) : ''}</td>
                      <td className="w-36 px-3 text-right tabular-nums">{l.credit !== '0' ? inr(l.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {!list.rows.length && <p className="py-6 text-center text-sm text-slate-500">{t('c.noData')}</p>}
          {list.meta && list.meta.totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs text-slate-500">
              {t('c.page')} {list.meta.page} / {list.meta.totalPages}
              <Button size="sm" variant="secondary" disabled={list.page <= 1} onClick={() => list.setPage(list.page - 1)}>{t('c.prev')}</Button>
              <Button size="sm" variant="secondary" disabled={list.page >= list.meta.totalPages} onClick={() => list.setPage(list.page + 1)}>{t('c.next')}</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function GeneralLedger() {
  const { t, tn } = useI18n();
  const accounts = useLedgerAccounts();
  const [id, setId] = useState('');
  const [from, setFrom] = useState(daysAgoIso(30));
  const [to, setTo] = useState(todayIso());
  const q = useGet<any>(id ? `/ledger/general-ledger/${id}` : null, { from, to });
  return (
    <Card className="print-area" title={t('ledger.gl')} actions={<div className="flex flex-wrap gap-2 print:hidden">
      <Select className="w-64" value={id} onChange={(e) => setId(e.target.value)}>
        <option value="">{t('c.select')}</option>
        {accounts.data?.filter((a) => a.is_postable).map((a) => <option key={a.id} value={a.id}>{a.code} · {tn(a)}</option>)}
      </Select>
      <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
      <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
      <Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /></Button>
    </div>}>
      {!id ? <p className="text-sm text-slate-500">{t('ledger.pickAccount')}</p> : q.error ? <ErrorBox error={q.error} /> : !q.data ? <Spinner /> : (
        <>
          <div className="mb-3 text-sm"><b>{q.data.ledgerAccount.code} · {tn(q.data.ledgerAccount)}</b> ({t(`gl.${q.data.ledgerAccount.account_type}`)}, {t('ledger.normal')} {q.data.ledgerAccount.normal_balance}) · {t('acc.opening')}: <b>{inr(q.data.openingBalance)}</b> · {t('acc.closing')}: <b>{inr(q.data.closingBalance)}</b></div>
          <DataTable dense rows={q.data.lines} cols={[
            { key: 'd', header: t('c.date'), render: (r) => date(r.journal_entry.business_date) },
            { key: 'e', header: t('ledger.entry'), className: 'font-mono text-xs', render: (r) => r.journal_entry.entry_no },
            { key: 'n', header: t('c.narration'), render: (r) => <>{r.narration ?? r.journal_entry.narration}{r.account && <span className="ml-1 font-mono text-xs text-slate-500">({r.account.account_no})</span>}</> },
            { key: 'dr', header: t('acc.debit'), align: 'right', render: (r) => (r.debit !== '0' ? inr(r.debit) : '') },
            { key: 'cr', header: t('acc.credit'), align: 'right', render: (r) => (r.credit !== '0' ? inr(r.credit) : '') },
            { key: 'b', header: t('c.balance'), align: 'right', render: (r) => inr(r.balance) },
          ]} />
        </>
      )}
    </Card>
  );
}

function ChartOfAccounts() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const q = useLedgerAccounts();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ code: '', name: '', nameMr: '', accountType: 'ASSET', parentId: '', isPostable: true });
  const m = useAction(() => api.post('/ledger/accounts', { ...v, nameMr: v.nameMr || undefined, parentId: v.parentId ? Number(v.parentId) : undefined }), { success: t('c.saved'), silentError: true, onDone: () => setOpen(false) });
  const rows = q.data ?? [];
  const depth = (a: any): number => (a.parent_id ? 1 + depth(rows.find((x) => x.id === a.parent_id) ?? {}) : 0);
  return (
    <Card title={t('ledger.coa')} actions={can('ledger.manage') && <Button size="sm" onClick={() => setOpen(true)}>{t('c.new')}</Button>}>
      <DataTable dense rows={rows} loading={q.isLoading} error={q.error} cols={[
        { key: 'c', header: t('ledger.code'), className: 'font-mono text-xs', render: (r) => r.code },
        { key: 'n', header: t('c.name'), render: (r) => <span style={{ paddingLeft: depth(r) * 16 }} className={r.is_postable ? '' : 'font-semibold'}>{tn(r)}</span> },
        { key: 't', header: t('c.type'), render: (r) => t(`gl.${r.account_type}`) },
        { key: 'nb', header: t('ledger.normal'), render: (r) => r.normal_balance },
        { key: 'p', header: t('ledger.postable'), render: (r) => (r.is_postable ? t('c.yes') : t('c.no')) },
        { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> },
      ]} />
      <Modal open={open} onClose={() => setOpen(false)} title={t('ledger.newAccount')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('ledger.code')} required hint="4–10 digits"><Input value={v.code} onChange={(e) => setV({ ...v, code: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('c.type')} required><Select value={v.accountType} onChange={(e) => setV({ ...v, accountType: e.target.value })}>{['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'].map((x) => <option key={x} value={x}>{t(`gl.${x}`)}</option>)}</Select></Field>
          <Field label={`${t('c.name')} (English)`} required className="sm:col-span-2"><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label={`${t('c.name')} (मराठी)`} className="sm:col-span-2"><Input value={v.nameMr} onChange={(e) => setV({ ...v, nameMr: e.target.value })} /></Field>
          <Field label={t('ledger.parent')}><Select value={v.parentId} onChange={(e) => setV({ ...v, parentId: e.target.value })}><option value="">—</option>{rows.filter((a) => !a.is_postable && a.account_type === v.accountType).map((a) => <option key={a.id} value={a.id}>{a.code} · {tn(a)}</option>)}</Select></Field>
          <label className="flex items-center gap-2 self-end py-2 text-sm"><input type="checkbox" checked={v.isPostable} onChange={(e) => setV({ ...v, isPostable: e.target.checked })} />{t('ledger.postable')}</label>
        </div>
        {m.error ? <div className="mt-3"><ErrorBox error={m.error} /></div> : null}
        <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>{t('c.cancel')}</Button><Button loading={m.isPending} disabled={!/^\d{4,10}$/.test(v.code) || v.name.trim().length < 3} onClick={() => m.mutate()}>{t('c.save')}</Button></div>
      </Modal>
    </Card>
  );
}

function Mappings() {
  const { t, tn } = useI18n();
  const { can } = useAuth();
  const q = useGet<any[]>('/ledger/mappings');
  const accounts = useLedgerAccounts();
  const [edit, setEdit] = useState<{ key: string; id: string } | null>(null);
  const m = useAction(() => api.put(`/ledger/mappings/${edit!.key}`, { ledgerAccountId: Number(edit!.id) }), { success: t('c.saved'), onDone: () => setEdit(null) });
  return (
    <Card title={t('ledger.mappings')}>
      <Notice>{t('ledger.mappingsHelp')}</Notice>
      <div className="mt-3">
        <DataTable dense rows={q.data ?? []} loading={q.isLoading} error={q.error} cols={[
          { key: 'k', header: t('ledger.mappingKey'), className: 'font-mono text-xs', render: (r) => r.mapping_key },
          { key: 'd', header: t('c.details'), render: (r) => r.description ?? '—' },
          { key: 'a', header: t('ledger.account'), render: (r) => edit?.key === r.mapping_key ? (
            <div className="flex gap-2">
              <Select value={edit?.id ?? ''} onChange={(e) => setEdit({ key: r.mapping_key, id: e.target.value })}>
                {accounts.data?.filter((a) => a.is_postable && a.is_active).map((a) => <option key={a.id} value={a.id}>{a.code} · {tn(a)}</option>)}
              </Select>
              <Button size="sm" loading={m.isPending} onClick={() => m.mutate()}>{t('c.save')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>{t('c.cancel')}</Button>
            </div>
          ) : `${r.ledger_account.code} · ${tn(r.ledger_account)}` },
          { key: 'x', header: '', render: (r) => can('ledger.manage') && edit?.key !== r.mapping_key && <Button size="sm" variant="secondary" onClick={() => setEdit({ key: r.mapping_key, id: String(r.ledger_account_id) })}>{t('c.edit')}</Button> },
        ]} />
      </div>
    </Card>
  );
}

function DayClose() {
  const { t } = useI18n();
  const { can } = useAuth();
  const list = useList<any>('/ledger/day-closings', {});
  const [d, setD] = useState(todayIso());
  const [remarks, setRemarks] = useState('');
  const [reopen, setReopen] = useState<number | null>(null);
  const close = useAction(() => api.post('/ledger/day-close', { date: d, remarks: remarks || undefined }), { success: t('ledger.dayClosed') });
  const ro = useAction((reason: string) => api.post(`/ledger/day-closings/${reopen}/reopen`, { reason }), { success: t('c.saved'), silentError: true, onDone: () => setReopen(null) });
  return (
    <div className="space-y-5">
      {can('ledger.day_close') && (
        <Card title={t('ledger.dayClose')}>
          <Notice>{t('ledger.dayCloseHelp')}</Notice>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label={t('c.date')}><Input type="date" value={d} max={todayIso()} onChange={(e) => setD(e.target.value)} /></Field>
            <Field label={t('c.remarks')} className="min-w-64 flex-1"><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={255} /></Field>
            <Button loading={close.isPending} onClick={() => close.mutate()}>{t('ledger.closeDay')}</Button>
          </div>
          {close.error ? <div className="mt-3"><ErrorBox error={close.error} /></div> : null}
        </Card>
      )}
      <Card title={t('ledger.closings')}>
        <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
          { key: 'd', header: t('c.date'), render: (r) => date(r.business_date) },
          { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'n', header: '#', align: 'right', render: (r) => r.txn_count },
          { key: 'dr', header: t('acc.totalDebit'), align: 'right', render: (r) => inr(r.total_debit) },
          { key: 'cr', header: t('acc.totalCredit'), align: 'right', render: (r) => inr(r.total_credit) },
          { key: 'ce', header: t('cash.expected'), align: 'right', render: (r) => inr(r.cash_expected) },
          { key: 'ca', header: t('cash.actual'), align: 'right', render: (r) => inr(r.cash_actual) },
          { key: 'at', header: t('ledger.closedAt'), render: (r) => dateTime(r.closed_at) },
          { key: 'x', header: '', render: (r) => r.status === 'CLOSED' && can('ledger.manage') && <Button size="sm" variant="secondary" onClick={() => setReopen(r.id)}>{t('ledger.reopen')}</Button> },
        ]} />
      </Card>
      <CommentModal open={reopen !== null} title={t('ledger.reopen')} variant="danger" required minLength={5} label={t('c.reason')} onClose={() => setReopen(null)} busy={ro.isPending} error={ro.error} onSubmit={(c) => ro.mutate(c)} />
    </div>
  );
}

function Recon() {
  const { t } = useI18n();
  const { can } = useAuth();
  const list = useList<any>('/ledger/reconciliations', {});
  const run = useAction(() => api.post('/ledger/reconcile'), { success: (r: any) => `${t('ledger.reconDone')}: ${t(`s.${r.status}`)}` });
  return (
    <Card title={t('ledger.recon')} actions={can('ledger.reconcile') && <Button size="sm" loading={run.isPending} onClick={() => run.mutate()}><RefreshCw className="h-3.5 w-3.5" />{t('ledger.runRecon')}</Button>}>
      <p className="mb-3 text-sm text-slate-600">{t('ledger.reconHelp')}</p>
      <DataTable rows={list.rows} meta={list.meta} error={list.error} loading={list.isFetching} onPage={list.setPage} cols={[
        { key: 'd', header: t('c.date'), render: (r) => dateTime(r.created_at) },
        { key: 't', header: t('c.type'), render: (r) => r.run_type },
        { key: 's', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        { key: 'c', header: t('ledger.checked'), align: 'right', render: (r) => r.checked_count },
        { key: 'm', header: t('ledger.mismatches'), align: 'right', render: (r) => <span className={r.mismatch_count ? 'font-semibold text-red-700' : ''}>{r.mismatch_count}</span> },
        { key: 'x', header: t('c.details'), render: (r) => <details><summary className="cursor-pointer text-xs text-brand-700">JSON</summary><pre className="max-w-md overflow-x-auto whitespace-pre-wrap text-[11px]">{typeof r.details === 'string' ? r.details : JSON.stringify(r.details, null, 1)}</pre></details> },
      ]} />
    </Card>
  );
}

function FinancialYears() {
  const { t } = useI18n();
  const q = useGet<any[]>('/ledger/financial-years');
  return (
    <Card title={t('ledger.fy')}>
      <DataTable rows={q.data ?? []} loading={q.isLoading} error={q.error} cols={[
        { key: 'c', header: t('ledger.code'), render: (r) => r.code },
        { key: 's', header: t('fd.startDate'), render: (r) => date(r.start_date) },
        { key: 'e', header: t('ledger.endDate'), render: (r) => date(r.end_date) },
        { key: 'st', header: t('c.status'), render: (r) => <StatusBadge status={r.status} /> },
        { key: 'cl', header: t('ledger.closedAt'), render: (r) => dateTime(r.closed_at) },
      ]} />
    </Card>
  );
}
