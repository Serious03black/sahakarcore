/**
 * Reference (non-transactional) configuration data.
 * Single source for both `prisma/seed.ts` and the generated `database/seed.sql`.
 *
 * IMPORTANT: interest rates, scheme parameters, limits and the chart of accounts
 * below are STARTING CONFIGURATION ONLY. They must be reviewed and changed by the
 * institution (and its auditor / accountant) before use. All of them are editable
 * at runtime and versioned; nothing here is hardcoded in business logic.
 */

export const ROLES = [
  { code: 'SUPER_ADMIN', name: 'CEO / Super Admin', rank: 100, description: 'Chief executive: final approvals, institution settings, full oversight' },
  { code: 'MANAGER', name: 'Branch Manager', rank: 80, description: 'Employee administration, first-level approvals, daily operations' },
  { code: 'ACCOUNTANT', name: 'Accountant', rank: 50, description: 'Accounting, ledger, customer & account opening, KYC document capture, financial reports' },
  { code: 'CUSTOMER_SERVICE_ASSOCIATE', name: 'Customer Service Associate', rank: 40, description: 'Customer registration, KYC, account applications' },
  { code: 'CASHIER', name: 'Cashier', rank: 40, description: 'Cash deposits, withdrawals, cash sessions' },
  { code: 'FD_RD_OPERATOR', name: 'FD/RD Operator', rank: 40, description: 'FD, RD, Daily Deposit and Chit Fund servicing' },
  { code: 'SALES_TEAM_LEADER', name: 'Sales Team Leader', rank: 35, description: 'Creates and manages a team of sales executives, records their monthly sales' },
  { code: 'SALES_EXECUTIVE', name: 'Sales Executive', rank: 30, description: 'Leads, follow-ups and customer acquisition' },
  { code: 'TELECALLER', name: 'Telecaller', rank: 30, description: 'Telecalling leads, follow-ups and FD customer acquisition' },
  { code: 'CUSTOMER', name: 'Customer', rank: 0, description: 'Customer portal user' },
] as const;

export const PERMISSIONS: Array<{ code: string; module: string; description: string }> = [
  ['dashboard.view', 'dashboard', 'View role dashboard'],
  ['employees.read', 'employees', 'View employees'],
  ['employees.create', 'employees', 'Create employees'],
  ['employees.update', 'employees', 'Update employees, roles and status'],
  ['employees.reset_password', 'employees', 'Reset employee passwords'],
  ['employees.permissions', 'employees', 'Grant / deny individual permissions'],
  ['employees.activity', 'employees', 'View employee activity'],
  ['customers.read', 'customers', 'View customers'],
  ['customers.create', 'customers', 'Register customers'],
  ['customers.update', 'customers', 'Update customer details'],
  ['kyc.manage', 'kyc', 'Capture KYC information'],
  ['kyc.verify', 'kyc', 'Verify or reject KYC'],
  ['documents.upload', 'kyc', 'Upload customer documents'],
  ['documents.read', 'kyc', 'View / download customer documents'],
  ['applications.read', 'applications', 'View account applications'],
  ['applications.create', 'applications', 'Create and submit account applications'],
  ['applications.cancel', 'applications', 'Cancel draft / returned applications'],
  ['approvals.read', 'approvals', 'View approval requests'],
  ['approvals.act', 'approvals', 'Approve / reject / return approval requests'],
  ['accounts.read', 'accounts', 'View accounts and balances'],
  ['accounts.manage', 'accounts', 'Freeze / unfreeze / mark dormant accounts'],
  ['holds.manage', 'accounts', 'Place and release holds and liens'],
  ['transactions.read', 'transactions', 'View transactions'],
  ['transactions.post', 'transactions', 'Post approved transactions'],
  ['transactions.reverse', 'transactions', 'Request transaction reversals'],
  ['cash.deposit', 'cashier', 'Accept cash deposits'],
  ['cash.withdraw', 'cashier', 'Pay cash withdrawals'],
  ['cash.session', 'cashier', 'Open / close own cash session'],
  ['cash.verify', 'cashier', 'Verify cash sessions'],
  ['ledger.read', 'ledger', 'View ledger, journals and trial balance'],
  ['ledger.manage', 'ledger', 'Manage chart of accounts and mappings'],
  ['ledger.day_close', 'ledger', 'Perform day closing'],
  ['ledger.reconcile', 'ledger', 'Run reconciliation'],
  ['deposits.read', 'deposits', 'View FD / RD / Daily Deposit / Chit accounts'],
  ['fd.operate', 'deposits', 'Service fixed deposits'],
  ['rd.operate', 'deposits', 'Service recurring deposits'],
  ['dd.operate', 'deposits', 'Service daily deposit accounts'],
  ['dd.collect', 'deposits', 'Record daily deposit collections'],
  ['chit.operate', 'deposits', 'Manage chit groups, installments and auctions'],
  ['loans.read', 'loans', 'View loans and loan applications'],
  ['loans.create', 'loans', 'Create loan applications'],
  ['loans.verify', 'loans', 'Record loan verification and proposed sanction terms'],
  ['loans.disburse', 'loans', 'Disburse sanctioned loans'],
  ['loans.repay', 'loans', 'Accept loan repayments and foreclosures'],
  ['payments.read', 'payments', 'View online payment requests'],
  ['payments.manage', 'payments', 'Process payouts, refunds and reconciliation'],
  ['reports.operational', 'reports', 'Operational reports'],
  ['reports.financial', 'reports', 'Financial reports'],
  ['audit.read', 'audit', 'View audit logs'],
  ['settings.read', 'settings', 'View system settings'],
  ['settings.manage', 'settings', 'Change system settings and limits'],
  ['schemes.manage', 'settings', 'Create new scheme versions'],
  ['workflows.manage', 'settings', 'Configure approval workflows'],
  ['leads.read', 'sales', 'View leads'],
  ['leads.manage', 'sales', 'Create and update leads and follow-ups'],
  ['sales_team.manage', 'sales', 'Sales Team Leader: create / manage own team members and record their monthly sales'],
  ['sales_team.view', 'sales', 'View own sales team monthly leaderboard'],
  ['sales_team.oversee', 'sales', 'View every sales team, leaderboard and customer record (read-only)'],
  ['sales_records.manage', 'sales', 'Add / edit / delete own acquired-customer reference records'],
  ['referrals.read', 'referrals', 'View customer referrals and referral commissions'],
  ['referrals.manage', 'referrals', 'Link a referrer to a customer and run the monthly commission calculation'],
  ['staff_commissions.read', 'referrals', 'View staff FD sourcing commissions'],
  ['staff_commissions.manage', 'referrals', 'Calculate and pay staff FD sourcing commissions'],
  ['service_requests.read', 'service', 'View customer service requests'],
  ['service_requests.manage', 'service', 'Process customer service requests'],
  ['customer.self', 'customer', 'Customer self-service (own data only)'],
].map(([code, module, description]) => ({ code, module, description }));

const ALL_STAFF = PERMISSIONS.map((p) => p.code).filter((c) => c !== 'customer.self');

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  // Segregation of duties: the CEO does not handle cash, and oversees (does not run) sales teams.
  SUPER_ADMIN: ALL_STAFF.filter((c) => !['cash.deposit', 'cash.withdraw', 'cash.session', 'dd.collect', 'sales_team.manage', 'sales_team.view', 'sales_records.manage'].includes(c)),
  MANAGER: [
    'dashboard.view', 'employees.read', 'employees.create', 'employees.update', 'employees.reset_password',
    'employees.permissions', 'employees.activity', 'customers.read', 'customers.create', 'customers.update',
    'kyc.manage', 'kyc.verify', 'documents.upload', 'documents.read', 'applications.read', 'applications.create',
    'applications.cancel', 'approvals.read', 'approvals.act', 'accounts.read', 'accounts.manage', 'holds.manage',
    'transactions.read', 'transactions.post', 'transactions.reverse', 'cash.verify', 'ledger.read',
    'ledger.day_close', 'ledger.reconcile', 'deposits.read', 'fd.operate', 'rd.operate', 'dd.operate',
    'chit.operate', 'loans.read', 'loans.create', 'loans.verify', 'loans.disburse', 'loans.repay',
    'payments.read', 'payments.manage', 'reports.operational', 'settings.read', 'leads.read',
    'service_requests.read', 'service_requests.manage', 'sales_team.oversee', 'referrals.read', 'referrals.manage',
    'staff_commissions.read', 'staff_commissions.manage',
  ],
  ACCOUNTANT: [
    'dashboard.view', 'customers.read', 'customers.create', 'customers.update', 'kyc.manage', 'documents.upload',
    'documents.read', 'applications.read', 'applications.create', 'applications.cancel', 'approvals.read',
    'accounts.read', 'transactions.read', 'ledger.read', 'ledger.day_close', 'ledger.reconcile', 'deposits.read',
    'loans.read', 'loans.create', 'payments.read', 'reports.operational', 'reports.financial', 'settings.read',
    'service_requests.read', 'service_requests.manage', 'referrals.read', 'referrals.manage', 'staff_commissions.read',
  ],
  CUSTOMER_SERVICE_ASSOCIATE: [
    'dashboard.view', 'customers.read', 'customers.create', 'customers.update', 'kyc.manage', 'documents.upload',
    'documents.read', 'applications.read', 'applications.create', 'applications.cancel', 'approvals.read',
    'accounts.read', 'deposits.read', 'loans.read', 'loans.create', 'leads.read', 'service_requests.read',
    'service_requests.manage', 'referrals.read', 'referrals.manage',
  ],
  CASHIER: [
    'dashboard.view', 'customers.read', 'accounts.read', 'transactions.read', 'transactions.post',
    'transactions.reverse', 'cash.deposit', 'cash.withdraw', 'cash.session', 'deposits.read', 'rd.operate',
    'applications.read', 'applications.create', 'applications.cancel', 'staff_commissions.read',
    'loans.read', 'loans.repay', 'payments.read', 'reports.operational',
  ],
  FD_RD_OPERATOR: [
    'dashboard.view', 'customers.read', 'accounts.read', 'transactions.read', 'applications.read',
    'applications.create', 'deposits.read', 'fd.operate', 'rd.operate', 'dd.operate', 'dd.collect',
    'chit.operate', 'loans.read', 'reports.operational',
  ],
  SALES_TEAM_LEADER: [
    'dashboard.view', 'leads.read', 'leads.manage', 'customers.read', 'applications.read', 'applications.create',
    'applications.cancel', 'deposits.read', 'sales_team.manage', 'sales_team.view', 'sales_records.manage',
    'staff_commissions.read',
  ],
  SALES_EXECUTIVE: [
    'dashboard.view', 'leads.read', 'leads.manage', 'customers.read', 'applications.read', 'applications.create',
    'applications.cancel', 'deposits.read', 'sales_team.view', 'sales_records.manage', 'staff_commissions.read',
  ],
  TELECALLER: [
    'dashboard.view', 'leads.read', 'leads.manage', 'customers.read', 'applications.read', 'applications.create',
    'applications.cancel', 'deposits.read', 'sales_team.view', 'sales_records.manage', 'staff_commissions.read',
  ],
  CUSTOMER: ['customer.self'],
};

export const BRANCHES = [{ code: '001', name: 'Head Office', address: 'Synthetic address, Pune, Maharashtra' }];

export const LEDGER_ACCOUNTS: Array<{
  code: string; name: string; name_mr: string; account_type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  normal_balance: 'DEBIT' | 'CREDIT'; parent?: string; is_postable: boolean;
}> = [
  { code: '1000', name: 'Assets', name_mr: 'मालमत्ता', account_type: 'ASSET', normal_balance: 'DEBIT', is_postable: false },
  { code: '1100', name: 'Cash in Hand', name_mr: 'हातातील रोख', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1000', is_postable: false },
  { code: '1101', name: 'Cash - Main Counter', name_mr: 'रोख - मुख्य काउंटर', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1100', is_postable: true },
  { code: '1102', name: 'Cash - Counter 2', name_mr: 'रोख - काउंटर २', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1100', is_postable: true },
  { code: '1200', name: 'Bank Balances', name_mr: 'बँक शिल्लक', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1000', is_postable: false },
  { code: '1201', name: 'Bank - Settlement Current Account', name_mr: 'बँक - चालू खाते', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1200', is_postable: true },
  { code: '1300', name: 'Payment Gateway Clearing', name_mr: 'पेमेंट गेटवे क्लिअरिंग', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1000', is_postable: true },
  { code: '1310', name: 'Daily Deposit Collections in Transit', name_mr: 'दैनिक ठेव संकलन (प्रवासात)', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1000', is_postable: true },
  { code: '1400', name: 'Loans and Advances', name_mr: 'कर्जे व अग्रिमे', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1000', is_postable: false },
  { code: '1401', name: 'Loans Receivable - Members', name_mr: 'सभासद कर्ज येणे', account_type: 'ASSET', normal_balance: 'DEBIT', parent: '1400', is_postable: true },
  { code: '2000', name: 'Liabilities', name_mr: 'देणी', account_type: 'LIABILITY', normal_balance: 'CREDIT', is_postable: false },
  { code: '2100', name: 'Member Deposits', name_mr: 'सभासद ठेवी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2000', is_postable: false },
  { code: '2101', name: 'Savings Deposits', name_mr: 'बचत ठेवी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2100', is_postable: true },
  { code: '2102', name: 'Fixed Deposits', name_mr: 'मुदत ठेवी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2100', is_postable: true },
  { code: '2103', name: 'Recurring Deposits', name_mr: 'आवर्ती ठेवी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2100', is_postable: true },
  { code: '2104', name: 'Daily Deposits', name_mr: 'दैनिक ठेवी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2100', is_postable: true },
  { code: '2105', name: 'Current Deposits', name_mr: 'चालू ठेवी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2100', is_postable: true },
  { code: '2200', name: 'Chit Fund', name_mr: 'भिशी निधी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2000', is_postable: false },
  { code: '2201', name: 'Chit Subscriptions Pool', name_mr: 'भिशी वर्गणी', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2200', is_postable: true },
  { code: '2202', name: 'Chit Dividend Payable', name_mr: 'भिशी लाभांश देय', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2200', is_postable: true },
  { code: '2300', name: 'Online Withdrawal Payable', name_mr: 'ऑनलाइन पैसे काढणे देय', account_type: 'LIABILITY', normal_balance: 'CREDIT', parent: '2000', is_postable: true },
  { code: '3000', name: 'Equity', name_mr: 'भांडवल', account_type: 'EQUITY', normal_balance: 'CREDIT', is_postable: false },
  { code: '3100', name: 'Share Capital', name_mr: 'भाग भांडवल', account_type: 'EQUITY', normal_balance: 'CREDIT', parent: '3000', is_postable: true },
  { code: '3200', name: 'Reserve Fund', name_mr: 'राखीव निधी', account_type: 'EQUITY', normal_balance: 'CREDIT', parent: '3000', is_postable: true },
  { code: '4000', name: 'Income', name_mr: 'उत्पन्न', account_type: 'INCOME', normal_balance: 'CREDIT', is_postable: false },
  { code: '4100', name: 'Interest on Loans', name_mr: 'कर्जावरील व्याज', account_type: 'INCOME', normal_balance: 'CREDIT', parent: '4000', is_postable: true },
  { code: '4200', name: 'Penal Interest and Charges', name_mr: 'दंड व्याज व शुल्क', account_type: 'INCOME', normal_balance: 'CREDIT', parent: '4000', is_postable: true },
  { code: '4300', name: 'Loan Processing Fees', name_mr: 'कर्ज प्रक्रिया शुल्क', account_type: 'INCOME', normal_balance: 'CREDIT', parent: '4000', is_postable: true },
  { code: '4400', name: 'Chit Foreman Commission', name_mr: 'भिशी फोरमन कमिशन', account_type: 'INCOME', normal_balance: 'CREDIT', parent: '4000', is_postable: true },
  { code: '4500', name: 'Premature Closure Charges', name_mr: 'मुदतपूर्व बंद शुल्क', account_type: 'INCOME', normal_balance: 'CREDIT', parent: '4000', is_postable: true },
  { code: '5000', name: 'Expenses', name_mr: 'खर्च', account_type: 'EXPENSE', normal_balance: 'DEBIT', is_postable: false },
  { code: '5100', name: 'Interest on Deposits', name_mr: 'ठेवींवरील व्याज', account_type: 'EXPENSE', normal_balance: 'DEBIT', parent: '5000', is_postable: true },
  { code: '5200', name: 'Cash Shortage / Excess', name_mr: 'रोख कमी / जास्त', account_type: 'EXPENSE', normal_balance: 'DEBIT', parent: '5000', is_postable: true },
  { code: '5300', name: 'Daily Deposit Agent Commission', name_mr: 'दैनिक ठेव प्रतिनिधी कमिशन', account_type: 'EXPENSE', normal_balance: 'DEBIT', parent: '5000', is_postable: true },
  { code: '5400', name: 'Customer Referral Commission', name_mr: 'ग्राहक संदर्भ कमिशन', account_type: 'EXPENSE', normal_balance: 'DEBIT', parent: '5000', is_postable: true },
];

/** Business event -> GL account. Change these (not code) when the accountant re-maps. */
export const LEDGER_MAPPINGS: Array<{ mapping_key: string; code: string; description: string }> = [
  { mapping_key: 'CASH_IN_HAND', code: '1101', description: 'Default cash ledger (each cash register has its own ledger)' },
  { mapping_key: 'BANK_SETTLEMENT', code: '1201', description: 'Bank account receiving gateway settlements / paying payouts' },
  { mapping_key: 'PAYMENT_GATEWAY_CLEARING', code: '1300', description: 'Verified online collections awaiting settlement' },
  { mapping_key: 'DD_COLLECTION_IN_TRANSIT', code: '1310', description: 'Daily deposit cash held by agents until remitted to a cashier' },
  { mapping_key: 'LOANS_RECEIVABLE', code: '1401', description: 'Loan principal outstanding (loan account sub-ledger)' },
  { mapping_key: 'SAVINGS_DEPOSITS', code: '2101', description: 'Savings account deposits' },
  { mapping_key: 'CURRENT_DEPOSITS', code: '2105', description: 'Current account deposits' },
  { mapping_key: 'FD_DEPOSITS', code: '2102', description: 'Fixed deposits' },
  { mapping_key: 'RD_DEPOSITS', code: '2103', description: 'Recurring deposits' },
  { mapping_key: 'DD_DEPOSITS', code: '2104', description: 'Daily deposits' },
  { mapping_key: 'CHIT_SUBSCRIPTIONS', code: '2201', description: 'Chit subscriptions collected from members' },
  { mapping_key: 'CHIT_DIVIDEND_PAYABLE', code: '2202', description: 'Auction discount payable to members as dividend' },
  { mapping_key: 'ONLINE_WITHDRAWAL_PAYABLE', code: '2300', description: 'Approved online withdrawals awaiting bank payout' },
  { mapping_key: 'LOAN_INTEREST_INCOME', code: '4100', description: 'Interest received on loans (cash basis)' },
  { mapping_key: 'PENAL_INCOME', code: '4200', description: 'Penal interest, late fees and RD penalties' },
  { mapping_key: 'PROCESSING_FEE_INCOME', code: '4300', description: 'Loan processing fees' },
  { mapping_key: 'CHIT_COMMISSION_INCOME', code: '4400', description: 'Foreman commission on chit auctions' },
  { mapping_key: 'PREMATURE_CHARGES_INCOME', code: '4500', description: 'Foreclosure charges' },
  { mapping_key: 'DEPOSIT_INTEREST_EXPENSE', code: '5100', description: 'Interest paid on FD / RD / Daily deposits' },
  { mapping_key: 'CASH_DIFFERENCE', code: '5200', description: 'Cash shortage (debit) / excess (credit) at session close' },
  { mapping_key: 'REFERRAL_COMMISSION_EXPENSE', code: '5400', description: 'Monthly commission paid to customers for referred chit investment' },
];

export const ACCOUNT_TYPES = [
  { code: 'SAVINGS', category: 'SAVINGS', name_en: 'Saving Account', name_mr: 'बचत खाते', number_code: '10', opening_workflow_code: 'ACCOUNT_OPENING', control_mapping_key: 'SAVINGS_DEPOSITS', allow_cash_deposit: true, allow_cash_withdrawal: true },
  { code: 'CURRENT', category: 'CURRENT', name_en: 'Current Account', name_mr: 'चालू खाते', number_code: '15', opening_workflow_code: 'ACCOUNT_OPENING', control_mapping_key: 'CURRENT_DEPOSITS', allow_cash_deposit: true, allow_cash_withdrawal: true },
  { code: 'RD', category: 'RECURRING_DEPOSIT', name_en: 'Recurring Deposit', name_mr: 'आवर्ती ठेव', number_code: '20', opening_workflow_code: 'ACCOUNT_OPENING', control_mapping_key: 'RD_DEPOSITS', allow_cash_deposit: false, allow_cash_withdrawal: false },
  { code: 'FD', category: 'FIXED_DEPOSIT', name_en: 'Fixed Deposit', name_mr: 'मुदत ठेव', number_code: '30', opening_workflow_code: 'ACCOUNT_OPENING', control_mapping_key: 'FD_DEPOSITS', allow_cash_deposit: false, allow_cash_withdrawal: false },
  { code: 'DAILY_DEPOSIT', category: 'DAILY_DEPOSIT', name_en: 'Daily Deposit', name_mr: 'दैनिक ठेव', number_code: '40', opening_workflow_code: 'ACCOUNT_OPENING', control_mapping_key: 'DD_DEPOSITS', allow_cash_deposit: false, allow_cash_withdrawal: false },
  { code: 'CHIT_FUND', category: 'CHIT_FUND', name_en: 'Chit Fund', name_mr: 'भिशी', number_code: '50', opening_workflow_code: 'ACCOUNT_OPENING', control_mapping_key: 'CHIT_SUBSCRIPTIONS', allow_cash_deposit: false, allow_cash_withdrawal: false },
  { code: 'LOAN', category: 'LOAN', name_en: 'Loan Account', name_mr: 'कर्ज खाते', number_code: '60', opening_workflow_code: 'LOAN_SANCTION', control_mapping_key: 'LOANS_RECEIVABLE', allow_cash_deposit: false, allow_cash_withdrawal: false },
] as const;

export const WORKFLOWS = [
  {
    code: 'ACCOUNT_OPENING', version: 1, name: 'Account opening - Manager then CEO', entity_type: 'ACCOUNT_APPLICATION',
    steps: [
      { step_order: 1, name: 'Manager review', role_code: 'MANAGER', pending_status: 'MANAGER_PENDING', approved_status: 'MANAGER_APPROVED', sla_hours: 24 },
      { step_order: 2, name: 'CEO final approval', role_code: 'SUPER_ADMIN', pending_status: 'CEO_PENDING', approved_status: 'CEO_APPROVED', sla_hours: 48 },
    ],
  },
  {
    code: 'LOAN_SANCTION', version: 1, name: 'Loan - Manager verification then CEO sanction', entity_type: 'LOAN_APPLICATION',
    steps: [
      { step_order: 1, name: 'Manager verification', role_code: 'MANAGER', pending_status: 'UNDER_VERIFICATION', approved_status: 'VERIFIED', sla_hours: 48 },
      { step_order: 2, name: 'CEO sanction', role_code: 'SUPER_ADMIN', pending_status: 'CEO_PENDING', approved_status: 'SANCTIONED', sla_hours: 48 },
    ],
  },
  {
    code: 'HIGH_VALUE_WITHDRAWAL', version: 1, name: 'High value cash withdrawal - Manager', entity_type: 'TRANSACTION',
    steps: [{ step_order: 1, name: 'Manager authorisation', role_code: 'MANAGER', pending_status: 'PENDING_APPROVAL', approved_status: 'APPROVED', sla_hours: 2 }],
  },
  {
    code: 'TXN_REVERSAL', version: 1, name: 'Transaction reversal - Manager', entity_type: 'TRANSACTION_REVERSAL',
    steps: [{ step_order: 1, name: 'Manager authorisation', role_code: 'MANAGER', pending_status: 'PENDING_APPROVAL', approved_status: 'APPROVED', sla_hours: 24 }],
  },
  {
    code: 'ONLINE_WITHDRAWAL', version: 1, name: 'Online withdrawal - Manager', entity_type: 'PAYMENT_REQUEST',
    steps: [{ step_order: 1, name: 'Manager authorisation', role_code: 'MANAGER', pending_status: 'PENDING_APPROVAL', approved_status: 'APPROVED', sla_hours: 24 }],
  },
];

export const TRANSACTION_LIMITS = [
  { txn_type: 'CASH_DEPOSIT', channel: 'CASH', approval_threshold: null, max_per_txn: '1000000.00', daily_limit: null, approval_workflow_code: null },
  { txn_type: 'CASH_WITHDRAWAL', channel: 'CASH', approval_threshold: '200000.00', max_per_txn: '1000000.00', daily_limit: '500000.00', approval_workflow_code: 'HIGH_VALUE_WITHDRAWAL' },
  { txn_type: 'ONLINE_DEPOSIT', channel: 'ONLINE', approval_threshold: null, max_per_txn: '500000.00', daily_limit: '1000000.00', approval_workflow_code: null },
  { txn_type: 'ONLINE_WITHDRAWAL', channel: 'ONLINE', approval_threshold: '0.00', max_per_txn: '200000.00', daily_limit: '200000.00', approval_workflow_code: 'ONLINE_WITHDRAWAL' },
] as const;

export const SYSTEM_SETTINGS: Array<{ setting_key: string; value: string; value_type: string; description: string; is_public?: boolean }> = [
  { setting_key: 'institution.name', value: 'SahakarCore Demo Patsanstha', value_type: 'STRING', description: 'Institution display name', is_public: true },
  { setting_key: 'institution.name_mr', value: 'सहकारकोर डेमो पतसंस्था', value_type: 'STRING', description: 'Institution name in Marathi', is_public: true },
  { setting_key: 'institution.address', value: 'Synthetic address, Pune, Maharashtra', value_type: 'STRING', description: 'Address printed on receipts and statements', is_public: true },
  { setting_key: 'institution.registration_no', value: 'REG-DEMO-0001', value_type: 'STRING', description: 'Registration number printed on statements', is_public: true },
  { setting_key: 'security.enforce_mfa', value: 'true', value_type: 'BOOLEAN', description: 'Require TOTP MFA for the roles listed in security.mfa_roles' },
  { setting_key: 'security.mfa_roles', value: 'SUPER_ADMIN,MANAGER', value_type: 'STRING', description: 'Roles that must use MFA' },
  { setting_key: 'security.max_failed_logins', value: '5', value_type: 'NUMBER', description: 'Failed logins before the account is locked' },
  { setting_key: 'security.lockout_minutes', value: '15', value_type: 'NUMBER', description: 'Lockout duration after too many failures' },
  { setting_key: 'security.password_min_length', value: '10', value_type: 'NUMBER', description: 'Minimum password length' },
  { setting_key: 'accounts.savings_min_balance', value: '500.00', value_type: 'NUMBER', description: 'Minimum balance applied to new savings accounts' },
  { setting_key: 'kyc.required_documents', value: 'PHOTO,ID_PROOF', value_type: 'STRING', description: 'Documents required before an application can be submitted' },
  { setting_key: 'deposits.senior_citizen_age', value: '60', value_type: 'NUMBER', description: 'Age at which the FD senior citizen bonus applies' },
  { setting_key: 'cash.max_difference_without_verification', value: '0.00', value_type: 'NUMBER', description: 'Cash differences above this need manager verification' },
  { setting_key: 'payments.request_expiry_minutes', value: '30', value_type: 'NUMBER', description: 'Online deposit request expiry' },
  { setting_key: 'referral.enabled', value: 'true', value_type: 'BOOLEAN', description: 'Pay referral commission on referred customers\' chit installments and FDs' },
  { setting_key: 'referral.chit_commission_percent', value: '1.00', value_type: 'NUMBER', description: 'Fixed % of a referred customer\'s chit installments paid in a month, credited to the referrer' },
  { setting_key: 'referral.fd_existing_percent', value: '0.50', value_type: 'NUMBER', description: 'Annual % of a referred customer\'s active FD principal when the referrer also holds an active FD' },
  { setting_key: 'referral.fd_only_percent', value: '0.30', value_type: 'NUMBER', description: 'Annual % of a referred customer\'s active FD principal when the referrer holds no active FD' },
  { setting_key: 'staff_commission.fd_telecaller_percent', value: '0.30', value_type: 'NUMBER', description: 'Annual % of active FD principal earned by a Telecaller who sourced the FD' },
  { setting_key: 'staff_commission.fd_sales_percent', value: '0.30', value_type: 'NUMBER', description: 'Annual % of active FD principal earned by Sales Executive / Leader who sourced the FD' },
  { setting_key: 'staff_commission.fd_cashier_percent', value: '1.50', value_type: 'NUMBER', description: 'Annual % of active FD principal earned by a Cashier who sourced the FD' },
  { setting_key: 'staff_commission.fd_management_percent', value: '0.20', value_type: 'NUMBER', description: 'Annual % of active FD principal earned by Manager / CEO who sourced the FD' },
];

const FROM = '2026-04-01';
export const FD_SCHEMES = [
  { code: 'FD-STD', version: 1, name_en: 'Standard Fixed Deposit', name_mr: 'सामान्य मुदत ठेव', min_amount: '100000.00', max_amount: '10000000.00', min_tenure_months: 12, max_tenure_months: 60, interest_rate: '7.5000', senior_citizen_bonus: '0.5000', compounding: 'QUARTERLY', premature_penalty_rate: '1.0000', min_lock_in_months: 3, effective_from: FROM },
  { code: 'FD-REGULAR', version: 1, name_en: 'Regular Fixed Deposit (6.5%)', name_mr: 'नियमित मुदत ठेव (६.५%)', min_amount: '100000.00', max_amount: '10000000.00', min_tenure_months: 12, max_tenure_months: 60, interest_rate: '6.5000', senior_citizen_bonus: '0.5000', compounding: 'QUARTERLY', premature_penalty_rate: '1.0000', min_lock_in_months: 3, effective_from: FROM },
  { code: 'FD-SHORT', version: 1, name_en: 'Short Term Fixed Deposit', name_mr: 'अल्प मुदत ठेव', min_amount: '100000.00', max_amount: '5000000.00', min_tenure_months: 3, max_tenure_months: 11, interest_rate: '6.2500', senior_citizen_bonus: '0.2500', compounding: 'SIMPLE', premature_penalty_rate: '1.0000', min_lock_in_months: 1, effective_from: FROM },
];
export const RD_SCHEMES = [
  { code: 'RD-STD', version: 1, name_en: 'Standard Recurring Deposit', name_mr: 'सामान्य आवर्ती ठेव', min_installment: '10000.00', installment_multiple: '10.00', min_tenure_months: 6, max_tenure_months: 60, interest_rate: '7.0000', compounding: 'QUARTERLY', penalty_per_hundred: '1.50', grace_days: 5, max_missed_installments: 6, premature_penalty_rate: '1.0000', effective_from: FROM },
];
export const DD_SCHEMES = [
  { code: 'DD-STD', version: 1, name_en: 'Daily Deposit (Pigmy)', name_mr: 'दैनिक ठेव (पिग्मी)', min_daily_amount: '20.00', tenure_months: 12, interest_rate: '4.0000', agent_commission_rate: '2.0000', premature_penalty_rate: '1.0000', min_lock_in_months: 3, effective_from: FROM },
];
export const CHIT_SCHEMES = [
  { code: 'CHIT-1L-20', version: 1, name_en: 'Chit 1 Lakh / 20 months', name_mr: 'भिशी १ लाख / २० महिने', chit_value: '100000.00', member_count: 20, duration_months: 20, installment_amount: '5000.00', foreman_commission_rate: '5.0000', max_discount_rate: '30.0000', late_fee_per_installment: '50.00' },
];
export const LOAN_SCHEMES = [
  { code: 'PL-STD', version: 1, name_en: 'Personal Loan', name_mr: 'वैयक्तिक कर्ज', loan_type: 'PERSONAL', interest_rate: '12.0000', interest_method: 'REDUCING_BALANCE', min_amount: '10000.00', max_amount: '500000.00', min_tenure_months: 6, max_tenure_months: 60, processing_fee_rate: '1.0000', penal_rate: '2.0000', foreclosure_charge_rate: '2.0000', guarantors_required: 2, effective_from: FROM },
  { code: 'GOLD', version: 1, name_en: 'Gold Loan', name_mr: 'सोने तारण कर्ज', loan_type: 'GOLD', interest_rate: '9.5000', interest_method: 'REDUCING_BALANCE', min_amount: '5000.00', max_amount: '1000000.00', min_tenure_months: 3, max_tenure_months: 24, processing_fee_rate: '0.5000', penal_rate: '2.0000', foreclosure_charge_rate: '0.0000', guarantors_required: 0, effective_from: FROM },
  { code: 'BIZ-FLAT', version: 1, name_en: 'Small Business Loan (flat)', name_mr: 'लघु व्यवसाय कर्ज (फ्लॅट)', loan_type: 'BUSINESS', interest_rate: '11.0000', interest_method: 'FLAT', min_amount: '25000.00', max_amount: '1000000.00', min_tenure_months: 12, max_tenure_months: 60, processing_fee_rate: '1.0000', penal_rate: '2.0000', foreclosure_charge_rate: '2.0000', guarantors_required: 1, effective_from: FROM },
];

export const FINANCIAL_YEARS = [
  { code: 'FY2026-27', start_date: '2026-04-01', end_date: '2027-03-31' },
  { code: 'FY2027-28', start_date: '2027-04-01', end_date: '2028-03-31' },
];

export const CASH_REGISTERS = [
  { code: 'CTR1', name: 'Main Counter', branch: '001', ledger: '1101' },
  { code: 'CTR2', name: 'Counter 2', branch: '001', ledger: '1102' },
];
