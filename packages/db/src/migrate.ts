import path from 'node:path';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb, type Database } from './client';

export const MIGRATIONS_FOLDER = path.resolve(__dirname, '../migrations');

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const handle = createDb(url, { max: 1 });
  try {
    await runMigrations(handle.db);
    console.log('Migrations applied');
  } finally {
    await handle.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
