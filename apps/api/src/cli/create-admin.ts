/**
 * Create or reset a back-office account.
 *
 *   node dist/cli/create-admin.js you@example.com [owner|admin|viewer]
 *
 * Prints a strong random password once. Sign in and change it under "My account".
 * Running it again for an existing email resets that account's password and unlocks it.
 */
import { adminSessions, adminUsers, createDb, eq } from '@betpro/db';
import { generatePassword, hashPassword } from '../common/password';

const ROLES = ['owner', 'admin', 'viewer'] as const;

async function main() {
  const [emailArg, roleArg = 'owner'] = process.argv.slice(2);
  const email = emailArg?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: create-admin <email> [owner|admin|viewer]');
  if (!ROLES.includes(roleArg as (typeof ROLES)[number])) throw new Error(`Role must be one of: ${ROLES.join(', ')}`);
  const role = roleArg as (typeof ROLES)[number];
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');

  const password = generatePassword();
  const passwordHash = await hashPassword(password);
  const handle = createDb(url, { max: 1 });
  try {
    const [row] = await handle.db
      .insert(adminUsers)
      .values({ email, passwordHash, role })
      .onConflictDoUpdate({ target: adminUsers.email, set: { passwordHash, role, active: true, failedLogins: 0, lockedUntil: null } })
      .returning({ id: adminUsers.id });
    await handle.db.delete(adminSessions).where(eq(adminSessions.adminId, row!.id));
    console.log(`\nAdmin account ready: ${email} (${role})`);
    console.log(`Temporary password:  ${password}`);
    console.log('Sign in and change it under "My account". It is not shown again.\n');
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
