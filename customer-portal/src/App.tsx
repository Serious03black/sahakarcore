import { lazy, Suspense, type ComponentType } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/lib/auth';
import { Spinner } from '@/components/ui';
import { Layout } from '@/components/Layout';

/** Lazy-load a named page export. */
const L = <M extends Record<string, ComponentType<any>>>(load: () => Promise<M>, name: keyof M) =>
  lazy(() => load().then((m) => ({ default: m[name] as ComponentType<any> })));

const auth = () => import('./pages/Auth');
const home = () => import('./pages/Home');
const acc = () => import('./pages/Accounts');
const loans = () => import('./pages/Loans');
const apply = () => import('./pages/Apply');
const pay = () => import('./pages/Payments');
const sr = () => import('./pages/Service');
const prof = () => import('./pages/Profile');
const refs = () => import('./pages/Referrals');

const LoginPage = L(auth, 'LoginPage');
const SignupPage = L(auth, 'SignupPage');
const ActivatePage = L(auth, 'ActivatePage');
const ForgotPage = L(auth, 'ForgotPage');
const ResetPage = L(auth, 'ResetPage');
const ChangePasswordGate = L(auth, 'ChangePasswordGate');
const DashboardPage = L(home, 'DashboardPage');
const MorePage = L(home, 'MorePage');
const AccountsPage = L(acc, 'AccountsPage');
const AccountDetailPage = L(acc, 'AccountDetailPage');
const FdPage = L(acc, 'FdPage');
const RdPage = L(acc, 'RdPage');
const DdPage = L(acc, 'DdPage');
const ChitsPage = L(acc, 'ChitsPage');
const LoansPage = L(loans, 'LoansPage');
const LoanDetailPage = L(loans, 'LoanDetailPage');
const EmiCalculatorPage = L(loans, 'EmiCalculatorPage');
const LoanApplyPage = L(loans, 'LoanApplyPage');
const ProductsPage = L(apply, 'ProductsPage');
const ApplyDepositPage = L(apply, 'ApplyDepositPage');
const ApplicationsPage = L(apply, 'ApplicationsPage');
const ApplicationDetailPage = L(apply, 'ApplicationDetailPage');
const LoanApplicationDetailPage = L(apply, 'LoanApplicationDetailPage');
const PaymentsPage = L(pay, 'PaymentsPage');
const AddMoneyPage = L(pay, 'AddMoneyPage');
const WithdrawPage = L(pay, 'WithdrawPage');
const PaymentDetailPage = L(pay, 'PaymentDetailPage');
const ServiceRequestsPage = L(sr, 'ServiceRequestsPage');
const NewServiceRequestPage = L(sr, 'NewServiceRequestPage');
const ServiceRequestDetailPage = L(sr, 'ServiceRequestDetailPage');
const ProfilePage = L(prof, 'ProfilePage');
const SecurityPage = L(prof, 'SecurityPage');
const NotificationsPage = L(prof, 'NotificationsPage');
const ReferralsPage = L(refs, 'ReferralsPage');

export default function App() {
  const { status, mustChangePassword } = useAuth();
  if (status === 'loading') return <div className="pt-24"><Spinner /></div>;

  if (status !== 'ready') {
    return (
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/activate" element={<ActivatePage />} />
          <Route path="/forgot-password" element={<ForgotPage />} />
          <Route path="/reset-password" element={<ResetPage />} />
          <Route path="*" element={<LoginPage />} />
        </Routes>
      </Suspense>
    );
  }

  if (mustChangePassword) return <Suspense fallback={<Spinner />}><ChangePasswordGate /></Suspense>;

  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="more" element={<MorePage />} />
          <Route path="accounts" element={<AccountsPage />} />
          <Route path="accounts/:id" element={<AccountDetailPage />} />
          <Route path="fd/:id" element={<FdPage />} />
          <Route path="rd/:id" element={<RdPage />} />
          <Route path="daily-deposit/:id" element={<DdPage />} />
          <Route path="chits" element={<ChitsPage />} />
          <Route path="loans" element={<LoansPage />} />
          <Route path="loans/emi-calculator" element={<EmiCalculatorPage />} />
          <Route path="loans/apply" element={<LoanApplyPage />} />
          <Route path="loans/:id" element={<LoanDetailPage />} />
          <Route path="products" element={<ProductsPage />} />
          <Route path="apply/:kind" element={<ApplyDepositPage />} />
          <Route path="applications" element={<ApplicationsPage />} />
          <Route path="applications/:id" element={<ApplicationDetailPage />} />
          <Route path="loan-applications/:id" element={<LoanApplicationDetailPage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="payments/add-money" element={<AddMoneyPage />} />
          <Route path="payments/withdraw" element={<WithdrawPage />} />
          <Route path="payments/:id" element={<PaymentDetailPage />} />
          <Route path="service-requests" element={<ServiceRequestsPage />} />
          <Route path="service-requests/new" element={<NewServiceRequestPage />} />
          <Route path="service-requests/:id" element={<ServiceRequestDetailPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="security" element={<SecurityPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="referrals" element={<ReferralsPage />} />
          <Route path="login" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
