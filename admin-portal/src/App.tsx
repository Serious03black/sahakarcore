import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { useI18n } from './lib/i18n';
import { Layout } from './components/Layout';
import { Notice, Spinner } from './components/ui';
import { LoginPage } from './pages/Login';
import { GatePage } from './pages/Gate';

const L = <T extends Record<string, any>>(f: () => Promise<T>, name: keyof T) => lazy(() => f().then((m) => ({ default: m[name] })));

const Dashboard = L(() => import('./pages/Dashboard'), 'DashboardPage');
const CustomersList = L(() => import('./pages/Customers'), 'CustomersPage');
const CustomerNew = L(() => import('./pages/Customers'), 'CustomerNewPage');
const CustomerDetail = L(() => import('./pages/Customers'), 'CustomerDetailPage');
const Applications = L(() => import('./pages/Applications'), 'ApplicationsPage');
const ApplicationNew = L(() => import('./pages/Applications'), 'ApplicationNewPage');
const ApplicationDetail = L(() => import('./pages/Applications'), 'ApplicationDetailPage');
const Approvals = L(() => import('./pages/Approvals'), 'ApprovalsPage');
const ApprovalDetail = L(() => import('./pages/Approvals'), 'ApprovalDetailPage');
const Accounts = L(() => import('./pages/Accounts'), 'AccountsPage');
const AccountDetail = L(() => import('./pages/Accounts'), 'AccountDetailPage');
const Cashier = L(() => import('./pages/Cashier'), 'CashierPage');
const Transactions = L(() => import('./pages/Transactions'), 'TransactionsPage');
const TransactionDetail = L(() => import('./pages/Transactions'), 'TransactionDetailPage');
const FdList = L(() => import('./pages/Deposits'), 'FdPage');
const FdDetail = L(() => import('./pages/Deposits'), 'FdDetailPage');
const RdList = L(() => import('./pages/Deposits'), 'RdPage');
const RdDetail = L(() => import('./pages/Deposits'), 'RdDetailPage');
const DdList = L(() => import('./pages/Deposits'), 'DdPage');
const DdDetail = L(() => import('./pages/Deposits'), 'DdDetailPage');
const Chit = L(() => import('./pages/Chit'), 'ChitPage');
const ChitGroup = L(() => import('./pages/Chit'), 'ChitGroupPage');
const LoanApps = L(() => import('./pages/Loans'), 'LoanApplicationsPage');
const LoanAppNew = L(() => import('./pages/Loans'), 'LoanApplicationNewPage');
const LoanAppDetail = L(() => import('./pages/Loans'), 'LoanApplicationDetailPage');
const Loans = L(() => import('./pages/Loans'), 'LoansPage');
const LoanDetail = L(() => import('./pages/Loans'), 'LoanDetailPage');
const Payments = L(() => import('./pages/Payments'), 'PaymentsPage');
const PaymentDetail = L(() => import('./pages/Payments'), 'PaymentDetailPage');
const Ledger = L(() => import('./pages/Ledger'), 'LedgerPage');
const Reports = L(() => import('./pages/Reports'), 'ReportsPage');
const Employees = L(() => import('./pages/Employees'), 'EmployeesPage');
const EmployeeNew = L(() => import('./pages/Employees'), 'EmployeeNewPage');
const EmployeeDetail = L(() => import('./pages/Employees'), 'EmployeeDetailPage');
const SettingsPage = L(() => import('./pages/Settings'), 'SettingsPage');
const Leads = L(() => import('./pages/Crm'), 'LeadsPage');
const LeadDetail = L(() => import('./pages/Crm'), 'LeadDetailPage');
const ServiceRequests = L(() => import('./pages/Crm'), 'ServiceRequestsPage');
const Audit = L(() => import('./pages/Audit'), 'AuditPage');
const SalesTeam = L(() => import('./pages/Sales'), 'SalesTeamPage');
const SalesLeaderboard = L(() => import('./pages/Sales'), 'LeaderboardPage');
const SalesCustomers = L(() => import('./pages/Sales'), 'SalesCustomersPage');
const Referrals = L(() => import('./pages/Referrals'), 'ReferralCommissionsPage');
const Notifications = L(() => import('./pages/Profile'), 'NotificationsPage');
const Profile = L(() => import('./pages/Profile'), 'ProfilePage');

/** UI-only guard for navigation; the backend enforces every permission independently. */
function Need({ any, children }: { any: string[]; children: ReactNode }) {
  const { canAny } = useAuth();
  const { t } = useI18n();
  if (!canAny(...any)) return <Notice kind="warn">{t('e.PERMISSION_DENIED')}</Notice>;
  return <>{children}</>;
}

export default function App() {
  const { status, gate } = useAuth();
  if (status === 'loading') return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
  if (status !== 'ready') return <LoginPage />;
  if (gate) return <GatePage />;
  const g = (any: string[], el: ReactNode) => <Need any={any}>{el}</Need>;
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="customers" element={g(['customers.read'], <CustomersList />)} />
          <Route path="customers/new" element={g(['customers.create'], <CustomerNew />)} />
          <Route path="customers/:id" element={g(['customers.read'], <CustomerDetail />)} />
          <Route path="applications" element={g(['applications.read'], <Applications />)} />
          <Route path="applications/new" element={g(['applications.create'], <ApplicationNew />)} />
          <Route path="applications/:id" element={g(['applications.read'], <ApplicationDetail />)} />
          <Route path="approvals" element={g(['approvals.read'], <Approvals />)} />
          <Route path="approvals/:id" element={g(['approvals.read'], <ApprovalDetail />)} />
          <Route path="accounts" element={g(['accounts.read'], <Accounts />)} />
          <Route path="accounts/:id" element={g(['accounts.read'], <AccountDetail />)} />
          <Route path="cashier" element={g(['cash.session', 'cash.verify'], <Cashier />)} />
          <Route path="transactions" element={g(['transactions.read'], <Transactions />)} />
          <Route path="transactions/:id" element={g(['transactions.read'], <TransactionDetail />)} />
          <Route path="fd" element={g(['deposits.read'], <FdList />)} />
          <Route path="fd/:accountId" element={g(['deposits.read'], <FdDetail />)} />
          <Route path="rd" element={g(['deposits.read'], <RdList />)} />
          <Route path="rd/:accountId" element={g(['deposits.read'], <RdDetail />)} />
          <Route path="daily-deposit" element={g(['deposits.read'], <DdList />)} />
          <Route path="daily-deposit/:accountId" element={g(['deposits.read'], <DdDetail />)} />
          <Route path="chit-fund" element={g(['deposits.read'], <Chit />)} />
          <Route path="chit-fund/groups/:id" element={g(['deposits.read'], <ChitGroup />)} />
          <Route path="loan-applications" element={g(['loans.read'], <LoanApps />)} />
          <Route path="loan-applications/new" element={g(['loans.create'], <LoanAppNew />)} />
          <Route path="loan-applications/:id" element={g(['loans.read'], <LoanAppDetail />)} />
          {/* approval entities link to /loans/applications/:id */}
          <Route path="loans/applications/:id" element={g(['loans.read'], <LoanAppDetail />)} />
          <Route path="loans" element={g(['loans.read'], <Loans />)} />
          <Route path="loans/:id" element={g(['loans.read'], <LoanDetail />)} />
          <Route path="payments" element={g(['payments.read'], <Payments />)} />
          <Route path="payments/:id" element={g(['payments.read'], <PaymentDetail />)} />
          <Route path="ledger" element={g(['ledger.read'], <Ledger />)} />
          <Route path="reports" element={g(['reports.operational', 'reports.financial'], <Reports />)} />
          <Route path="employees" element={g(['employees.read'], <Employees />)} />
          <Route path="employees/new" element={g(['employees.create'], <EmployeeNew />)} />
          <Route path="employees/:id" element={g(['employees.read'], <EmployeeDetail />)} />
          <Route path="settings" element={g(['settings.read'], <SettingsPage />)} />
          <Route path="leads" element={g(['leads.read'], <Leads />)} />
          <Route path="leads/:id" element={g(['leads.read'], <LeadDetail />)} />
          <Route path="service-requests" element={g(['service_requests.read'], <ServiceRequests />)} />
          <Route path="audit" element={g(['audit.read'], <Audit />)} />
          <Route path="sales/team" element={g(['sales_team.manage', 'sales_team.oversee'], <SalesTeam />)} />
          <Route path="sales/leaderboard" element={g(['sales_team.view', 'sales_team.oversee'], <SalesLeaderboard />)} />
          <Route path="sales/customers" element={g(['sales_records.manage', 'sales_team.oversee'], <SalesCustomers />)} />
          <Route path="referrals" element={g(['referrals.read', 'staff_commissions.read'], <Referrals />)} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
