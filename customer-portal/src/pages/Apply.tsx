import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet } from '@/lib/hooks';
import { cmpMoney, date, dateTime, inr, isMoney, pct } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs } from '@/components/ui';
import { BackLink, List, MoneyField, RowLink, SavingsSelect } from '@/components/domain';

export function ProductsPage() {
  const { t, tn } = useI18n();
  const q = useGet<any>('/me/products');
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const x = q.data;
  const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section><h2 className="mb-2 text-sm font-semibold text-slate-700">{title}</h2><div className="space-y-2">{children}</div></section>;
  const Tile = ({ name, rate, lines, to, cta }: { name: string; rate: string; lines: string[]; to?: string; cta?: string }) => (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="font-medium">{name}</div>
        <div className="shrink-0 text-right"><div className="text-xl font-semibold text-brand-700">{rate}</div><div className="text-[10px] uppercase text-slate-500">{t('prod.pa')}</div></div>
      </div>
      <ul className="mt-2 space-y-0.5 text-xs text-slate-600">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {to && <Link to={to}><Button size="sm" className="mt-3">{cta ?? t('prod.apply')}</Button></Link>}
    </div>
  );
  return (
    <div className="space-y-5">
      <PageHeader title={t('nav.products')} subtitle={t('prod.openAtBranch')} />
      <Section title={`${t('p.SAVINGS')} / ${t('p.CURRENT')}`}>
        <Tile name={t('p.SAVINGS')} rate="—" lines={[t('open.desc.SAVINGS'), t('prod.openAtBranch')]} />
        <Tile name={t('p.CURRENT')} rate="—" lines={[t('open.desc.CURRENT'), t('prod.openAtBranch')]} />
      </Section>
      <Section title={t('p.FD')}>
        {!x.fd.length ? <Empty /> : x.fd.map((s: any) => (
          <Tile key={s.id} name={tn(s)} rate={pct(s.interest_rate)}
            lines={[`${t('prod.amount')}: ${inr(s.min_amount)} – ${inr(s.max_amount)}`, `${t('c.tenure')}: ${s.min_tenure_months}–${s.max_tenure_months}`, `${t('fd.seniorBonus')}: +${pct(s.senior_citizen_bonus)}`, `${t('fd.compounding')}: ${t(`comp.${s.compounding}`)}`, t('prod.openAtBranch')]} />
        ))}
      </Section>
      <Section title={t('p.RD')}>
        {!x.rd.length ? <Empty /> : x.rd.map((s: any) => (
          <Tile key={s.id} name={tn(s)} rate={pct(s.interest_rate)}
            lines={[`${t('rd.minInstallment')}: ${inr(s.min_installment)} (${t('rd.multipleOf', { n: inr(s.installment_multiple) })})`, `${t('c.tenure')}: ${s.min_tenure_months}–${s.max_tenure_months}`, `${t('rd.penalty')}: ${inr(s.penalty_per_hundred)} / ₹100 ${t('prod.afterGrace', { n: s.grace_days })}`, t('prod.openAtBranch')]} />
        ))}
      </Section>
      <Section title={t('p.LOAN')}>
        {!x.loans.length ? <Empty /> : x.loans.map((s: any) => (
          <Tile key={s.id} name={tn(s)} rate={pct(s.interest_rate)} to="/loans/apply" cta={t('nav.applyLoan')}
            lines={[`${t('prod.amount')}: ${inr(s.min_amount)} – ${inr(s.max_amount)}`, `${t('c.tenure')}: ${s.min_tenure_months}–${s.max_tenure_months}`, `${t('loan.processingFee')}: ${pct(s.processing_fee_rate)}`, `${t('loan.method')}: ${t(`method.${s.interest_method}`)}`]} />
        ))}
      </Section>
      {x.chitGroups.length > 0 && (
        <Section title={t('p.CHIT_FUND')}>
          {x.chitGroups.map((g: any) => (
            <Tile key={g.id} name={`${tn(g.scheme)} · ${g.group_code}`} rate={inr(g.scheme.chit_value)}
              lines={[`${t('chit.installment')}: ${inr(g.scheme.installment_amount)} × ${g.scheme.duration_months}`, `${t('chit.members')}: ${g._count.members} / ${g.scheme.member_count}`, t('prod.chitBranch')]} />
          ))}
        </Section>
      )}
      <p className="text-center text-xs text-slate-500">{t('prod.disclaimer')}</p>
    </div>
  );
}

export function ApplyDepositPage() {
  const { kind } = useParams();
  const { t, tn } = useI18n();
  const nav = useNavigate();
  const isFd = kind === 'fd';
  const products = useGet<any>('/me/products');
  const initialScheme = new URLSearchParams(window.location.search).get('scheme') ?? '';
  const [schemeId, setSchemeId] = useState(initialScheme);
  const [amount, setAmount] = useState('');
  const [months, setMonths] = useState('');
  const [fundFromSavings, setFundFromSavings] = useState(true);
  const [funding, setFunding] = useState('');
  const [payout, setPayout] = useState('');
  const [autoRenew, setAutoRenew] = useState(false);
  const submit = useAction(() => api.post('/me/applications', {
    accountTypeCode: isFd ? 'FD' : 'RD',
    schemeId: Number(schemeId),
    amount: amount.trim(),
    tenureMonths: Number(months),
    fundingSource: isFd && fundFromSavings ? 'SAVINGS_TRANSFER' : 'NONE',
    fundingAccountId: isFd && fundFromSavings ? Number(funding) : undefined,
    params: isFd ? { payoutAccountId: payout ? Number(payout) : undefined, autoRenew } : {},
  }), { success: t('app.submitted'), onDone: (r: any) => nav(`/applications/${r.id}`) });

  if (kind !== 'fd' && kind !== 'rd') return <Notice kind="warn">{t('e.NOT_FOUND')}</Notice>;
  if (products.error) return <ErrorBox error={products.error} />;
  if (!products.data) return <Spinner />;
  const schemes: any[] = isFd ? products.data.fd : products.data.rd;
  const s = schemes.find((x) => String(x.id) === schemeId);
  const min = s ? String(isFd ? s.min_amount : s.min_installment) : '0';
  const amtOk = isMoney(amount) && (!s || (cmpMoney(amount.trim(), min) >= 0 && (!isFd || cmpMoney(amount.trim(), String(s.max_amount)) <= 0)));
  const m = Number(months);
  const monthsOk = !!months && (!s || (m >= s.min_tenure_months && m <= s.max_tenure_months));
  const fundingOk = !isFd || !fundFromSavings || !!funding;
  return (
    <div className="space-y-4">
      <BackLink to="/products" />
      <PageHeader title={isFd ? t('apply.fd') : t('apply.rd')} subtitle={t('apply.help')} />
      <Card>
        <div className="space-y-3">
          <Field label={t('c.scheme')} required>
            <Select className="h-11" value={schemeId} onChange={(e) => setSchemeId(e.target.value)}>
              <option value="">{t('c.select')}</option>
              {schemes.map((x) => <option key={x.id} value={x.id}>{tn(x)} · {pct(x.interest_rate)}</option>)}
            </Select>
          </Field>
          {s && <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{isFd ? `${inr(s.min_amount)} – ${inr(s.max_amount)}` : `${t('rd.minInstallment')} ${inr(s.min_installment)} · ${t('rd.multipleOf', { n: inr(s.installment_multiple) })}`} · {s.min_tenure_months}–{s.max_tenure_months} {t('c.months')}</div>}
          <MoneyField label={isFd ? t('fd.principal') : t('rd.monthlyInstallment')} value={amount} onChange={setAmount} hint={amount && isMoney(amount) && !amtOk ? t('loan.outOfRange') : undefined} />
          <Field label={t('c.tenure')} required error={months && !monthsOk ? t('loan.outOfRange') : undefined}>
            <Input className="h-11" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </Field>
          {isFd && (
            <>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={fundFromSavings} onChange={(e) => setFundFromSavings(e.target.checked)} />{t('apply.fundFromSavings')}</label>
              {fundFromSavings ? <SavingsSelect value={funding} onChange={setFunding} label={t('fd.fundingAccount')} /> : <Notice>{t('apply.fundAtBranch')}</Notice>}
              <SavingsSelect value={payout} onChange={setPayout} label={t('fd.payoutAccount')} required={false} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} />{t('fd.autoRenew')}</label>
            </>
          )}
          {!isFd && <Notice>{t('apply.rdNote')}</Notice>}
          <p className="text-xs text-slate-500">{t('app.quoteNote')}</p>
          <Button className="h-11 w-full" disabled={!s || !amtOk || !monthsOk || !fundingOk} loading={submit.isPending} onClick={() => submit.mutate()}>{t('apply.submit')}</Button>
        </div>
      </Card>
    </div>
  );
}

export function ApplicationsPage() {
  const { t, tn } = useI18n();
  const q = useGet<any>('/me/applications');
  const [tab, setTab] = useState<'accounts' | 'loans'>('accounts');
  return (
    <div>
      <BackLink to="/more" />
      <PageHeader title={t('nav.applications')} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'accounts', label: t('app.accounts') }, { id: 'loans', label: t('app.loans') }]} />
      <div className="mt-3">
        {q.error ? <ErrorBox error={q.error} /> : !q.data ? <Spinner /> : tab === 'accounts' ? (
          !q.data.accounts.length ? <Card><Empty>{t('app.none')}</Empty></Card> : (
            <List>{q.data.accounts.map((a: any) => <RowLink key={a.id} to={`/applications/${a.id}`} title={tn(a.account_type)} sub={`${a.application_no} · ${date(a.created_at)}`} right={a.requested_amount ? inr(a.requested_amount) : undefined} rightSub={<StatusBadge status={a.status} />} />)}</List>
          )
        ) : (
          !q.data.loans.length ? <Card><Empty>{t('app.none')}</Empty></Card> : (
            <List>{q.data.loans.map((a: any) => <RowLink key={a.id} to={`/loan-applications/${a.id}`} title={tn(a.scheme)} sub={`${a.application_no} · ${date(a.created_at)}`} right={inr(a.amount_requested)} rightSub={<StatusBadge status={a.status} />} />)}</List>
          )
        )}
      </div>
    </div>
  );
}

function History({ rows }: { rows: any[] }) {
  const { t } = useI18n();
  if (!rows?.length) return null;
  return (
    <Card title={t('app.history')}>
      <ol className="space-y-3 border-l-2 border-slate-200 pl-4">
        {rows.map((h, i) => (
          <li key={i} className="relative text-sm">
            <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-500" />
            <div className="flex flex-wrap items-center gap-2"><StatusBadge status={h.to_status} /><span className="text-xs text-slate-500">{dateTime(h.created_at)}</span></div>
            {h.comments && <div className="mt-1 text-slate-600">{h.comments}</div>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function ApplicationDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const q = useGet<any>(`/me/applications/${id}`);
  const [confirm, setConfirm] = useState(false);
  const cancel = useAction(() => api.post(`/me/applications/${id}/cancel`), { success: t('app.cancelled'), onDone: () => setConfirm(false) });
  if (q.error) return <><BackLink to="/applications" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const x = q.data;
  return (
    <div className="space-y-4">
      <BackLink to="/applications" />
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-lg font-semibold">{tn(x.account_type)}</h1><div className="font-mono text-sm text-slate-500">{x.application_no}</div></div>
        <StatusBadge status={x.status} />
      </div>
      {x.status === 'RETURNED_FOR_CORRECTION' && <Notice kind="warn">{t('app.returnedCustomer')}</Notice>}
      {x.status === 'REJECTED' && x.rejection_reason && <Notice kind="warn">{t('c.reason')}: {x.rejection_reason}</Notice>}
      <Card>
        <KV cols={2} items={[
          [t('c.amount'), x.requested_amount ? inr(x.requested_amount) : '—'], [t('c.tenure'), x.tenure_months ?? '—'],
          [t('c.channel'), t(`ch.${x.channel}`)], [t('app.submittedAt'), dateTime(x.submitted_at)],
          [t('fd.fundingSource'), t(`mode.${x.funding_source}`)], [t('c.account'), x.account ? <Link className="text-brand-700 underline" to={`/accounts/${x.account.id}`}>{x.account.account_no}</Link> : '—'],
        ]} />
      </Card>
      <History rows={x.history} />
      {['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(x.status) && (
        <Button variant="danger" className="w-full" onClick={() => setConfirm(true)}>{t('app.cancelTitle')}</Button>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t('app.cancelTitle')}>
        <p className="text-sm">{t('app.cancelConfirm')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirm(false)}>{t('c.no')}</Button>
          <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>{t('c.yes')}</Button>
        </div>
      </Modal>
    </div>
  );
}

export function LoanApplicationDetailPage() {
  const { id } = useParams();
  const { t, tn } = useI18n();
  const q = useGet<any>(`/me/loan-applications/${id}`);
  if (q.error) return <><BackLink to="/applications" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const x = q.data;
  return (
    <div className="space-y-4">
      <BackLink to="/applications" />
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-lg font-semibold">{tn(x.scheme)}</h1><div className="font-mono text-sm text-slate-500">{x.application_no}</div></div>
        <StatusBadge status={x.status} />
      </div>
      {x.status === 'REJECTED' && x.rejection_reason && <Notice kind="warn">{t('c.reason')}: {x.rejection_reason}</Notice>}
      {x.loan && <Notice kind="success"><Link className="underline" to={`/loans/${x.loan.id}`}>{t('loan.viewLoan')}</Link></Notice>}
      <Card>
        <KV cols={2} items={[
          [t('loan.requested'), inr(x.amount_requested)], [t('c.tenure'), x.tenure_months],
          [t('loan.sanctioned'), x.sanctioned_amount ? inr(x.sanctioned_amount) : '—'], [t('loan.sanctionedRate'), x.sanctioned_rate ? pct(x.sanctioned_rate) : '—'],
          [t('loan.purpose'), x.purpose], [t('app.submittedAt'), dateTime(x.submitted_at)],
        ]} />
      </Card>
      <Card title={t('loan.guarantors')}>
        {!x.guarantors.length ? <p className="text-sm text-slate-500">{x.scheme.guarantors_required > 0 ? t('loan.guarantorsAtBranch', { n: x.scheme.guarantors_required }) : t('loan.noGuarantors')}</p> : (
          <ul className="space-y-1 text-sm">{x.guarantors.map((g: any, i: number) => <li key={i} className="flex items-center justify-between">{g.full_name}{g.relationship ? ` · ${g.relationship}` : ''}<StatusBadge status={g.status} /></li>)}</ul>
        )}
      </Card>
    </div>
  );
}
