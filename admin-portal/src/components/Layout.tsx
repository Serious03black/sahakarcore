import { useState, type ComponentType } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Banknote, Bell, BookOpen, Briefcase, Building2, CalendarClock, CheckSquare, ClipboardList, Coins, FileBarChart, FileText, HandCoins,
  Contact, Gift, Landmark, LayoutDashboard, LogOut, Menu, MessageSquare, PiggyBank, Receipt, ScrollText, Settings, ShieldCheck, Target, Trophy, User, UserCog, Users, Wallet, X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useGet } from '@/lib/hooks';
import { cx } from './ui';

interface NavItem { to: string; label: string; icon: ComponentType<{ className?: string }>; any: string[] }
const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'nav.group.operations',
    items: [
      { to: '/', label: 'nav.dashboard', icon: LayoutDashboard, any: ['dashboard.view'] },
      { to: '/customers', label: 'nav.customers', icon: Users, any: ['customers.read'] },
      { to: '/applications', label: 'nav.applications', icon: ClipboardList, any: ['applications.read'] },
      { to: '/approvals', label: 'nav.approvals', icon: CheckSquare, any: ['approvals.read'] },
      { to: '/accounts', label: 'nav.accounts', icon: Wallet, any: ['accounts.read'] },
      { to: '/cashier', label: 'nav.cashier', icon: Banknote, any: ['cash.session', 'cash.verify'] },
      { to: '/transactions', label: 'nav.transactions', icon: Receipt, any: ['transactions.read'] },
    ],
  },
  {
    group: 'nav.group.products',
    items: [
      { to: '/fd', label: 'nav.fd', icon: Landmark, any: ['deposits.read'] },
      { to: '/rd', label: 'nav.rd', icon: CalendarClock, any: ['deposits.read'] },
      { to: '/daily-deposit', label: 'nav.dd', icon: PiggyBank, any: ['deposits.read'] },
      { to: '/chit-fund', label: 'nav.chit', icon: Coins, any: ['deposits.read'] },
      { to: '/loan-applications', label: 'nav.loanApps', icon: FileText, any: ['loans.read'] },
      { to: '/loans', label: 'nav.loans', icon: HandCoins, any: ['loans.read'] },
    ],
  },
  {
    group: 'nav.group.finance',
    items: [
      { to: '/payments', label: 'nav.payments', icon: Building2, any: ['payments.read'] },
      { to: '/ledger', label: 'nav.ledger', icon: BookOpen, any: ['ledger.read'] },
      { to: '/reports', label: 'nav.reports', icon: FileBarChart, any: ['reports.operational', 'reports.financial'] },
    ],
  },
  {
    group: 'nav.group.crm',
    items: [
      { to: '/leads', label: 'nav.leads', icon: Target, any: ['leads.read'] },
      { to: '/service-requests', label: 'nav.serviceRequests', icon: MessageSquare, any: ['service_requests.read'] },
      { to: '/referrals', label: 'nav.referrals', icon: Gift, any: ['referrals.read', 'staff_commissions.read'] },
    ],
  },
  {
    group: 'nav.group.sales',
    items: [
      { to: '/sales/team', label: 'nav.salesTeam', icon: UserCog, any: ['sales_team.manage', 'sales_team.oversee'] },
      { to: '/sales/leaderboard', label: 'nav.leaderboard', icon: Trophy, any: ['sales_team.view', 'sales_team.oversee'] },
      { to: '/sales/customers', label: 'nav.salesCustomers', icon: Contact, any: ['sales_records.manage', 'sales_team.oversee'] },
    ],
  },
  {
    group: 'nav.group.admin',
    items: [
      { to: '/employees', label: 'nav.employees', icon: Briefcase, any: ['employees.read'] },
      { to: '/settings', label: 'nav.settings', icon: Settings, any: ['settings.read'] },
      { to: '/audit', label: 'nav.audit', icon: ScrollText, any: ['audit.read'] },
    ],
  },
];

export function Layout() {
  const { me, canAny, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const unread = useGet<{ unread: number }>('/notifications/unread-count', undefined, { refetchInterval: 60_000 });
  const count = unread.data?.unread ?? 0;

  const nav = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV.map((g) => {
        const items = g.items.filter((i) => canAny(...i.any));
        if (!items.length) return null;
        return (
          <div key={g.group}>
            <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-brand-200/70">{t(g.group)}</div>
            {items.map((i) => (
              <NavLink
                key={i.to}
                to={i.to}
                end={i.to === '/'}
                onClick={() => setOpen(false)}
                className={({ isActive }) => cx('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm', isActive ? 'bg-white/15 font-medium text-white' : 'text-brand-100 hover:bg-white/10')}
              >
                <i.icon className="h-4 w-4 shrink-0" />
                {t(i.label)}
              </NavLink>
            ))}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      {/* sidebar */}
      <aside className={cx('fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-brand-900 transition-transform lg:static lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-white/15 font-bold text-white">S</div>
          <div className="leading-tight">
            <div className="text-sm font-semibold text-white">{t('app.name')}</div>
            <div className="text-[11px] text-brand-200">{t('app.admin')}</div>
          </div>
          <button className="ml-auto text-brand-100 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-5 w-5" /></button>
        </div>
        {nav}
        <div className="border-t border-white/10 px-4 py-3 text-[11px] text-brand-200">
          <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />{me?.employee?.branch}
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-header sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur">
          <button className="text-slate-600 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <div className="flex-1" />
          <div className="flex overflow-hidden rounded-md border border-slate-300 text-xs">
            {(['en', 'mr'] as const).map((l) => (
              <button key={l} onClick={() => setLang(l)} className={cx('px-2 py-1', lang === l ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50')}>{l === 'en' ? 'EN' : 'मराठी'}</button>
            ))}
          </div>
          <Link to="/notifications" className="relative rounded-md p-1.5 text-slate-600 hover:bg-slate-100" aria-label={t('nav.notifications')}>
            <Bell className="h-5 w-5" />
            {count > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{count > 99 ? '99+' : count}</span>}
          </Link>
          <Link to="/profile" className={cx('flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-slate-100', loc.pathname === '/profile' && 'bg-slate-100')}>
            <User className="h-4 w-4 text-slate-500" />
            <span className="hidden sm:inline">{me?.employee?.fullName ?? me?.username}</span>
            <span className="hidden text-xs text-slate-400 md:inline">({me?.roles.map((r) => t(`role.${r}`)).join(', ')})</span>
          </Link>
          <button onClick={() => logout()} className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100" title={t('c.logout')} aria-label={t('c.logout')}><LogOut className="h-5 w-5" /></button>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
