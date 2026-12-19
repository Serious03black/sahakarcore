import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Calculator, FileText, Plus } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet } from '@/lib/hooks';
import { cmpMoney, date, inr, isMoney, pct } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, KV, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs, Textarea } from '@/components/ui';
import { BackLink, List, MoneyField, RowLink, SavingsSelect } from '@/components/domain';

export function LoansPage() {
  const { t, tn } = useI18n();
  const q = useGet<any[]>('/me/loans');
  return (
    <div>
      <PageHeader title={t('nav.loans')} actions={<>
        <Link to="/loans/emi-calculator"><Button variant="secondary" size="sm"><Calculator className="h-4 w-4" />{t('nav.emi')}</Button></Link>
        <Link to="/loans/apply"><Button size="sm"><Plus className="h-4 w-4" />{t('nav.applyLoan')}</Button></Link>
      </>} />
      {q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <Spinner /> : !q.data.length ? <Card><Empty>{t('loan.none')}</Empty></Card> : (
        <List>
          {q.data.map((l) => (
            <RowLink key={l.id} to={`/loans/${l.id}`} title={tn(l.scheme)} sub={`${l.account?.account_no} · ${t('loan.emi')} ${inr(l.emi_amount)}`}
              right={inr(l.outstanding)} rightSub={l.status === 'ACTIVE' ? t('loan.outstanding') : <StatusBadge status={l.status} />} />
          ))}
        </List>
      )}
      <div className="mt-4 text-center"><Link to="/applications" className="text-sm text-brand-700 hover:underline">{t('loan.myApplications')}</Link></div>
    </div>
  );
}

export function LoanDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const q = useGet<any>(`/me/loans/${id}`);
  const [tab, setTab] = useState<'pay' | 'schedule' | 'history'>('pay');
  const [amount, setAmount] = useState('');
  const [savings, setSavings] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const repay = useAction(() => api.post(`/me/loans/${id}/repay`, { amount: amount.trim(), savingsAccountId: Number(savings), idempotencyKey: key }), {
    success: t('loan.repaid'),
    onDone: () => { setKey(newIdempotencyKey()); setAmount(''); },
  });
  if (q.error) return <><BackLink to="/loans" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const x = q.data;
  const p = x.position;
  const active = x.status === 'ACTIVE';
  const tooMuch = isMoney(amount) && cmpMoney(amount.trim(), p.maxPayable) > 0;
  return (
    <div className="space-y-4">
      <BackLink to="/loans" />
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-lg font-semibold">{tn(x.scheme)}</h1><div className="font-mono text-sm text-slate-500">{x.account?.account_no}</div></div>
        <StatusBadge status={x.status} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('loan.principalOutstanding')}</div><div className="text-lg font-semibold tabular-nums">{inr(p.outstandingPrincipal)}</div></div>
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{t('loan.dueNow')}</div><div className="text-lg font-semibold tabular-nums">{inr(p.totalDueNow)}</div></div>
      </div>
      {p.overdueAmount !== '0.00' && <Notice kind="warn">{t('loan.overdueNotice', { amount: inr(p.overdueAmount) })}</Notice>}
      <Card>
        <KV cols={2} items={[
          [t('loan.principal'), inr(x.principal)], [t('c.rate'), pct(x.interest_rate)],
          [t('loan.emi'), inr(x.emi_amount)], [t('c.tenure'), x.tenure_months],
          [t('loan.disbursedOn'), date(x.disbursed_on)], [t('loan.nextDue'), p.nextDue ? `${date(p.nextDue.due_date)} · ${inr(p.nextDue.emi_amount)}` : '—'],
          [t('loan.method'), t(`method.${x.interest_method}`)], [t('loan.penaltyDue'), inr(p.penaltyDue)],
        ]} />
      </Card>
      <Tabs value={tab} onChange={setTab} tabs={[...(active ? [{ id: 'pay' as const, label: t('loan.repay') }] : []), { id: 'schedule', label: t('loan.schedule') }, { id: 'history', label: t('loan.repayments') }]} />
      {tab === 'pay' && active && (
        <Card>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {p.totalDueNow !== '0.00' && <Button size="sm" variant="secondary" onClick={() => setAmount(p.totalDueNow)}>{t('loan.payDue')} {inr(p.totalDueNow)}</Button>}
              {p.nextDue && <Button size="sm" variant="secondary" onClick={() => setAmount(p.nextDue.emi_amount)}>{t('loan.payEmi')} {inr(p.nextDue.emi_amount)}</Button>}
            </div>
            <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} hint={tooMuch ? t('loan.maxPayableIs', { amount: inr(p.maxPayable) }) : undefined} />
            <SavingsSelect value={savings} onChange={setSavings} />
            <p className="text-xs text-slate-500">{t('loan.allocationNote')}</p>
            <Button className="h-11 w-full" disabled={!isMoney(amount) || tooMuch || !savings} loading={repay.isPending} onClick={() => repay.mutate()}>{t('loan.payNow')}</Button>
          </div>
          {x.foreclosureQuote && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="mb-2 text-sm font-medium">{t('loan.foreclosureQuote')}</div>
              <KV cols={2} items={[[t('loan.principal'), inr(x.foreclosureQuote.outstandingPrincipal)], [t('loan.interestDue'), inr(x.foreclosureQuote.interestDue)], [t('loan.accrued'), inr(x.foreclosureQuote.accruedInterest)], [t('loan.foreclosureCharge'), inr(x.foreclosureQuote.foreclosureCharge)], [t('c.total'), inr(x.foreclosureQuote.total)]]} />
              <p className="mt-2 text-xs text-slate-500">{t('loan.forecloseAtBranch')}</p>
            </div>
          )}
        </Card>
      )}
      {tab === 'schedule' && (
        <Card bodyClass="p-0">
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-2 py-2 text-left">#</th><th className="px-2 py-2 text-left">{t('rd.due')}</th><th className="px-2 py-2 text-right">{t('loan.emi')}</th><th className="px-2 py-2 text-right">{t('loan.principal')}</th><th className="px-2 py-2 text-right">{t('fd.interest')}</th><th className="px-2 py-2 text-right">{t('c.status')}</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {p.rows.map((r: any) => (
                  <tr key={r.id}><td className="px-2 py-2">{r.installment_no}</td><td className="px-2 py-2">{date(r.due_date)}</td><td className="px-2 py-2 text-right tabular-nums">{inr(r.emi_amount)}</td><td className="px-2 py-2 text-right tabular-nums">{inr(r.principal_component)}</td><td className="px-2 py-2 text-right tabular-nums">{inr(r.interest_component)}</td><td className="px-2 py-2 text-right"><StatusBadge status={r.daysOverdue > 0 ? 'OVERDUE' : r.status} /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {tab === 'history' && (
        !x.repayments.length ? <Card><Empty>{t('loan.noRepayments')}</Empty></Card> : (
          <List>
            {x.repayments.map((r: any) => (
              <RowLink key={r.id} title={date(r.paid_on)} sub={`${t('loan.principal')} ${inr(r.principal_component)} · ${t('fd.interest')} ${inr(r.interest_component)}${r.penalty_component !== '0' && r.penalty_component !== '0.00' ? ` · ${t('rd.penalty')} ${inr(r.penalty_component)}` : ''}`} right={inr(r.amount)} />
            ))}
          </List>
        )
      )}
      <Link to={`/accounts/${x.account_id}`} className="flex items-center gap-2 text-sm text-brand-700"><FileText className="h-4 w-4" />{t('acc.statement')}</Link>
    </div>
  );
}

export function EmiCalculatorPage() {
  const { t } = useI18n();
  const [amount, setAmount] = useState('100000');
  const [rate, setRate] = useState('12');
  const [months, setMonths] = useState('24');
  const [method, setMethod] = useState('REDUCING_BALANCE');
  const [res, setRes] = useState<any>(null);
  const rateOk = /^\d{1,2}(\.\d{1,4})?$/.test(rate);
  const monthsOk = /^\d{1,3}$/.test(months) && Number(months) >= 1 && Number(months) <= 360;
  const calc = useAction(() => api.post('/me/loans/emi-calculator', { amount: amount.trim(), ratePercent: rate, tenureMonths: Number(months), method }), { onDone: setRes });
  return (
    <div className="space-y-4">
      <BackLink to="/loans" />
      <PageHeader title={t('nav.emi')} subtitle={t('loan.calcNote')} />
      <Card>
        <div className="space-y-3">
          <MoneyField label={t('loan.amount')} value={amount} onChange={setAmount} />
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('loan.ratePa')} error={rate && !rateOk ? t('c.invalid') : undefined}><Input className="h-11" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
            <Field label={t('c.tenure')} error={months && !monthsOk ? t('c.invalid') : undefined}><Input className="h-11" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value.replace(/\D/g, ''))} /></Field>
          </div>
          <Field label={t('loan.method')}>
            <Select className="h-11" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="REDUCING_BALANCE">{t('method.REDUCING_BALANCE')}</option>
              <option value="FLAT">{t('method.FLAT')}</option>
            </Select>
          </Field>
          <Button className="h-11 w-full" disabled={!isMoney(amount) || !rateOk || !monthsOk} loading={calc.isPending} onClick={() => calc.mutate()}>{t('loan.calculate')}</Button>
        </div>
      </Card>
      {res && (
        <Card>
          <div className="text-center">
            <div className="text-xs text-slate-500">{t('loan.monthlyEmi')}</div>
            <div className="text-3xl font-semibold tabular-nums text-brand-700">{inr(res.emi)}</div>
          </div>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-brand-700">{t('loan.schedule')} ({res.schedule.length})</summary>
            <table className="mt-2 w-full text-xs">
              <thead className="text-slate-500"><tr><th className="py-1 text-left">#</th><th className="text-right">{t('loan.principal')}</th><th className="text-right">{t('fd.interest')}</th><th className="text-right">{t('c.balance')}</th></tr></thead>
              <tbody>{res.schedule.map((r: any) => <tr key={r.installmentNo} className="border-t border-slate-100"><td className="py-1">{r.installmentNo}</td><td className="text-right tabular-nums">{inr(r.principal)}</td><td className="text-right tabular-nums">{inr(r.interest)}</td><td className="text-right tabular-nums">{inr(r.closingPrincipal)}</td></tr>)}</tbody>
            </table>
          </details>
        </Card>
      )}
    </div>
  );
}

export function LoanApplyPage() {
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const products = useGet<any>('/me/products');
  const [schemeId, setSchemeId] = useState('');
  const [amount, setAmount] = useState('');
  const [months, setMonths] = useState('');
  const [purpose, setPurpose] = useState('');
  const [income, setIncome] = useState('');
  const [disb, setDisb] = useState('');
  const scheme = products.data?.loans.find((s: any) => String(s.id) === schemeId);
  const amtOk = isMoney(amount) && (!scheme || (cmpMoney(amount.trim(), String(scheme.min_amount)) >= 0 && cmpMoney(amount.trim(), String(scheme.max_amount)) <= 0));
  const m = Number(months);
  const monthsOk = !!months && (!scheme || (m >= scheme.min_tenure_months && m <= scheme.max_tenure_months));
  const submit = useAction(() => api.post('/me/loan-applications', {
    schemeId: Number(schemeId), amount: amount.trim(), tenureMonths: m, purpose: purpose.trim(),
    monthlyIncome: income.trim() || undefined, disbursementAccountId: disb ? Number(disb) : undefined,
  }), { success: t('app.submitted'), onDone: (r: any) => nav(`/loan-applications/${r.id}`) });
  if (products.error) return <ErrorBox error={products.error} />;
  if (!products.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <BackLink to="/loans" />
      <PageHeader title={t('nav.applyLoan')} subtitle={t('loan.applyHelp')} />
      <Card>
        <div className="space-y-3">
          <Field label={t('c.scheme')} required>
            <Select className="h-11" value={schemeId} onChange={(e) => setSchemeId(e.target.value)}>
              <option value="">{t('c.select')}</option>
              {products.data.loans.map((s: any) => <option key={s.id} value={s.id}>{tn(s)} · {pct(s.interest_rate)}</option>)}
            </Select>
          </Field>
          {scheme && (
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              {inr(scheme.min_amount)} – {inr(scheme.max_amount)} · {scheme.min_tenure_months}–{scheme.max_tenure_months} {t('c.months')} · {t('loan.processingFee')} {pct(scheme.processing_fee_rate)}
              {scheme.guarantors_required > 0 && <div className="mt-1">{t('loan.guarantorsAtBranch', { n: scheme.guarantors_required })}</div>}
            </div>
          )}
          <MoneyField label={t('loan.amount')} value={amount} onChange={setAmount} hint={amount && isMoney(amount) && !amtOk ? t('loan.outOfRange') : undefined} />
          <Field label={t('c.tenure')} required error={months && !monthsOk ? t('loan.outOfRange') : undefined}><Input className="h-11" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value.replace(/\D/g, '').slice(0, 3))} /></Field>
          <Field label={t('loan.purpose')} required error={purpose && purpose.trim().length < 3 ? t('c.minChars', { n: 3 }) : undefined}><Textarea rows={2} maxLength={255} value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Field>
          <MoneyField label={t('loan.monthlyIncome')} value={income} onChange={setIncome} required={false} />
          <SavingsSelect value={disb} onChange={setDisb} label={t('loan.disbAccount')} required={false} />
          <Notice>{t('loan.applyNote')}</Notice>
          <Button className="h-11 w-full" disabled={!scheme || !amtOk || !monthsOk || purpose.trim().length < 3 || (!!income && !isMoney(income))} loading={submit.isPending} onClick={() => submit.mutate()}>{t('c.submit')}</Button>
        </div>
      </Card>
    </div>
  );
}
