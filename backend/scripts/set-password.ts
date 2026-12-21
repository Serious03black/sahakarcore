/**
 * Sets a ONE-TIME temporary password for an existing staff or customer login and prints it once.
 * The user must change it at the next login; all their sessions are revoked; the action is audited.
 *
 * Use it after loading database/sample-data.sql (whose password hashes are of random values nobody
 * knows), or for break-glass recovery when no CEO can log in. Run on the server, by an administrator.
 *
 * Usage:  npm run user:set-password -- <username>
 */
import { prisma } from '../src/database/prisma';
import { generateTempPassword, hashPassword, revokeAllSessions } from '../src/modules/auth/auth.service';
import { encryptString } from '../src/shared/crypto';
import { audit } from '../src/modules/audit/audit.service';

async function main() {
  const username = process.argv[2];
  if (!username) throw new Error('Usage: npm run user:set-password -- <username>');
  const user = await prisma.users.findUnique({ where: { username } });
  if (!user) throw new Error(`No user named "${username}"`);
  if (username === 'system') throw new Error('The internal system user cannot log in and gets no password.');
  if (user.deleted_at) throw new Error(`User "${username}" is deleted`);

  const temp = generateTempPassword();
  await prisma.$transaction(async (tx) => {
    await tx.users.update({
      where: { id: user.id },
      data: {
        password_hash: await hashPassword(temp),
        must_change_password: true,
        password_changed_at: new Date(),
        failed_login_count: 0,
        locked_until: null,
        // A portal login that was never activated becomes usable; suspended/disabled accounts stay as they are.
        ...(user.status === 'PENDING_ACTIVATION' ? { status: 'ACTIVE' as const } : {}),
      },
    });
    if (user.user_type === 'EMPLOYEE') {
      await tx.employees.updateMany({ where: { user_id: user.id }, data: { staff_password_enc: encryptString(temp) } });
    }
  });
  await revokeAllSessions(user.id, 'PASSWORD_SET_BY_ADMIN_CLI');
  await audit({ action: 'USER_PASSWORD_SET_CLI', entityType: 'user', entityId: user.id, details: { username } });

  console.log('\n================ TEMPORARY PASSWORD ================');
  console.log(`  username : ${username}`);
  console.log(`  password : ${temp}`);
  console.log('  Shown once, stored only as an argon2 hash. It must be changed at first login.');
  if (user.status !== 'ACTIVE' && user.status !== 'PENDING_ACTIVATION') console.log(`  NOTE: the account status is ${user.status}; it still cannot log in until reactivated.`);
  console.log('====================================================\n');
}

main()
  .catch((e) => {
    console.error('set-password failed:', e?.message ?? e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
