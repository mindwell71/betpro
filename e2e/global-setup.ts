import { runMigrations, sports } from '@betpro/db';
import { SPORTS } from '../packages/db/src/seed';
import { clearFixtures, withDb } from './db';

export default async function globalSetup() {
  await withDb(async (h) => {
    await runMigrations(h.db);
    await h.sql`truncate app_settings, promotion_grants, free_bets, promotions, agent_competitions, phone_codes, user_sessions, ledger_transactions, tickets, users restart identity cascade`;
    await h.db.insert(sports).values([...SPORTS]).onConflictDoNothing({ target: sports.slug });
  });
  await clearFixtures();
}
