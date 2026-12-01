import { competitions, createDb, events, markets, selections, sports, teams, type DbHandle } from '@betpro/db';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';

export async function withDb<T>(fn: (h: DbHandle) => Promise<T>): Promise<T> {
  const h = createDb(TEST_DB, { max: 1 });
  try {
    return await fn(h);
  } finally {
    await h.close();
  }
}

export async function clearFixtures() {
  await withDb((h) => h.sql`truncate selections, markets, events, teams, competitions restart identity cascade`);
}

/** Obviously-fictional sample fixtures, used only inside the test database. */
export async function insertSampleFixtures() {
  await withDb(async ({ db }) => {
    const [football] = await db.select().from(sports).where(eqSlug('football'));
    const [basketball] = await db.select().from(sports).where(eqSlug('basketball'));
    const [league] = await db
      .insert(competitions)
      .values({ sportId: football!.id, name: 'Sample League', countryCode: 'SL', countryName: 'Sampleland' })
      .returning();
    const [hoops] = await db
      .insert(competitions)
      .values({ sportId: basketball!.id, name: 'Demo Basketball League', countryName: 'Demoland' })
      .returning();

    const fixture = async (o: {
      sportId: number;
      competitionId: number;
      home: string;
      away: string;
      inMinutes: number;
      status?: 'live' | 'scheduled';
      featured?: boolean;
      odds: [string, string, string?];
      extra?: number;
    }) => {
      const [h, a] = await db
        .insert(teams)
        .values([
          { sportId: o.sportId, name: o.home },
          { sportId: o.sportId, name: o.away },
        ])
        .returning();
      const [ev] = await db
        .insert(events)
        .values({
          sportId: o.sportId,
          competitionId: o.competitionId,
          homeTeamId: h!.id,
          awayTeamId: a!.id,
          startsAt: new Date(Date.now() + o.inMinutes * 60_000),
          status: o.status ?? 'scheduled',
          // Live sample: prices count as current for the whole test run (no real feed in tests).
          ...(o.status === 'live' ? { providerStatus: '1H', elapsedMinutes: 30, liveOddsUpdatedAt: new Date(Date.now() + 3_600_000) } : {}),
          homeScore: o.status === 'live' ? 1 : null,
          awayScore: o.status === 'live' ? 0 : null,
          featured: o.featured ?? false,
        })
        .returning();
      const [m] = await db.insert(markets).values({ eventId: ev!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
      const sels = o.odds[2]
        ? [
            { marketId: m!.id, label: '1', name: 'Home', odds: o.odds[0], sortOrder: 0 },
            { marketId: m!.id, label: 'X', name: 'Draw', odds: o.odds[1], sortOrder: 1 },
            { marketId: m!.id, label: '2', name: 'Away', odds: o.odds[2], sortOrder: 2 },
          ]
        : [
            { marketId: m!.id, label: '1', name: 'Home', odds: o.odds[0], sortOrder: 0 },
            { marketId: m!.id, label: '2', name: 'Away', odds: o.odds[1], sortOrder: 1 },
          ];
      await db.insert(selections).values(sels);
      // Extra markets (test data): Over/Under 2.5, both teams to score, double chance and the
      // 1.5/3.5/4.5 goal lines first (the COMBINED tables use them), then others.
      const known = [
        { key: 'over_under_2_5', name: 'Total goals 2.5', sel: [['Over', 'Over 2.5', '1.900'], ['Under', 'Under 2.5', '1.900']] },
        { key: 'btts', name: 'Both teams to score', sel: [['Yes', 'Yes', '1.800'], ['No', 'No', '2.000']] },
        { key: 'double_chance', name: 'Double chance', sel: [['1X', 'Home or draw', '1.350'], ['12', 'Home or away', '1.280'], ['X2', 'Draw or away', '1.550']] },
        { key: 'over_under_1_5', name: 'Total goals 1.5', sel: [['Over', 'Over 1.5', '1.300'], ['Under', 'Under 1.5', '3.400']] },
        { key: 'over_under_3_5', name: 'Total goals 3.5', sel: [['Over', 'Over 3.5', '3.100'], ['Under', 'Under 3.5', '1.350']] },
        { key: 'over_under_4_5', name: 'Total goals 4.5', sel: [['Over', 'Over 4.5', '5.800'], ['Under', 'Under 4.5', '1.130']] },
      ];
      for (let i = 0; i < (o.extra ?? 0); i++) {
        const spec = known[i] ?? { key: `x${i}`, name: `Extra ${i}`, sel: [['A', 'Option A', '1.950'], ['B', 'Option B', '1.850']] };
        const [xm] = await db.insert(markets).values({ eventId: ev!.id, key: spec.key, name: spec.name }).returning();
        await db.insert(selections).values(spec.sel.map(([label, name, odds], j) => ({ marketId: xm!.id, label: label!, name: name!, odds: odds!, sortOrder: j })));
      }
    };

    await fixture({ sportId: football!.id, competitionId: league!.id, home: 'Sample United', away: 'Demo City', inMinutes: 60 * 26, featured: true, odds: ['2.300', '3.400', '2.900'], extra: 12 });
    await fixture({ sportId: football!.id, competitionId: league!.id, home: 'Test Rovers', away: 'Mock Athletic', inMinutes: 60 * 30, featured: true, odds: ['5.000', '4.100', '1.650'], extra: 4 });
    await fixture({ sportId: football!.id, competitionId: league!.id, home: 'Placeholder FC', away: 'Example Town', inMinutes: -30, status: 'live', odds: ['1.800', '3.600', '4.200'] });
    await fixture({ sportId: basketball!.id, competitionId: hoops!.id, home: 'Demo Dunkers', away: 'Sample Shooters', inMinutes: 60 * 5, odds: ['1.900', '1.900'] });
  });
}

import { eq } from '@betpro/db';
function eqSlug(slug: string) {
  return eq(sports.slug, slug);
}
