import { NavLink, Outlet, Link } from 'react-router-dom';
import { Bell, Home, Landmark, LayoutGrid, LogOut, Wallet, ArrowLeftRight } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useGet } from '@/lib/hooks';
import { cx } from './ui';

const TABS = [
  { to: '/', icon: Home, label: 'nav.home', end: true },
  { to: '/accounts', icon: Wallet, label: 'nav.accounts' },
  { to: '/payments', icon: ArrowLeftRight, label: 'nav.payments' },
  { to: '/loans', icon: Landmark, label: 'nav.loans' },
  { to: '/more', icon: LayoutGrid, label: 'nav.more' },
];

export function Layout() {
  const { me, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const unread = useGet<{ unread: number }>('/notifications/unread-count', undefined, { refetchInterval: 60_000 });
  const n = unread.data?.unread ?? 0;
  return (
    <div className="min-h-screen pb-20 md:pb-6">
      <header className="app-header sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-4">
          <Link to="/" className="flex min-w-0 flex-1 items-center gap-2">
            <img src="/icon.svg" alt="" className="h-8 w-8 rounded-lg" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold leading-tight">{me?.customer?.fullName}</div>
              <div className="text-[11px] leading-tight text-slate-500">{me?.customer?.customerNo}</div>
            </div>
          </Link>
          <button type="button" className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" onClick={() => setLang(lang === 'en' ? 'mr' : 'en')}>
            {lang === 'en' ? 'मराठी' : 'English'}
          </button>
          <Link to="/notifications" className="relative rounded-full p-2 text-slate-600 hover:bg-slate-100" aria-label={t('nav.notifications')}>
            <Bell className="h-5 w-5" />
            {n > 0 && <span className="absolute right-0.5 top-0.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[18px] text-white">{n > 99 ? '99+' : n}</span>}
          </Link>
          <button type="button" className="hidden rounded-full p-2 text-slate-600 hover:bg-slate-100 md:block" onClick={logout} aria-label={t('c.logout')}><LogOut className="h-5 w-5" /></button>
        </div>
        <nav className="mx-auto hidden max-w-3xl gap-1 px-4 pb-2 md:flex">
          {TABS.map((x) => (
            <NavLink key={x.to} to={x.to} end={x.end} className={({ isActive }) => cx('rounded-md px-3 py-1.5 text-sm', isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-600 hover:bg-slate-100')}>{t(x.label)}</NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-4">
        <Outlet />
      </main>
      <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white md:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <div className="grid grid-cols-5">
          {TABS.map((x) => (
            <NavLink key={x.to} to={x.to} end={x.end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-brand-700' : 'text-slate-500')}>
              <x.icon className="h-5 w-5" />
              <span className="truncate">{t(x.label)}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
