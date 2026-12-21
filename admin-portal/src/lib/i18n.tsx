import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { humanize } from './format';
import { enPages, mrPages } from './i18n-pages';
import { enSales, mrSales } from './i18n-sales';

export type Lang = 'en' | 'mr';
type Dict = Record<string, string>;

const en: Dict = {
  // app
  'app.name': 'SahakarCore', 'app.tagline': 'Patsanstha Management System', 'app.admin': 'Staff Portal',
  // nav
  'nav.dashboard': 'Dashboard', 'nav.customers': 'Customers', 'nav.applications': 'Account Applications', 'nav.approvals': 'Approvals',
  'nav.accounts': 'Accounts', 'nav.cashier': 'Cash Counter', 'nav.transactions': 'Transactions', 'nav.fd': 'Fixed Deposits', 'nav.rd': 'Recurring Deposits',
  'nav.dd': 'Daily Deposits', 'nav.chit': 'Chit Fund', 'nav.loanApps': 'Loan Applications', 'nav.loans': 'Loans', 'nav.payments': 'Online Payments',
  'nav.ledger': 'Accounting', 'nav.reports': 'Reports', 'nav.employees': 'Employees', 'nav.settings': 'Settings', 'nav.leads': 'Leads',
  'nav.serviceRequests': 'Service Requests', 'nav.audit': 'Audit Log', 'nav.notifications': 'Notifications', 'nav.profile': 'My Profile',
  'nav.group.operations': 'Operations', 'nav.group.products': 'Products', 'nav.group.finance': 'Finance', 'nav.group.admin': 'Administration', 'nav.group.crm': 'CRM',
  // common
  'c.search': 'Search', 'c.save': 'Save', 'c.cancel': 'Cancel', 'c.submit': 'Submit', 'c.create': 'Create', 'c.new': 'New', 'c.edit': 'Edit', 'c.close': 'Close',
  'c.view': 'View', 'c.back': 'Back', 'c.loading': 'Loading…', 'c.noData': 'Nothing to show', 'c.actions': 'Actions', 'c.status': 'Status', 'c.date': 'Date',
  'c.amount': 'Amount', 'c.total': 'Total', 'c.customer': 'Customer', 'c.account': 'Account', 'c.accountNo': 'Account No', 'c.customerNo': 'Customer No',
  'c.name': 'Name', 'c.mobile': 'Mobile', 'c.email': 'Email', 'c.type': 'Type', 'c.product': 'Product', 'c.scheme': 'Scheme', 'c.rate': 'Rate',
  'c.tenure': 'Tenure (months)', 'c.from': 'From', 'c.to': 'To', 'c.apply': 'Apply', 'c.reset': 'Reset', 'c.print': 'Print', 'c.download': 'Download',
  'c.yes': 'Yes', 'c.no': 'No', 'c.confirm': 'Confirm', 'c.reason': 'Reason', 'c.remarks': 'Remarks', 'c.comments': 'Comments', 'c.details': 'Details',
  'c.all': 'All', 'c.page': 'Page', 'c.of': 'of', 'c.prev': 'Previous', 'c.next': 'Next', 'c.balance': 'Balance', 'c.available': 'Available',
  'c.ledgerBalance': 'Ledger balance', 'c.hold': 'On hold', 'c.narration': 'Narration', 'c.mode': 'Mode', 'c.refresh': 'Refresh', 'c.required': 'Required',
  'c.invalidAmount': 'Enter an amount like 1500 or 1500.50', 'c.success': 'Done', 'c.language': 'Language', 'c.logout': 'Sign out', 'c.receipt': 'Receipt',
  'c.lookup': 'Find', 'c.optional': 'optional', 'c.records': 'records', 'c.created': 'Created', 'c.by': 'By', 'c.channel': 'Channel', 'c.reference': 'Reference',
  'mode.CASH': 'Cash', 'mode.SAVINGS_TRANSFER': 'From savings account', 'mode.RENEW': 'Renew',
  // auth
  'auth.signIn': 'Sign in', 'auth.username': 'Username', 'auth.password': 'Password', 'auth.mfaCode': 'Authenticator code', 'auth.verify': 'Verify',
  'auth.mfaPrompt': 'Enter the 6-digit code from your authenticator app.', 'auth.mfaSetup': 'Set up two-factor authentication',
  'auth.mfaSetupHelp': 'Your role requires two-factor authentication. Add this key to an authenticator app (Google Authenticator, Microsoft Authenticator, Aegis…) and enter the code it shows.',
  'auth.secretKey': 'Setup key', 'auth.openInApp': 'Open in authenticator app', 'auth.enable': 'Enable',
  'auth.changePassword': 'Change password', 'auth.currentPassword': 'Current password', 'auth.newPassword': 'New password', 'auth.confirmPassword': 'Confirm new password',
  'auth.mustChange': 'You must set a new password before continuing.', 'auth.passwordsMismatch': 'Passwords do not match', 'auth.sessions': 'Active sessions',
  'auth.revoke': 'Sign out session', 'auth.current': 'This device', 'auth.mfaEnabled': 'Two-factor authentication is enabled', 'auth.mfaDisabled': 'Two-factor authentication is not enabled',
  // statuses (language-neutral codes from the API)
  's.ACTIVE': 'Active', 's.INACTIVE': 'Inactive', 's.PENDING': 'Pending', 's.VERIFIED': 'Verified', 's.REJECTED': 'Rejected', 's.DRAFT': 'Draft',
  's.SUBMITTED': 'Submitted', 's.MANAGER_PENDING': 'Pending with Manager', 's.MANAGER_APPROVED': 'Manager approved', 's.CEO_PENDING': 'Pending with CEO',
  's.CEO_APPROVED': 'CEO approved', 's.RETURNED_FOR_CORRECTION': 'Returned for correction', 's.ACCOUNT_CREATED': 'Account created', 's.CANCELLED': 'Cancelled',
  's.APPROVED': 'Approved', 's.RETURNED': 'Returned', 's.POSTED': 'Posted', 's.REVERSED': 'Reversed', 's.PENDING_APPROVAL': 'Pending approval', 's.FAILED': 'Failed',
  's.OPEN': 'Open', 's.CLOSED': 'Closed', 's.DORMANT': 'Dormant', 's.FROZEN': 'Frozen', 's.MATURED': 'Matured', 's.PREMATURE_CLOSED': 'Closed early',
  's.PENDING_FUNDING': 'Awaiting funding', 's.RENEWED': 'Renewed', 's.DUE': 'Due', 's.PAID': 'Paid', 's.OVERDUE': 'Overdue', 's.PARTIAL': 'Partly paid',
  's.WAIVED': 'Waived', 's.UNDER_VERIFICATION': 'Under verification', 's.SANCTIONED': 'Sanctioned', 's.DISBURSED': 'Disbursed', 's.FORECLOSED': 'Foreclosed',
  's.KYC_PENDING': 'KYC pending', 's.REGISTERED': 'Registered', 's.BLOCKED': 'Blocked', 's.SUCCESS': 'Successful', 's.INITIATED': 'Initiated', 's.EXPIRED': 'Expired',
  's.REFUNDED': 'Refunded', 's.PAYOUT_PENDING': 'Payout pending', 's.SUSPENDED': 'Suspended', 's.EXITED': 'Exited', 's.LOCKED': 'Locked', 's.DISABLED': 'Disabled',
  's.PENDING_ACTIVATION': 'Awaiting activation', 's.FORMING': 'Forming', 's.COMPLETED': 'Completed', 's.SCHEDULED': 'Scheduled', 's.CONDUCTED': 'Conducted',
  's.NEW': 'New', 's.CONTACTED': 'Contacted', 's.FOLLOW_UP': 'Follow-up', 's.CONVERTED': 'Converted', 's.LOST': 'Lost', 's.IN_PROGRESS': 'In progress',
  's.RESOLVED': 'Resolved', 's.OK': 'OK', 's.MISMATCH': 'Mismatch', 's.DONE': 'Done', 's.NOT_REQUIRED': 'Not required', 's.COLLECTED': 'Collected',
  's.REMITTED': 'Remitted', 's.PRIZED': 'Prized', 's.DEFAULTED': 'Defaulted',
  // products
  'p.SAVINGS': 'Savings', 'p.CURRENT': 'Current Account', 'p.RD': 'Recurring Deposit', 'p.FD': 'Fixed Deposit', 'p.DAILY_DEPOSIT': 'Daily Deposit', 'p.CHIT_FUND': 'Chit Fund', 'p.LOAN': 'Loan',
  // errors
  'e.INVALID_CREDENTIALS': 'Wrong username or password', 'e.ACCOUNT_LOCKED': 'Too many failed attempts. Try again later.', 'e.MFA_CODE_INVALID': 'That code is not valid',
  'e.PERMISSION_DENIED': 'You do not have permission for this action', 'e.INSUFFICIENT_BALANCE': 'Insufficient available balance', 'e.CASH_SESSION_NOT_OPEN': 'Open your cash session first',
  'e.SELF_APPROVAL_NOT_ALLOWED': 'You cannot approve a request you created', 'e.APPROVAL_ROLE_MISMATCH': 'This step must be approved by another role',
  'e.SAME_APPROVER_MULTIPLE_STEPS': 'You already approved an earlier step', 'e.COMMENTS_REQUIRED': 'Please enter a reason', 'e.VALIDATION_ERROR': 'Please check the highlighted fields',
  'e.DOCUMENTS_MISSING': 'Required KYC documents are missing', 'e.KYC_NOT_VERIFIED': 'Customer KYC is not verified yet', 'e.KYC_DUPLICATE': 'This ID is already registered to another customer',
  'e.RATE_LIMITED': 'Too many requests, please wait a moment', 'e.NETWORK': 'Cannot reach the server', 'e.SELF_VERIFICATION_NOT_ALLOWED': 'The employee who registered the customer cannot verify their KYC',
  'e.PASSWORD_POLICY': 'Password does not meet the policy', 'e.IDEMPOTENCY_KEY_REUSED': 'This request was already submitted with different details',
  'e.KYC_REQUIRED': 'Capture at least one KYC ID record first', 'e.KYC_REJECTED': 'Customer KYC was rejected',
  'e.GUARANTORS_REQUIRED': 'Required number of guarantors must be added', 'e.OPEN_CASH_SESSIONS': 'Close and verify all cash sessions before day close',
  'e.APPLICATION_NOT_CANCELLABLE': 'This application can no longer be cancelled', 'e.INVALID_DATE_OF_BIRTH': 'Invalid date of birth',
  'app.approverMakerWarning': 'You are logged in as an approver (Manager/CEO). If you create this application yourself, another person must approve your step.',
  'e.DAY_ALREADY_CLOSED': 'This business date is already closed', 'e.LEDGER_NOT_BALANCED': 'Ledger is not balanced for this date',
};

const mr: Dict = {
  'app.name': 'सहकारकोर', 'app.tagline': 'पतसंस्था व्यवस्थापन प्रणाली', 'app.admin': 'कर्मचारी पोर्टल',
  'nav.dashboard': 'डॅशबोर्ड', 'nav.customers': 'ग्राहक', 'nav.applications': 'खाते अर्ज', 'nav.approvals': 'मंजुरी', 'nav.accounts': 'खाती', 'nav.cashier': 'रोख काउंटर',
  'nav.transactions': 'व्यवहार', 'nav.fd': 'मुदत ठेवी', 'nav.rd': 'आवर्ती ठेवी', 'nav.dd': 'दैनिक ठेवी', 'nav.chit': 'भिशी', 'nav.loanApps': 'कर्ज अर्ज', 'nav.loans': 'कर्जे',
  'nav.payments': 'ऑनलाइन भरणा', 'nav.ledger': 'लेखा', 'nav.reports': 'अहवाल', 'nav.employees': 'कर्मचारी', 'nav.settings': 'सेटिंग्ज', 'nav.leads': 'लीड्स',
  'nav.serviceRequests': 'सेवा विनंत्या', 'nav.audit': 'ऑडिट नोंदी', 'nav.notifications': 'सूचना', 'nav.profile': 'माझे प्रोफाइल',
  'nav.group.operations': 'कामकाज', 'nav.group.products': 'उत्पादने', 'nav.group.finance': 'वित्त', 'nav.group.admin': 'प्रशासन', 'nav.group.crm': 'ग्राहक संबंध',
  'c.search': 'शोधा', 'c.save': 'जतन करा', 'c.cancel': 'रद्द करा', 'c.submit': 'सादर करा', 'c.create': 'तयार करा', 'c.new': 'नवीन', 'c.edit': 'बदला', 'c.close': 'बंद करा',
  'c.view': 'पहा', 'c.back': 'मागे', 'c.loading': 'लोड होत आहे…', 'c.noData': 'दाखवण्यासाठी काहीही नाही', 'c.actions': 'कृती', 'c.status': 'स्थिती', 'c.date': 'दिनांक',
  'c.amount': 'रक्कम', 'c.total': 'एकूण', 'c.customer': 'ग्राहक', 'c.account': 'खाते', 'c.accountNo': 'खाते क्रमांक', 'c.customerNo': 'ग्राहक क्रमांक', 'c.name': 'नाव',
  'c.mobile': 'मोबाईल', 'c.email': 'ई-मेल', 'c.type': 'प्रकार', 'c.product': 'उत्पादन', 'c.scheme': 'योजना', 'c.rate': 'दर', 'c.tenure': 'मुदत (महिने)', 'c.from': 'पासून',
  'c.to': 'पर्यंत', 'c.apply': 'लागू करा', 'c.reset': 'रीसेट', 'c.print': 'छापा', 'c.download': 'डाउनलोड', 'c.yes': 'होय', 'c.no': 'नाही', 'c.confirm': 'खात्री करा',
  'c.reason': 'कारण', 'c.remarks': 'शेरा', 'c.comments': 'टिप्पणी', 'c.details': 'तपशील', 'c.all': 'सर्व', 'c.page': 'पान', 'c.of': 'पैकी', 'c.prev': 'मागील', 'c.next': 'पुढील',
  'c.balance': 'शिल्लक', 'c.available': 'उपलब्ध', 'c.ledgerBalance': 'खतावणी शिल्लक', 'c.hold': 'रोखलेली रक्कम', 'c.narration': 'तपशील', 'c.mode': 'पद्धत', 'c.refresh': 'रीफ्रेश',
  'c.required': 'आवश्यक', 'c.invalidAmount': '1500 किंवा 1500.50 अशी रक्कम लिहा', 'c.success': 'पूर्ण झाले', 'c.language': 'भाषा', 'c.logout': 'बाहेर पडा', 'c.receipt': 'पावती',
  'c.lookup': 'शोधा', 'c.optional': 'ऐच्छिक', 'c.records': 'नोंदी', 'c.created': 'तयार', 'c.by': 'द्वारे', 'c.channel': 'माध्यम', 'c.reference': 'संदर्भ',
  'mode.CASH': 'रोख', 'mode.SAVINGS_TRANSFER': 'बचत खात्यातून', 'mode.RENEW': 'नूतनीकरण',
  'auth.signIn': 'लॉग इन', 'auth.username': 'वापरकर्ता नाव', 'auth.password': 'पासवर्ड', 'auth.mfaCode': 'ऑथेंटिकेटर कोड', 'auth.verify': 'पडताळा',
  'auth.mfaPrompt': 'ऑथेंटिकेटर ॲपमधील ६ अंकी कोड टाका.', 'auth.mfaSetup': 'द्वि-स्तरीय पडताळणी सुरू करा',
  'auth.mfaSetupHelp': 'आपल्या पदासाठी द्वि-स्तरीय पडताळणी आवश्यक आहे. ही की ऑथेंटिकेटर ॲपमध्ये जोडा आणि दाखवलेला कोड टाका.',
  'auth.secretKey': 'सेटअप की', 'auth.openInApp': 'ऑथेंटिकेटर ॲपमध्ये उघडा', 'auth.enable': 'सुरू करा', 'auth.changePassword': 'पासवर्ड बदला',
  'auth.currentPassword': 'सध्याचा पासवर्ड', 'auth.newPassword': 'नवीन पासवर्ड', 'auth.confirmPassword': 'नवीन पासवर्डची पुष्टी', 'auth.mustChange': 'पुढे जाण्यापूर्वी नवीन पासवर्ड सेट करा.',
  'auth.passwordsMismatch': 'पासवर्ड जुळत नाहीत', 'auth.sessions': 'सक्रिय सत्रे', 'auth.revoke': 'सत्र बंद करा', 'auth.current': 'हे उपकरण',
  'auth.mfaEnabled': 'द्वि-स्तरीय पडताळणी सुरू आहे', 'auth.mfaDisabled': 'द्वि-स्तरीय पडताळणी सुरू नाही',
  's.ACTIVE': 'सक्रिय', 's.INACTIVE': 'निष्क्रिय', 's.PENDING': 'प्रलंबित', 's.VERIFIED': 'पडताळलेले', 's.REJECTED': 'नामंजूर', 's.DRAFT': 'मसुदा', 's.SUBMITTED': 'सादर',
  's.MANAGER_PENDING': 'व्यवस्थापकाकडे प्रलंबित', 's.MANAGER_APPROVED': 'व्यवस्थापकाची मंजुरी', 's.CEO_PENDING': 'मुख्य कार्यकारी अधिकाऱ्याकडे प्रलंबित', 's.CEO_APPROVED': 'मु.का.अ. मंजुरी',
  's.RETURNED_FOR_CORRECTION': 'दुरुस्तीसाठी परत', 's.ACCOUNT_CREATED': 'खाते उघडले', 's.CANCELLED': 'रद्द', 's.APPROVED': 'मंजूर', 's.RETURNED': 'परत पाठवले',
  's.POSTED': 'नोंदवले', 's.REVERSED': 'उलटवले', 's.PENDING_APPROVAL': 'मंजुरी प्रलंबित', 's.FAILED': 'अयशस्वी', 's.OPEN': 'खुले', 's.CLOSED': 'बंद', 's.DORMANT': 'निष्क्रिय',
  's.FROZEN': 'गोठवलेले', 's.MATURED': 'परिपक्व', 's.PREMATURE_CLOSED': 'मुदतपूर्व बंद', 's.PENDING_FUNDING': 'भरणा प्रलंबित', 's.RENEWED': 'नूतनीकृत', 's.DUE': 'देय',
  's.PAID': 'भरले', 's.OVERDUE': 'थकित', 's.PARTIAL': 'अंशतः भरले', 's.WAIVED': 'माफ', 's.UNDER_VERIFICATION': 'पडताळणी सुरू', 's.SANCTIONED': 'मंजूर',
  's.DISBURSED': 'वितरित', 's.FORECLOSED': 'मुदतपूर्व बंद', 's.KYC_PENDING': 'केवायसी प्रलंबित', 's.REGISTERED': 'नोंदणीकृत', 's.BLOCKED': 'प्रतिबंधित', 's.SUCCESS': 'यशस्वी',
  's.INITIATED': 'सुरू', 's.EXPIRED': 'कालबाह्य', 's.REFUNDED': 'परतावा दिला', 's.PAYOUT_PENDING': 'देय प्रलंबित', 's.SUSPENDED': 'निलंबित', 's.EXITED': 'सोडले',
  's.LOCKED': 'लॉक', 's.DISABLED': 'बंद', 's.PENDING_ACTIVATION': 'सक्रियीकरण प्रलंबित', 's.FORMING': 'स्थापना सुरू', 's.COMPLETED': 'पूर्ण', 's.SCHEDULED': 'नियोजित',
  's.CONDUCTED': 'पार पडले', 's.NEW': 'नवीन', 's.CONTACTED': 'संपर्क झाला', 's.FOLLOW_UP': 'पाठपुरावा', 's.CONVERTED': 'ग्राहक झाले', 's.LOST': 'गमावले',
  's.IN_PROGRESS': 'काम सुरू', 's.RESOLVED': 'निराकरण', 's.OK': 'ठीक', 's.MISMATCH': 'तफावत', 's.DONE': 'पूर्ण', 's.NOT_REQUIRED': 'आवश्यक नाही', 's.COLLECTED': 'जमा',
  's.REMITTED': 'भरणा केला', 's.PRIZED': 'बक्षीस मिळाले', 's.DEFAULTED': 'थकबाकीदार',
  'p.SAVINGS': 'बचत', 'p.CURRENT': 'चालू खाते', 'p.RD': 'आवर्ती ठेव', 'p.FD': 'मुदत ठेव', 'p.DAILY_DEPOSIT': 'दैनिक ठेव', 'p.CHIT_FUND': 'भिशी', 'p.LOAN': 'कर्ज',
  'e.INVALID_CREDENTIALS': 'वापरकर्ता नाव किंवा पासवर्ड चुकीचा आहे', 'e.ACCOUNT_LOCKED': 'खूप चुकीचे प्रयत्न. थोड्या वेळाने पुन्हा प्रयत्न करा.', 'e.MFA_CODE_INVALID': 'कोड वैध नाही',
  'e.PERMISSION_DENIED': 'या कृतीसाठी आपल्याला परवानगी नाही', 'e.INSUFFICIENT_BALANCE': 'पुरेशी उपलब्ध शिल्लक नाही', 'e.CASH_SESSION_NOT_OPEN': 'आधी रोख सत्र सुरू करा',
  'e.SELF_APPROVAL_NOT_ALLOWED': 'आपण तयार केलेली विनंती आपण मंजूर करू शकत नाही', 'e.APPROVAL_ROLE_MISMATCH': 'हा टप्पा दुसऱ्या पदाने मंजूर करायचा आहे',
  'e.SAME_APPROVER_MULTIPLE_STEPS': 'आपण आधीचा टप्पा मंजूर केला आहे', 'e.COMMENTS_REQUIRED': 'कृपया कारण लिहा', 'e.VALIDATION_ERROR': 'कृपया चिन्हांकित माहिती तपासा',
  'e.DOCUMENTS_MISSING': 'आवश्यक केवायसी कागदपत्रे नाहीत', 'e.KYC_NOT_VERIFIED': 'ग्राहकाचे केवायसी अद्याप पडताळलेले नाही', 'e.KYC_DUPLICATE': 'हा ओळख क्रमांक दुसऱ्या ग्राहकाकडे नोंदलेला आहे',
  'e.RATE_LIMITED': 'खूप विनंत्या, थोडे थांबा', 'e.NETWORK': 'सर्व्हरशी संपर्क होत नाही', 'e.SELF_VERIFICATION_NOT_ALLOWED': 'ग्राहकाची नोंदणी करणारा कर्मचारी त्याचे केवायसी पडताळू शकत नाही',
  'e.PASSWORD_POLICY': 'पासवर्ड धोरणात बसत नाही', 'e.IDEMPOTENCY_KEY_REUSED': 'ही विनंती वेगळ्या तपशीलासह आधीच सादर झाली आहे',
  'e.KYC_REQUIRED': 'आधी किमान एक केवायसी ओळख नोंदवा', 'e.KYC_REJECTED': 'ग्राहकाचे केवायसी नाकारले आहे',
  'e.GUARANTORS_REQUIRED': 'आवश्यक तितके जामीनदार जोडणे गरजेचे आहे', 'e.OPEN_CASH_SESSIONS': 'दिवस बंद करण्यापूर्वी सर्व रोख सत्रे बंद व पडताळलेली असावीत',
  'e.APPLICATION_NOT_CANCELLABLE': 'हा अर्ज आता रद्द करता येत नाही', 'e.INVALID_DATE_OF_BIRTH': 'जन्मतारीख अवैध आहे',
  'app.approverMakerWarning': 'तुम्ही व्यवस्थापक/मुख्य कार्यकारी अधिकारी म्हणून लॉग इन आहात. तुम्ही हा अर्ज तयार केल्यास तुमचा मंजुरीचा टप्पा तुम्ही स्वतः मंजूर करू शकत नाही.',
  'e.DAY_ALREADY_CLOSED': 'हा व्यवसाय दिवस आधीच बंद झाला आहे', 'e.LEDGER_NOT_BALANCED': 'या तारखेची खतावणी संतुलित नाही',
};

// page-level strings live in i18n-pages.ts; core entries win on conflict
for (const [k, v] of Object.entries(enPages)) en[k] ??= v;
for (const [k, v] of Object.entries(mrPages)) mr[k] ??= v;
for (const [k, v] of Object.entries(enSales)) en[k] ??= v;
for (const [k, v] of Object.entries(mrSales)) mr[k] ??= v;

const dicts: Record<Lang, Dict> = { en, mr };

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** label for a status / enum code coming from the API */
  ts: (code: string | null | undefined) => string;
  /** localized product label */
  tp: (code: string | null | undefined) => string;
  /** user-facing message for an API error */
  te: (err: unknown) => string;
  /** pick name_en / name_mr from an API record */
  tn: (rec: { name_en?: string | null; name_mr?: string | null; name?: string | null } | null | undefined) => string;
}

const Ctx = createContext<I18n | null>(null);
const STORAGE_KEY = 'sc_admin_lang';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem(STORAGE_KEY) === 'mr' ? 'mr' : 'en'));
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(STORAGE_KEY, l);
    document.documentElement.lang = l;
    setLangState(l);
  }, []);
  const value = useMemo<I18n>(() => {
    const t = (key: string, params?: Record<string, string | number>) => {
      let s = dicts[lang][key] ?? en[key] ?? humanize(key.split('.').pop());
      if (params) for (const [k, v] of Object.entries(params)) s = s.replace(`{${k}}`, String(v));
      return s;
    };
    return {
      lang,
      setLang,
      t,
      ts: (code) => (code ? dicts[lang][`s.${code}`] ?? en[`s.${code}`] ?? humanize(code) : '—'),
      tp: (code) => (code ? dicts[lang][`p.${code}`] ?? en[`p.${code}`] ?? humanize(code) : '—'),
      te: (err: any) => {
        const code = err?.code as string | undefined;
        if (code && (dicts[lang][`e.${code}`] || en[`e.${code}`])) return dicts[lang][`e.${code}`] ?? en[`e.${code}`];
        if (err instanceof TypeError) return t('e.NETWORK');
        return err?.message && err.message !== code ? err.message : humanize(code ?? 'ERROR');
      },
      tn: (rec) => (rec ? (lang === 'mr' ? rec.name_mr || rec.name_en || rec.name : rec.name_en || rec.name || rec.name_mr) ?? '—' : '—'),
    };
  }, [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside provider');
  return v;
}
