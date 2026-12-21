/**
 * Seeds:
 *   1. reference configuration (roles, permissions, chart of accounts, products, schemes, workflows, limits, settings)
 *   2. the internal `system` user (cannot log in; used as actor for scheduled jobs and verified webhooks)
 *   3. a bootstrap CEO account, only if no SUPER_ADMIN exists yet
 *   4. optional SYNTHETIC sample data (SEED_SAMPLE_DATA=true) created through the real services
 *
 * Passwords are never hardcoded: taken from env or generated and printed ONCE to this console.
 */
import { prisma } from '../src/database/prisma';
import { hashPassword, generateTempPassword } from '../src/modules/auth/auth.service';
import { randomToken, encryptString } from '../src/shared/crypto';
import { nextValue } from '../src/shared/sequences';
import { seedReference } from './seed-reference';

export async function ensureSystemUser() {
  const existing = await prisma.users.findUnique({ where: { username: 'system' } });
  if (existing) return existing;
  // Random unguessable hash input and DISABLED status: login is impossible.
  return prisma.users.create({ data: { username: 'system', password_hash: await hashPassword(randomToken(48)), user_type: 'EMPLOYEE', status: 'DISABLED' } });
}

export async function createStaff(opts: { username: string; fullName: string; role: string; designation: string; password: string; mustChange: boolean; email?: string; mobile?: string; reportsTo?: number; createdBy?: number }) {
  const branch = await prisma.branches.findUniqueOrThrow({ where: { code: '001' } });
  const role = await prisma.roles.findUniqueOrThrow({ where: { code: opts.role } });
  return prisma.$transaction(async (tx) => {
    const user = await tx.users.create({
      data: { username: opts.username, email: opts.email, mobile: opts.mobile, password_hash: await hashPassword(opts.password), user_type: 'EMPLOYEE', must_change_password: opts.mustChange, password_changed_at: new Date() },
    });
    await tx.user_roles.create({ data: { user_id: user.id, role_id: role.id, assigned_by: opts.createdBy } });
    const employee = await tx.employees.create({
      data: { user_id: user.id, employee_code: `EMP${String(await nextValue(tx, 'EMPLOYEE')).padStart(4, '0')}`, full_name: opts.fullName, designation: opts.designation, branch_id: branch.id, reports_to_id: opts.reportsTo, joined_on: new Date(), staff_password_enc: encryptString(opts.password), created_by: opts.createdBy },
    });
    return { user, employee };
  });
}

async function bootstrapCeo() {
  const any = await prisma.user_roles.findFirst({ where: { role: { code: 'SUPER_ADMIN' } } });
  if (any) {
    console.log('• CEO account already exists — not created again.');
    return;
  }
  const username = process.env.SEED_CEO_USERNAME || 'ceo';
  const supplied = process.env.SEED_CEO_PASSWORD;
  const password = supplied || generateTempPassword();
  await createStaff({ username, fullName: 'Chief Executive Officer', role: 'SUPER_ADMIN', designation: 'CEO', password, mustChange: true });
  console.log('\n================ BOOTSTRAP CEO ACCOUNT ================');
  console.log(`  username : ${username}`);
  console.log(`  password : ${supplied ? '(value of SEED_CEO_PASSWORD)' : password}`);
  console.log('  You must change this password and enrol MFA at first login.');
  console.log('  This password is shown only once and is not stored anywhere in plain text.');
  console.log('========================================================\n');
}

async function main() {
  console.log('Seeding reference data…');
  await seedReference(prisma);
  await ensureSystemUser();
  await bootstrapCeo();
  if (process.env.SEED_SAMPLE_DATA === 'true' || process.argv.includes('--sample')) {
    const { seedSampleData } = await import('./sample-data');
    await seedSampleData();
  }
  console.log('Seed complete.');
}

if (require.main === module) {
  main()
    .catch((e) => {
      console.error('Seed failed:', e?.code ?? '', e?.message ?? e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
