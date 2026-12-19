/**
 * Backend-side translations used for outbound messages (SMS / email) and PDF
 * statements. The database only ever stores stable codes; text is produced here.
 */
export type Lang = 'en' | 'mr';

const messages: Record<string, Record<Lang, string>> = {
  ACCOUNT_ACTIVATION_CODE: {
    en: 'Welcome to {institution}. Customer ID {customerNo}. Your portal activation code is {code} (valid 72 hours). Do not share it.',
    mr: '{institution} मध्ये स्वागत. ग्राहक क्र. {customerNo}. आपला पोर्टल सक्रियता कोड {code} आहे (७२ तास वैध). तो कोणालाही सांगू नका.',
  },
  ACCOUNT_ACTIVATED: {
    en: 'Your {product} account {accountNo} is now active.',
    mr: 'आपले {product} खाते {accountNo} आता सक्रिय आहे.',
  },
  APPLICATION_SUBMITTED: { en: 'Application {applicationNo} has been submitted for approval.', mr: 'अर्ज {applicationNo} मंजुरीसाठी सादर केला आहे.' },
  APPLICATION_REJECTED: { en: 'Application {applicationNo} was rejected. Reason: {reason}', mr: 'अर्ज {applicationNo} नामंजूर झाला. कारण: {reason}' },
  APPLICATION_RETURNED: { en: 'Application {applicationNo} was returned for correction: {reason}', mr: 'अर्ज {applicationNo} दुरुस्तीसाठी परत पाठवला: {reason}' },
  TXN_CREDIT: { en: 'A/c {accountNo} credited with Rs {amount} ({txnType}). Txn {txnNo}.', mr: 'खाते {accountNo} मध्ये रु. {amount} जमा ({txnType}). व्यवहार {txnNo}.' },
  TXN_DEBIT: { en: 'A/c {accountNo} debited with Rs {amount} ({txnType}). Txn {txnNo}.', mr: 'खाते {accountNo} मधून रु. {amount} नावे ({txnType}). व्यवहार {txnNo}.' },
  REFERRAL_COMMISSION_CREDITED: { en: 'Referral commission of Rs {amount} for {period} credited to a/c {accountNo}.', mr: '{period} साठी रु. {amount} संदर्भ कमिशन खाते {accountNo} मध्ये जमा.' },
  LOAN_SANCTIONED: { en: 'Your loan application {applicationNo} has been sanctioned for Rs {amount}.', mr: 'आपला कर्ज अर्ज {applicationNo} रु. {amount} साठी मंजूर झाला आहे.' },
  LOAN_DISBURSED: { en: 'Loan {accountNo} of Rs {amount} disbursed. EMI Rs {emi}.', mr: 'कर्ज {accountNo} रु. {amount} वितरित. हप्ता रु. {emi}.' },
  PAYMENT_SUCCESS: { en: 'Online payment {requestNo} of Rs {amount} received.', mr: 'ऑनलाइन भरणा {requestNo} रु. {amount} प्राप्त झाला.' },
  PAYMENT_FAILED: { en: 'Online payment {requestNo} failed.', mr: 'ऑनलाइन भरणा {requestNo} अयशस्वी झाला.' },
  WITHDRAWAL_APPROVED: { en: 'Withdrawal request {requestNo} of Rs {amount} approved.', mr: 'पैसे काढण्याची विनंती {requestNo} रु. {amount} मंजूर.' },
  WITHDRAWAL_REJECTED: { en: 'Withdrawal request {requestNo} was rejected.', mr: 'पैसे काढण्याची विनंती {requestNo} नामंजूर झाली.' },
  PASSWORD_RESET_CODE: { en: 'Your SahakarCore password reset code is {code} (valid 15 minutes).', mr: 'आपला पासवर्ड रीसेट कोड {code} आहे (१५ मिनिटे वैध).' },
  LOGIN_OTP_CODE: { en: 'Your {institution} login OTP is {code} (valid 5 minutes). Do not share it.', mr: '{institution} लॉग इनसाठी आपला OTP {code} आहे (५ मिनिटे वैध). तो कोणालाही सांगू नका.' },
  SIGNUP_OTP_CODE: { en: 'Your {institution} sign up OTP is {code} (valid 5 minutes). Do not share it.', mr: '{institution} नोंदणीसाठी आपला OTP {code} आहे (५ मिनिटे वैध). तो कोणालाही सांगू नका.' },
  DEPOSIT_MATURED: { en: 'Deposit {accountNo} has matured. Amount Rs {amount} paid.', mr: 'ठेव {accountNo} परिपक्व झाली. रु. {amount} दिले.' },
  SERVICE_REQUEST_UPDATED: { en: 'Service request {requestNo} is now {status}.', mr: 'सेवा विनंती {requestNo} ची स्थिती: {status}.' },
};

export const pdfLabels: Record<string, Record<Lang, string>> = {
  ACCOUNT_STATEMENT: { en: 'Account Statement', mr: 'खाते उतारा' },
  CUSTOMER: { en: 'Customer', mr: 'ग्राहक' },
  CUSTOMER_NO: { en: 'Customer No', mr: 'ग्राहक क्रमांक' },
  ACCOUNT_NO: { en: 'Account No', mr: 'खाते क्रमांक' },
  PRODUCT: { en: 'Product', mr: 'उत्पादन' },
  PERIOD: { en: 'Period', mr: 'कालावधी' },
  OPENING_BALANCE: { en: 'Opening Balance', mr: 'सुरुवातीची शिल्लक' },
  CLOSING_BALANCE: { en: 'Closing Balance', mr: 'अखेरची शिल्लक' },
  DATE: { en: 'Date', mr: 'दिनांक' },
  PARTICULARS: { en: 'Particulars', mr: 'तपशील' },
  REFERENCE: { en: 'Reference', mr: 'संदर्भ' },
  DEBIT: { en: 'Debit', mr: 'नावे' },
  CREDIT: { en: 'Credit', mr: 'जमा' },
  BALANCE: { en: 'Balance', mr: 'शिल्लक' },
  GENERATED_ON: { en: 'Generated on', mr: 'तयार केल्याची वेळ' },
  COMPUTER_GENERATED: { en: 'This is a computer generated statement and does not require a signature.', mr: 'हा संगणकीकृत उतारा आहे, यावर स्वाक्षरीची आवश्यकता नाही.' },
  RECEIPT: { en: 'Transaction Receipt', mr: 'व्यवहार पावती' },
  AMOUNT: { en: 'Amount', mr: 'रक्कम' },
  TXN_NO: { en: 'Transaction No', mr: 'व्यवहार क्रमांक' },
  TYPE: { en: 'Type', mr: 'प्रकार' },
  NO_TRANSACTIONS: { en: 'No transactions in this period', mr: 'या कालावधीत कोणतेही व्यवहार नाहीत' },
};

export const txnTypeLabels: Record<string, Record<Lang, string>> = {
  CASH_DEPOSIT: { en: 'Cash deposit', mr: 'रोख भरणा' },
  CASH_WITHDRAWAL: { en: 'Cash withdrawal', mr: 'रोख काढणे' },
  ONLINE_DEPOSIT: { en: 'Online deposit', mr: 'ऑनलाइन भरणा' },
  ONLINE_WITHDRAWAL: { en: 'Online withdrawal', mr: 'ऑनलाइन काढणे' },
  TRANSFER: { en: 'Transfer', mr: 'हस्तांतरण' },
  FD_FUNDING: { en: 'FD funding', mr: 'मुदत ठेव भरणा' },
  FD_CLOSURE: { en: 'FD closure', mr: 'मुदत ठेव बंद' },
  RD_INSTALLMENT: { en: 'RD installment', mr: 'आवर्ती ठेव हप्ता' },
  RD_CLOSURE: { en: 'RD closure', mr: 'आवर्ती ठेव बंद' },
  DD_COLLECTION: { en: 'Daily deposit collection', mr: 'दैनिक ठेव संकलन' },
  DD_CLOSURE: { en: 'Daily deposit closure', mr: 'दैनिक ठेव बंद' },
  CHIT_INSTALLMENT: { en: 'Chit installment', mr: 'भिशी हप्ता' },
  CHIT_PRIZE_PAYOUT: { en: 'Chit prize payout', mr: 'भिशी बक्षीस रक्कम' },
  LOAN_DISBURSEMENT: { en: 'Loan disbursement', mr: 'कर्ज वितरण' },
  LOAN_REPAYMENT: { en: 'Loan repayment', mr: 'कर्ज परतफेड' },
  LOAN_FORECLOSURE: { en: 'Loan foreclosure', mr: 'कर्ज मुदतपूर्व बंद' },
  INTEREST_CREDIT: { en: 'Interest credit', mr: 'व्याज जमा' },
  CASH_DIFFERENCE: { en: 'Cash difference', mr: 'रोख फरक' },
  REVERSAL: { en: 'Reversal', mr: 'उलट नोंद' },
};

export function translate(code: string, lang: Lang, params: Record<string, unknown> = {}): string {
  const template = messages[code]?.[lang] ?? messages[code]?.en ?? code;
  return template.replace(/\{(\w+)\}/g, (_, k) => (params[k] != null ? String(params[k]) : ''));
}

export const label = (key: string, lang: Lang) => pdfLabels[key]?.[lang] ?? key;
export const txnLabel = (code: string, lang: Lang) => txnTypeLabels[code]?.[lang] ?? code;
