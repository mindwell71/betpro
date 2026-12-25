/**
 * Change the email of a back-office login, keeping the same account, password, role and history.
 *
 *   node dist/cli/change-admin-email.js new@example.com [old@example.com]
 *
 * Without the old email it changes the only owner login (and refuses if there are several).
 * Signs that login out everywhere; sign in again with the new email and the same password.
 */
import { adminSessions, adminUsers, and, createDb, eq } from '@betpro/db';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function main() {
  const [newArg, oldArg] = process.argv.slice(2);
  const next = newArg?.trim().toLowerCase();
  const old = oldArg?.trim().toLowerCase();
  if (!next || !EMAIL.test(next) || (old !== undefined && !EMAIL.test(old))) throw new Error('Usage: change-admin-email <new-email> [old-email]');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const handle = createDb(url, { max: 1 });
  try {
    const db = handle.db;
    let target: { id: number; email: string } | undefined;
    if (old) {
      [target] = await db.select({ id: adminUsers.id, email: adminUsers.email }).from(adminUsers).where(eq(adminUsers.email, old));
      if (!target) throw new Error(`No admin login with the email ${old}.`);
    } else {
      const owners = await db.select({ id: adminUsers.id, email: adminUsers.email }).from(adminUsers).where(and(eq(adminUsers.role, 'owner'), eq(adminUsers.active, true)));
      if (owners.length !== 1) throw new Error(`There are ${owners.length} owner logins (${owners.map((o) => o.email).join(', ')}). Give the old email too.`);
      target = owners[0]!;
    }
    if (target.email === next) {
      console.log(`\nThe login already uses ${next}. Nothing changed.\n`);
      return;
    }
    const [taken] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.email, next));
    if (taken) throw new Error(`Another admin login already uses ${next}.`);
    await db.update(adminUsers).set({ email: next }).where(eq(adminUsers.id, target.id));
    await db.delete(adminSessions).where(eq(adminSessions.adminId, target.id));
    console.log(`\nAdmin login changed: ${target.email} → ${next}`);
    console.log('Sign in again with the new email and your same password.\n');
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
