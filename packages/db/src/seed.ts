import { createDb } from './client';
import { sports } from './schema';

/**
 * Seeds reference data only (the list of sports). It never creates fixtures or odds —
 * those come exclusively from the real sports-data provider. Safe to re-run.
 */
export const SPORTS = [
  { slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 },
  { slug: 'basketball', name: 'Basketball', icon: 'basketball', sortOrder: 2 },
  { slug: 'tennis', name: 'Tennis', icon: 'tennis', sortOrder: 3 },
  { slug: 'ice-hockey', name: 'Ice Hockey', icon: 'hockey', sortOrder: 4 },
  { slug: 'volleyball', name: 'Volleyball', icon: 'volleyball', sortOrder: 5 },
  { slug: 'cricket', name: 'Cricket', icon: 'cricket', sortOrder: 6 },
  { slug: 'rugby', name: 'Rugby', icon: 'rugby', sortOrder: 7 },
  { slug: 'baseball', name: 'Baseball', icon: 'baseball', sortOrder: 8 },
  { slug: 'esports', name: 'eSports', icon: 'esports', sortOrder: 9 },
] as const;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const handle = createDb(url, { max: 1 });
  try {
    await handle.db.insert(sports).values([...SPORTS]).onConflictDoNothing({ target: sports.slug });
    console.log(`Seeded ${SPORTS.length} sports (existing rows left untouched)`);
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
