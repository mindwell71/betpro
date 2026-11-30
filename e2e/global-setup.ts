import { runMigrations, sports } from '@betpro/db';
import { SPORTS } from '../packages/db/src/seed';
import { clearFixtures, withDb } from './db';

export default async function globalSetup() {
  await withDb(async (h) => {
    await runMigrations(h.db);
    await h.db.insert(sports).values([...SPORTS]).onConflictDoNothing({ target: sports.slug });
  });
  await clearFixtures();
}
