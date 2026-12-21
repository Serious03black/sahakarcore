import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine, Bell, Calculator, FileText, Gift, HeadphonesIcon, Landmark, LogOut, PiggyBank, ShieldCheck, User, Users } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useGet } from '@/lib/hooks';
import { date, inr } from '@/lib/format';
import { Card, Empty, ErrorBox, Notice, Spinner, StatusBadge } from '@/components/ui';
import { List, ReceiptModal, RowLink, TxnRow, accountLink } from '@/components/domain';

export function DashboardPage() {
  const { t, tp } = useI18n();
  const { me } = useAuth();
  const d = useGet<any>('/me/dashboard');
  const [rcpt, setRcpt] = useState<number | null>(null);
  if (d.error) return <ErrorBox error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <Spinner />;
  const x = d.data;
  const loanAccIds = new Map<number, number>(x.nextEmis.map((e: any) => [e.accountId, e.loanId]));
  const rdLink = (no?: string) => {
    const a = x.accounts.find((y: any) => y.accountNo === no);
    return a ? `/rd/${a.id}` : '/accounts';
  };
  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 p-5 text-white shadow">
        <div className="text-sm text-white/80">{t('dash.hello', { name: me?.customer?.fullName.split(' ')[0] ?? '' })}</div>
        <div className="mt-3 text-xs uppercase tracking-wide text-white/70">{t('dash.totalDeposits')}</div>
        <div className="text-3xl font-semibold tabular-nums">{inr(x.totals.deposits)}</div>
        {x.totals.loanOutstanding !== '0.00' && <div className="mt-1 text-sm text-white/80">{t('dash.loanOutstanding')}: <span className="tabular-nums">{inr(x.totals.loanOutstanding)}</span></div>}
      </div>

      {x.kycStatus && x.kycStatus !== 'VERIFIED' && <Notice kind="warn">{t('dash.kycPending')}</Notice>}

      <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
        {[
          { to: '/payments/add-money', icon: ArrowDownToLine, label: 'nav.addMoney' },
          { to: '/payments/withdraw', icon: ArrowUpFromLine, label: 'nav.withdraw' },
          { to: '/products', icon: PiggyBank, label: 'nav.products' },
          { to: '/loans/emi-calculator', icon: Calculator, label: 'nav.emi' },
        ].map((q) => (
          <Link key={q.to} to={q.to} className="flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-white p-3 shadow-sm active:bg-slate-50">
            <q.icon className="h-5 w-5 text-brand-600" />
            <span className="leading-tight">{t(q.label)}</span>
          </Link>
        ))}
      </div>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('nav.accounts')}</h2>
        {!x.accounts.length ? <Card><Empty>{t('acc.none')}</Empty></Card> : (
          <List>
            {x.accounts.map((a: any) => (
              <RowLink key={a.id} to={a.category === 'LOAN' && loanAccIds.get(a.id) ? `/loans/${loanAccIds.get(a.id)}` : accountLink(a.category, a.id)}
                title={tp(a.type)} sub={a.accountNo}
                right={inr(a.category === 'LOAN' ? a.ledgerBalance : a.availableBalance)}
                rightSub={a.status !== 'ACTIVE' ? <StatusBadge status={a.status} /> : a.category === 'LOAN' ? t('loan.outstanding') : t('c.available')} />
            ))}
          </List>
        )}
      </section>

      {x.referralEarnings && (
        <Link to="/referrals" className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm active:bg-slate-50">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50"><Gift className="h-5 w-5 text-brand-600" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-900">{t('ref.cardTitle')}</span>
            <span className="block text-xs text-slate-500">
              {x.referralEarnings.commissions > 0
                ? t('ref.cardEarned', { period: x.referralEarnings.lastMonthPeriod, amount: inr(x.referralEarnings.lastMonth) })
                : t('ref.cardInvite')}
            </span>
          </span>
          {x.referralEarnings.commissions > 0 && <span className="shrink-0 text-right"><span className="block text-sm font-semibold tabular-nums">{inr(x.referralEarnings.total)}</span><span className="block text-[11px] text-slate-500">{t('ref.totalEarned')}</span></span>}
        </Link>
      )}

      {(x.upcomingRdInstallments.length > 0 || x.nextEmis.some((e: any) => e.next)) && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('dash.upcoming')}</h2>
          <List>
            {x.nextEmis.filter((e: any) => e.next).map((e: any) => (
              <RowLink key={`l${e.loanId}`} to={`/loans/${e.loanId}`} title={t('dash.emiDue')} sub={date(e.next.due_date)} right={inr(e.next.emi_amount)} rightSub={<StatusBadge status={e.next.status} />} />
            ))}
            {x.upcomingRdInstallments.map((i: any) => (
              <RowLink key={`r${i.id}`} to={rdLink(i.rd_account?.account?.account_no)} title={`${t('dash.rdDue')} · ${i.rd_account?.account?.account_no ?? ''}`} sub={date(i.due_date)} right={inr(i.amount)} rightSub={<StatusBadge status={i.status} />} />
            ))}
          </List>
        </section>
      )}

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-700">{t('dash.recent')}</h2>
          {x.unreadNotifications > 0 && <Link to="/notifications" className="flex items-center gap-1 text-xs text-brand-700"><Bell className="h-3.5 w-3.5" />{t('dash.unread', { n: x.unreadNotifications })}</Link>}
        </div>
        {!x.recentTransactions.length ? <Card><Empty>{t('txn.none')}</Empty></Card> : (
          <List>{x.recentTransactions.map((tx: any) => <TxnRow key={tx.id} tx={tx} onClick={() => setRcpt(tx.id)} />)}</List>
        )}
      </section>
      <ReceiptModal txnId={rcpt} onClose={() => setRcpt(null)} />
    </div>
  );
}

export function MorePage() {
  const { t } = useI18n();
  const { logout } = useAuth();
  const items = [
    { to: '/products', icon: PiggyBank, label: 'nav.products' },
    { to: '/applications', icon: FileText, label: 'nav.applications' },
    { to: '/chits', icon: Users, label: 'nav.chits' },
    { to: '/referrals', icon: Gift, label: 'nav.referrals' },
    { to: '/loans/emi-calculator', icon: Calculator, label: 'nav.emi' },
    { to: '/loans/apply', icon: Landmark, label: 'nav.applyLoan' },
    { to: '/service-requests', icon: HeadphonesIcon, label: 'nav.service' },
    { to: '/notifications', icon: Bell, label: 'nav.notifications' },
    { to: '/profile', icon: User, label: 'nav.profile' },
    { to: '/security', icon: ShieldCheck, label: 'nav.security' },
    { to: '/accounts', icon: Gift, label: 'nav.statements' },
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t('nav.more')}</h1>
      <List>
        {items.map((i) => <RowLink key={i.to + i.label} to={i.to} title={<span className="flex items-center gap-3"><i.icon className="h-5 w-5 text-brand-600" />{t(i.label)}</span>} />)}
        <RowLink onClick={logout} title={<span className="flex items-center gap-3 text-red-600"><LogOut className="h-5 w-5" />{t('c.logout')}</span>} />
      </List>
    </div>
  );
}
