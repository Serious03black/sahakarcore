/**
 * SYNTHETIC DEMO DATA — every name, number and document here is fictitious.
 * Created through the same services the API uses, so approvals, ledger postings,
 * receipts and balances are produced exactly as in real operation.
 *
 * Never run against a production database.
 */
import { prisma } from '../src/database/prisma';
import { isProd } from '../src/config/env';
import type { AuthContext } from '../src/middleware/auth';
import { resolvePermissions } from '../src/middleware/auth';
import { hashPassword, generateTempPassword } from '../src/modules/auth/auth.service';
import { D } from '../src/shared/money';
import { nextValue } from '../src/shared/sequences';
import { uuid } from '../src/shared/crypto';
import { addKyc, storeEncryptedFile } from '../src/modules/kyc/kyc.service';
import { act } from '../src/modules/approvals/approval.engine';
import { createApplication, submitApplication } from '../src/modules/accounts/applications.service';
import '../src/modules/accounts/opening.service'; // registers ACCOUNT_APPLICATION handler
import { cashDeposit, openSession } from '../src/modules/cashier/cashier.service';
import { payInstallments } from '../src/modules/rd/rd.service';
import { collect } from '../src/modules/daily-deposit/dd.service';
import { createLoanApplication, disburse, submitLoanApplication } from '../src/modules/loans/loans.service';
import { createGroup } from '../src/modules/chit-fund/chit.service';
import { createStaff } from './seed';

// Smallest valid PNG (1x1 transparent pixel) used as a stand-in document.
const DEMO_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function ctxFor(userId: number): Promise<AuthContext> {
  const u = await prisma.users.findUniqueOrThrow({ where: { id: userId }, include: { employee: true } });
  const { roles, permissions } = await resolvePermissions(u.id, u.employee?.id);
  return { userId: u.id, userType: 'EMPLOYEE', sessionId: 0, sessionUuid: 'seed', roles, permissions, mfaVerified: true, mfaRequired: false, mustChangePassword: false, employeeId: u.employee?.id, branchId: u.employee?.branch_id, username: u.username };
}

const key = (label: string) => `seed-${label}-${uuid()}`;

export async function seedSampleData() {
  if (isProd) throw new Error('Refusing to create sample data in production');
  if (await prisma.customers.findFirst({ where: { full_name: { startsWith: 'Demo ' } } })) {
    console.log('• Sample data already present — skipped.');
    return;
  }
  console.log('Creating SYNTHETIC sample data…');

  const ceoRole = await prisma.user_roles.findFirstOrThrow({ where: { role: { code: 'SUPER_ADMIN' } } });
  const ceo = await ctxFor(ceoRole.user_id);
  const demoPassword = process.env.SEED_DEMO_PASSWORD || generateTempPassword();

  const staffDefs = [
    { username: 'manager1', fullName: 'Demo Manager', role: 'MANAGER', designation: 'Branch Manager' },
    { username: 'csa1', fullName: 'Demo Service Associate', role: 'CUSTOMER_SERVICE_ASSOCIATE', designation: 'CSA' },
    { username: 'cashier1', fullName: 'Demo Cashier', role: 'CASHIER', designation: 'Cashier' },
    { username: 'fdrd1', fullName: 'Demo Deposit Operator', role: 'FD_RD_OPERATOR', designation: 'FD/RD Operator' },
    { username: 'sales1', fullName: 'Demo Sales Executive', role: 'SALES_EXECUTIVE', designation: 'Sales Executive' },
  ];
  const staff: Record<string, Awaited<ReturnType<typeof createStaff>>> = {};
  for (const s of staffDefs) {
    staff[s.username] = await createStaff({ ...s, password: demoPassword, mustChange: false, createdBy: ceo.userId, email: `${s.username}@example.invalid` });
  }
  const manager = await ctxFor(staff.manager1.user.id);
  const csaUserId = staff.csa1.user.id;
  const cashierUserId = staff.cashier1.user.id;
  const fdrd = staff.fdrd1;

  // ---- customers (registered by CSA, KYC verified by Manager)
  const branch = await prisma.branches.findUniqueOrThrow({ where: { code: '001' } });
  const people = [
    { name: 'Demo Customer Asha', gender: 'FEMALE' as const, dob: '1985-06-15', pan: 'DEMOA0001A' },
    { name: 'Demo Customer Bhaskar', gender: 'MALE' as const, dob: '1958-01-20', pan: 'DEMOB0002B' },
    { name: 'Demo Customer Chitra', gender: 'FEMALE' as const, dob: '1992-11-03', pan: 'DEMOC0003C' },
    { name: 'Demo Customer Dinesh', gender: 'MALE' as const, dob: '1979-08-27', pan: 'DEMOD0004D' },
  ];
  const customers: Awaited<ReturnType<typeof prisma.customers.update>>[] = [];
  for (const [i, p] of people.entries()) {
    const c = await prisma.$transaction(async (tx) => {
      const c = await tx.customers.create({
        data: {
          customer_no: `C${String(await nextValue(tx, 'CUSTOMER')).padStart(7, '0')}`,
          branch_id: branch.id, full_name: p.name, date_of_birth: new Date(`${p.dob}T00:00:00Z`), gender: p.gender,
          mobile: `90000000${String(i + 1).padStart(2, '0')}`, email: `customer${i + 1}@example.invalid`, occupation: 'Synthetic',
          annual_income: '360000.00', created_by: csaUserId, status: 'KYC_PENDING',
          addresses: { create: { address_type: 'PERMANENT', line1: `${i + 1} Demo Lane`, city: 'Pune', district: 'Pune', state: 'Maharashtra', pincode: '411001', is_primary: true } },
          nominees: { create: { full_name: `Demo Nominee ${i + 1}`, relationship: 'SPOUSE', share_percent: '100.00' } },
        },
      });
      const kyc = await addKyc(tx, c.id, { idType: 'PAN', idNumber: p.pan });
      return { c, kyc };
    });
    for (const docType of ['PHOTO', 'ID_PROOF']) {
      const f = await storeEncryptedFile(DEMO_PNG);
      await prisma.customer_documents.create({
        data: { customer_id: c.c.id, kyc_id: docType === 'ID_PROOF' ? c.kyc.id : null, doc_type: docType, original_name: `demo-${docType.toLowerCase()}.png`, storage_key: f.storageKey, mime_type: f.mime, size_bytes: f.size, sha256: f.sha, encryption_iv: f.iv, auth_tag: f.tag, uploaded_by: csaUserId },
      });
    }
    await prisma.customer_kyc.update({ where: { id: c.kyc.id }, data: { status: 'VERIFIED', verified_by: manager.userId, verified_at: new Date() } });
    customers.push(await prisma.customers.update({ where: { id: c.c.id }, data: { kyc_status: 'VERIFIED', status: 'ACTIVE' } }));
  }

  const approveFully = async (requestId: number) => {
    await act(requestId, manager, 'APPROVE', 'Verified documents (demo)');
    await act(requestId, ceo, 'APPROVE', 'Approved (demo)');
  };
  const openAccount = async (input: Parameters<typeof createApplication>[0]) => {
    const app = await createApplication(input, csaUserId, 'BRANCH');
    const sub = await submitApplication(app.id, csaUserId);
    await approveFully(sub.approval_request_id!);
    const done = await prisma.account_applications.findUniqueOrThrow({ where: { id: app.id } });
    if (!done.account_id) {
      const req = await prisma.approval_requests.findUniqueOrThrow({ where: { id: sub.approval_request_id! } });
      throw new Error(`Account not created for application ${app.id}: ${req.fulfilment_error}`);
    }
    return done.account_id;
  };

  // ---- savings accounts for everyone
  const savings: number[] = [];
  for (const c of customers) savings.push(await openAccount({ customerId: c.id, accountTypeCode: 'SAVINGS', fundingSource: 'NONE', params: {} }));

  // Activate customer portal logins with the demo password (normally done by the customer via activation code).
  for (const c of await prisma.customers.findMany({ where: { id: { in: customers.map((x) => x.id) } } })) {
    if (c.user_id) await prisma.users.update({ where: { id: c.user_id }, data: { status: 'ACTIVE', password_hash: await hashPassword(demoPassword), password_changed_at: new Date() } });
  }

  // ---- cash: open counter, deposit into each savings account
  const reg = await prisma.cash_registers.findUniqueOrThrow({ where: { code: 'CTR1' } });
  await openSession(cashierUserId, reg.id, D('100000.00'));
  const amounts = ['75000.00', '250000.00', '40000.00', '30000.00'];
  for (const [i, accId] of savings.entries()) {
    await cashDeposit(cashierUserId, { accountId: accId, amount: D(amounts[i]), idempotencyKey: key('dep'), narration: 'Opening deposit (demo)', depositorName: customers[i].full_name });
  }

  // ---- FD funded from savings (customer 1), RD (customer 2), Daily Deposit with agent (customer 3)
  const fdScheme = await prisma.fd_schemes.findFirstOrThrow({ where: { code: 'FD-STD' } });
  await openAccount({ customerId: customers[0].id, accountTypeCode: 'FD', schemeId: fdScheme.id, amount: '50000.00', tenureMonths: 24, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savings[0], params: { payoutAccountId: savings[0] } });
  // Senior citizen FD (customer 2 is over 60 → bonus rate applies automatically)
  await openAccount({ customerId: customers[1].id, accountTypeCode: 'FD', schemeId: fdScheme.id, amount: '150000.00', tenureMonths: 36, fundingSource: 'SAVINGS_TRANSFER', fundingAccountId: savings[1], params: { payoutAccountId: savings[1] } });

  const rdScheme = await prisma.rd_schemes.findFirstOrThrow({ where: { code: 'RD-STD' } });
  const rdAcc = await openAccount({ customerId: customers[1].id, accountTypeCode: 'RD', schemeId: rdScheme.id, amount: '2000.00', tenureMonths: 12, fundingSource: 'NONE', params: {} });
  await payInstallments(rdAcc, fdrd.user.id, { count: 1, mode: 'SAVINGS_TRANSFER', savingsAccountId: savings[1], idempotencyKey: key('rd') });

  const ddScheme = await prisma.daily_deposit_schemes.findFirstOrThrow({ where: { code: 'DD-STD' } });
  const ddAcc = await openAccount({ customerId: customers[2].id, accountTypeCode: 'DAILY_DEPOSIT', schemeId: ddScheme.id, amount: '100.00', fundingSource: 'NONE', params: { agentEmployeeId: fdrd.employee.id } });
  await collect(ddAcc, fdrd.user.id, fdrd.employee.id, { amount: D('100.00'), idempotencyKey: key('dd') });

  // ---- loan for customer 4: two guarantors (other demo customers), Manager verification → CEO sanction → disbursement to savings
  const pl = await prisma.loan_schemes.findFirstOrThrow({ where: { code: 'PL-STD' } });
  const loanApp = await createLoanApplication(
    {
      customerId: customers[3].id, schemeId: pl.id, amount: '100000.00', tenureMonths: 24, purpose: 'Home repairs (demo)', monthlyIncome: '30000.00', disbursementAccountId: savings[3],
      guarantors: [
        { fullName: customers[0].full_name, mobile: customers[0].mobile, relationship: 'FRIEND', customerId: customers[0].id },
        { fullName: customers[2].full_name, mobile: customers[2].mobile, relationship: 'COLLEAGUE', customerId: customers[2].id },
      ],
    },
    csaUserId,
    'BRANCH',
  );
  await prisma.loan_guarantors.updateMany({ where: { loan_application_id: loanApp.id }, data: { status: 'VERIFIED' } });
  await submitLoanApplication(loanApp.id, csaUserId);
  const la = await prisma.loan_applications.findUniqueOrThrow({ where: { id: loanApp.id } });
  await approveFully(la.approval_request_id!);
  await disburse(loanApp.id, manager.userId, { mode: 'SAVINGS_TRANSFER', disbursementAccountId: savings[3], idempotencyKey: key('loan') });

  // ---- a chit group open for enrolment, two leads, one service request
  const chitScheme = await prisma.chit_schemes.findFirstOrThrow({ where: { code: 'CHIT-1L-20' } });
  const nextMonth = new Date();
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 1);
  await createGroup({ schemeId: chitScheme.id, groupCode: 'DEMO-G1', startDate: nextMonth.toISOString().slice(0, 10), auctionDay: 10 });

  for (const [i, n] of ['Demo Lead Ganesh', 'Demo Lead Hema'].entries()) {
    await prisma.$transaction(async (tx) =>
      tx.leads.create({ data: { lead_no: `L${String(await nextValue(tx, 'LEAD')).padStart(6, '0')}`, full_name: n, mobile: `90000001${String(i).padStart(2, '0')}`, source: 'WALK_IN', product_interest: i ? 'FD' : 'LOAN', assigned_to: staff.sales1.employee.id, created_by: staff.sales1.user.id } }),
    );
  }
  await prisma.$transaction(async (tx) =>
    tx.service_requests.create({ data: { request_no: `SR${String(await nextValue(tx, 'SERVICE_REQUEST')).padStart(7, '0')}`, customer_id: customers[0].id, category: 'CHEQUE_BOOK', subject: 'Cheque book request (demo)', description: 'Synthetic request created by the seed script.' } }),
  );

  const portalUsers = await prisma.users.findMany({ where: { customer: { id: { in: customers.map((c) => c.id) } } }, select: { username: true } });
  console.log('\n================ SYNTHETIC DEMO LOGINS ================');
  console.log(`  staff   : ${staffDefs.map((s) => s.username).join(', ')}`);
  console.log(`  customers (portal username = customer no): ${portalUsers.map((u) => u.username).join(', ')}`);
  console.log(`  password: ${process.env.SEED_DEMO_PASSWORD ? '(value of SEED_DEMO_PASSWORD)' : demoPassword}`);
  console.log('  manager1 must enrol MFA at first login (TOTP app).');
  console.log('========================================================\n');
}
