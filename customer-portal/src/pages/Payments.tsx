import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction, useGet, useList } from '@/lib/hooks';
import { cmpMoney, dateTime, inr, isMoney } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, KV, Modal, Notice, PageHeader, Select, Spinner, StatusBadge } from '@/components/ui';
import { BackLink, List, MoneyField, RowLink, SavingsSelect, useMySavings } from '@/components/domain';

export function PaymentsPage() {
  const { t } = useI18n();
  const [sp] = useSearchParams();
  const ref = sp.get('ref');
  const list = useList<any>('/me/payments', {}, 20);
  const returned = ref ? list.rows.find((p) => p.request_no === ref) : null;
  return (
    <div>
      <PageHeader title={t('nav.payments')} />
      <div className="mb-4 grid grid-cols-2 gap-2">
        <Link to="/payments/add-money"><Button className="h-11 w-full"><ArrowDownToLine className="h-4 w-4" />{t('nav.addMoney')}</Button></Link>
        <Link to="/payments/withdraw"><Button variant="secondary" className="h-11 w-full"><ArrowUpFromLine className="h-4 w-4" />{t('nav.withdraw')}</Button></Link>
      </div>
      {returned && (
        <div className="mb-4">
          <Notice kind={returned.status === 'SUCCESS' ? 'success' : returned.status === 'FAILED' ? 'warn' : 'info'}>
            {returned.request_no}: {t(`pay.result.${returned.status}`)}
          </Notice>
        </div>
      )}
      {list.error ? <ErrorBox error={list.error} /> : list.isLoading ? <Spinner /> : !list.rows.length ? <Card><Empty>{t('pay.none')}</Empty></Card> : (
        <List>
          {list.rows.map((p) => (
            <RowLink key={p.id} to={`/payments/${p.id}`} title={`${t(`pay.${p.direction}`)} · ${p.account?.account_no}`} sub={`${p.request_no} · ${dateTime(p.created_at)}`}
              right={inr(p.amount)} rightSub={<StatusBadge status={p.status} />} />
          ))}
        </List>
      )}
      {list.meta && list.meta.totalPages > 1 && (
        <div className="mt-3 flex justify-between">
          <Button size="sm" variant="secondary" disabled={list.page <= 1} onClick={() => list.setPage(list.page - 1)}>{t('c.prev')}</Button>
          <span className="text-xs text-slate-500">{list.page} / {list.meta.totalPages}</span>
          <Button size="sm" variant="secondary" disabled={list.page >= list.meta.totalPages} onClick={() => list.setPage(list.page + 1)}>{t('c.next')}</Button>
        </div>
      )}
    </div>
  );
}

export function AddMoneyPage() {
  const { t, tn } = useI18n();
  const accounts = useGet<any[]>('/me/accounts');
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const [confirm, setConfirm] = useState(false);
  const start = useAction(() => api.post('/me/payments/deposit', { accountId: Number(accountId), amount: amount.trim(), idempotencyKey: key }), {
    onDone: (r: any) => {
      setKey(newIdempotencyKey());
      // Only follow an http(s) checkout URL issued by our own backend's payment provider.
      const url = typeof r?.checkoutUrl === 'string' && /^https?:\/\//.test(r.checkoutUrl) ? r.checkoutUrl : null;
      if (url) window.location.assign(url);
      else setConfirm(false);
    },
  });
  // Money can be added online only to own active deposit accounts that accept deposits.
  const eligible = (accounts.data ?? []).filter((a) => a.status === 'ACTIVE' && a.account_type?.category === 'SAVINGS');
  const acc = eligible.find((a) => String(a.id) === accountId);
  return (
    <div className="space-y-4">
      <BackLink to="/payments" />
      <PageHeader title={t('nav.addMoney')} subtitle={t('pay.addHelp')} />
      {accounts.error ? <ErrorBox error={accounts.error} /> : !accounts.data ? <Spinner /> : (
        <Card>
          <div className="space-y-3">
            <Field label={t('c.toAccount')} required>
              <Select className="h-11" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">{t('c.select')}</option>
                {eligible.map((a) => <option key={a.id} value={a.id}>{tn(a.account_type)} · {a.account_no}</option>)}
              </Select>
            </Field>
            <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} />
            <Notice>{t('pay.creditNote')}</Notice>
            <Button className="h-11 w-full" disabled={!acc || !isMoney(amount)} onClick={() => setConfirm(true)}>{t('pay.proceed')}</Button>
          </div>
        </Card>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t('c.confirm')}>
        <KV cols={2} items={[[t('c.toAccount'), acc?.account_no], [t('c.amount'), inr(amount)]]} />
        <p className="mt-3 text-xs text-slate-500">{t('pay.redirectNote')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirm(false)}>{t('c.cancel')}</Button>
          <Button loading={start.isPending} onClick={() => start.mutate()}>{t('pay.payNow')}</Button>
        </div>
      </Modal>
    </div>
  );
}

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export function WithdrawPage() {
  const { t } = useI18n();
  const savings = useMySavings();
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [bankAcc, setBankAcc] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<any>(null);
  const acc = savings.rows.find((a) => String(a.id) === accountId);
  const over = !!acc && isMoney(amount) && cmpMoney(amount.trim(), acc.availableBalance) > 0;
  const valid = !!acc && isMoney(amount) && !over && name.trim().length >= 2 && /^\d{6,20}$/.test(bankAcc) && IFSC_RE.test(ifsc);
  const submit = useAction(() => api.post('/me/payments/withdraw', {
    accountId: Number(accountId), amount: amount.trim(), idempotencyKey: key,
    beneficiaryName: name.trim(), beneficiaryAccount: bankAcc, beneficiaryIfsc: ifsc,
  }), { onDone: (r) => { setDone(r); setConfirm(false); setKey(newIdempotencyKey()); } });
  if (done) return (
    <div className="space-y-4">
      <Notice kind="success">{t('pay.withdrawSubmitted', { no: done.request_no })}</Notice>
      <Card><KV cols={2} items={[[t('pay.requestNo'), done.request_no], [t('c.amount'), inr(done.amount)], [t('c.status'), <StatusBadge status={done.status} />]]} /></Card>
      <Link to="/payments"><Button className="w-full">{t('nav.payments')}</Button></Link>
    </div>
  );
  return (
    <div className="space-y-4">
      <BackLink to="/payments" />
      <PageHeader title={t('nav.withdraw')} subtitle={t('pay.withdrawHelp')} />
      <Card>
        <div className="space-y-3">
          <SavingsSelect value={accountId} onChange={setAccountId} />
          <MoneyField label={t('c.amount')} value={amount} onChange={setAmount} hint={over ? t('e.INSUFFICIENT_BALANCE') : undefined} />
          <div className="pt-2 text-sm font-medium text-slate-700">{t('pay.beneficiary')}</div>
          <Field label={t('pay.beneficiaryName')} required><Input className="h-11" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('pay.bankAccount')} required error={bankAcc && !/^\d{6,20}$/.test(bankAcc) ? t('pay.bankAccountInvalid') : undefined}>
            <Input className="h-11" inputMode="numeric" maxLength={20} value={bankAcc} onChange={(e) => setBankAcc(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field label={t('pay.ifsc')} required error={ifsc && !IFSC_RE.test(ifsc) ? t('pay.ifscInvalid') : undefined}>
            <Input className="h-11 uppercase" maxLength={11} value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
          </Field>
          <Notice>{t('pay.withdrawNote')}</Notice>
          <Button className="h-11 w-full" disabled={!valid} onClick={() => setConfirm(true)}>{t('pay.review')}</Button>
        </div>
      </Card>
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t('c.confirm')}>
        <KV cols={2} items={[[t('c.fromAccount'), acc?.account_no], [t('c.amount'), inr(amount)], [t('pay.beneficiaryName'), name], [t('pay.bankAccount'), `XXXX${bankAcc.slice(-4)}`], [t('pay.ifsc'), ifsc]]} />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirm(false)}>{t('c.cancel')}</Button>
          <Button loading={submit.isPending} onClick={() => submit.mutate()}>{t('c.submit')}</Button>
        </div>
      </Modal>
    </div>
  );
}

export function PaymentDetailPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const q = useGet<any>(`/me/payments/${id}`, undefined, { refetchInterval: 15_000 });
  if (q.error) return <><BackLink to="/payments" /><ErrorBox error={q.error} /></>;
  if (!q.data) return <Spinner />;
  const p = q.data;
  return (
    <div className="space-y-4">
      <BackLink to="/payments" />
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-lg font-semibold">{t(`pay.${p.direction}`)}</h1><div className="font-mono text-sm text-slate-500">{p.request_no}</div></div>
        <StatusBadge status={p.status} />
      </div>
      <div className="rounded-xl bg-white p-4 text-center ring-1 ring-slate-200"><div className="text-3xl font-semibold tabular-nums">{inr(p.amount)}</div></div>
      <Card>
        <KV cols={2} items={[
          [t('c.account'), p.account?.account_no], [t('c.created'), dateTime(p.created_at)],
          [t('pay.provider'), p.provider], [t('c.txnNo'), p.transaction?.txn_no ?? '—'],
          ...(p.direction === 'WITHDRAWAL' ? [[t('pay.beneficiaryName'), p.beneficiary_name], [t('pay.bankAccount'), p.beneficiary_account], [t('pay.ifsc'), p.beneficiary_ifsc], [t('pay.payoutRef'), p.payout_reference ?? '—']] as [string, string][] : []),
          ...(p.failure_reason ? [[t('c.reason'), p.failure_reason]] as [string, string][] : []),
        ]} />
      </Card>
      <p className="text-xs text-slate-500">{t(`pay.result.${p.status}`)}</p>
    </div>
  );
}
