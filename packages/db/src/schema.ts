import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * Sports catalogue. Fixtures, markets and odds are written only by the sports-data
 * ingestion worker (phase 3) from a real provider — `provider` + `externalId` keep
 * every row traceable to its source.
 */

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const eventStatus = pgEnum('event_status', ['scheduled', 'live', 'finished', 'postponed', 'cancelled']);

export const sports = pgTable('sports', {
  id: serial('id').primaryKey(),
  slug: varchar('slug', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 80 }).notNull(),
  /** Icon key understood by the web app (e.g. "football"). */
  icon: varchar('icon', { length: 40 }).notNull(),
  sortOrder: smallint('sort_order').notNull().default(100),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

export const competitions = pgTable(
  'competitions',
  {
    id: serial('id').primaryKey(),
    sportId: integer('sport_id')
      .notNull()
      .references(() => sports.id),
    name: varchar('name', { length: 120 }).notNull(),
    countryCode: varchar('country_code', { length: 8 }),
    countryName: varchar('country_name', { length: 80 }),
    provider: varchar('provider', { length: 40 }),
    externalId: varchar('external_id', { length: 80 }),
    active: boolean('active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('competitions_sport_idx').on(t.sportId),
    uniqueIndex('competitions_provider_ext_uq').on(t.provider, t.externalId),
  ],
);

export const teams = pgTable(
  'teams',
  {
    id: serial('id').primaryKey(),
    sportId: integer('sport_id')
      .notNull()
      .references(() => sports.id),
    name: varchar('name', { length: 120 }).notNull(),
    logoUrl: text('logo_url'),
    provider: varchar('provider', { length: 40 }),
    externalId: varchar('external_id', { length: 80 }),
    ...timestamps,
  },
  (t) => [uniqueIndex('teams_provider_ext_uq').on(t.provider, t.externalId)],
);

export const events = pgTable(
  'events',
  {
    id: serial('id').primaryKey(),
    sportId: integer('sport_id')
      .notNull()
      .references(() => sports.id),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competitions.id),
    homeTeamId: integer('home_team_id')
      .notNull()
      .references(() => teams.id),
    awayTeamId: integer('away_team_id')
      .notNull()
      .references(() => teams.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    status: eventStatus('status').notNull().default('scheduled'),
    homeScore: smallint('home_score'),
    awayScore: smallint('away_score'),
    featured: boolean('featured').notNull().default(false),
    provider: varchar('provider', { length: 40 }),
    externalId: varchar('external_id', { length: 80 }),
    ...timestamps,
  },
  (t) => [
    index('events_status_start_idx').on(t.status, t.startsAt),
    index('events_sport_start_idx').on(t.sportId, t.startsAt),
    index('events_competition_idx').on(t.competitionId),
    uniqueIndex('events_provider_ext_uq').on(t.provider, t.externalId),
  ],
);

export const markets = pgTable(
  'markets',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    /** Stable market type key, e.g. "1x2", "over_under_2_5". */
    key: varchar('key', { length: 60 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    isMain: boolean('is_main').notNull().default(false),
    open: boolean('open').notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex('markets_event_key_uq').on(t.eventId, t.key), index('markets_event_idx').on(t.eventId)],
);

export const selections = pgTable(
  'selections',
  {
    id: serial('id').primaryKey(),
    marketId: integer('market_id')
      .notNull()
      .references(() => markets.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    /** Decimal odds with 3 dp precision (e.g. 2.300). */
    odds: numeric('odds', { precision: 8, scale: 3 }).notNull(),
    sortOrder: smallint('sort_order').notNull().default(0),
    open: boolean('open').notNull().default(true),
    ...timestamps,
  },
  (t) => [index("selections_market_idx").on(t.marketId), check("selections_odds_min", sql`${t.odds} >= 1`)],
);
