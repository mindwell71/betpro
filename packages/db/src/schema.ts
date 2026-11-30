import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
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

/* ------------------------------------------------------------------ */
/* Back office                                                         */
/* ------------------------------------------------------------------ */

/** owner: everything incl. managing admins · admin: day-to-day changes · viewer: read-only */
export const adminRole = pgEnum('admin_role', ['owner', 'admin', 'viewer']);

export const adminUsers = pgTable('admin_users', {
  id: serial('id').primaryKey(),
  /** Always stored lower-case. */
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: adminRole('role').notNull().default('viewer'),
  active: boolean('active').notNull().default(true),
  failedLogins: smallint('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
});

export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: serial('id').primaryKey(),
    adminId: integer('admin_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    /** SHA-256 of the session token; the token itself is never stored. */
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ip: varchar('ip', { length: 64 }),
    userAgent: varchar('user_agent', { length: 300 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('admin_sessions_admin_idx').on(t.adminId)],
);

export const adminAuditLog = pgTable(
  'admin_audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 60 }).notNull(),
    entity: varchar('entity', { length: 40 }),
    entityId: varchar('entity_id', { length: 40 }),
    details: jsonb('details'),
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('admin_audit_created_idx').on(t.createdAt)],
);

/* ------------------------------------------------------------------ */
/* Players                                                             */
/* ------------------------------------------------------------------ */

/** pending: registered but phone not verified yet · active · suspended (by staff) */
export const userStatus = pgEnum('user_status', ['pending', 'active', 'suspended']);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    /** E.164 format, e.g. +254712345678. The only login identifier. */
    phone: varchar('phone', { length: 20 }).notNull().unique(),
    /** ISO 3166-1 alpha-2 country of the phone number. */
    countryCode: varchar('country_code', { length: 2 }).notNull(),
    /** Optional, set by the player on "My account". Shown to their agent. */
    fullName: varchar('full_name', { length: 80 }),
    passwordHash: text('password_hash').notNull(),
    status: userStatus('status').notNull().default('pending'),
    /** The agent whose referral link the player signed up through (never changes afterwards). */
    referredByAgentId: integer('referred_by_agent_id'),
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    failedLogins: smallint('failed_logins').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('users_status_idx').on(t.status),
    index('users_created_idx').on(t.createdAt),
    index('users_referred_by_idx').on(t.referredByAgentId, t.createdAt),
  ],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 of the session token; the token itself is never stored. */
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ip: varchar('ip', { length: 64 }),
    userAgent: varchar('user_agent', { length: 300 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_sessions_user_idx').on(t.userId)],
);

export const otpPurpose = pgEnum('otp_purpose', ['verify_phone', 'reset_password']);

/** One-time SMS codes. Only an HMAC of the code is stored. */
export const phoneCodes = pgTable(
  'phone_codes',
  {
    id: serial('id').primaryKey(),
    phone: varchar('phone', { length: 20 }).notNull(),
    purpose: otpPurpose('purpose').notNull(),
    codeHash: varchar('code_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: smallint('attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('phone_codes_phone_idx').on(t.phone, t.purpose, t.createdAt)],
);

/* ------------------------------------------------------------------ */
/* Agents (affiliates)                                                 */
/* ------------------------------------------------------------------ */

export const agentStatus = pgEnum('agent_status', ['active', 'suspended']);

/** An agent is a verified player account with an agent profile, created by staff. */
export const agents = pgTable('agents', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'restrict' }),
  /** Used in the referral link: /r/<code> */
  code: varchar('code', { length: 20 }).notNull().unique(),
  displayName: varchar('display_name', { length: 80 }).notNull(),
  status: agentStatus('status').notNull().default('active'),
  /* Commission plan (amounts in US cents, rates in basis points). Defaults = the standard plan. */
  /** % of a referred customer's first deposit only. */
  firstDepositRateBp: integer('first_deposit_rate_bp').notNull().default(2500),
  firstDepositCapCents: integer('first_deposit_cap_cents').notNull().default(300),
  /** % of the stake of every ticket a referred customer plays. */
  ticketStakeRateBp: integer('ticket_stake_rate_bp').notNull().default(3000),
  ticketCapCents: integer('ticket_cap_cents').notNull().default(300),
  ...timestamps,
}, (t) => [
  check('agents_plan_range', sql`${t.firstDepositRateBp} between 0 and 10000 and ${t.ticketStakeRateBp} between 0 and 10000 and ${t.firstDepositCapCents} >= 0 and ${t.ticketCapCents} >= 0`),
]);

export const referralClicks = pgTable(
  'referral_clicks',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    agentId: integer('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    /** Keyed hash of the visitor IP, so unique visitors can be counted without storing IPs. */
    visitorHash: varchar('visitor_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('referral_clicks_agent_idx').on(t.agentId, t.createdAt)],
);

export const commissionKind = pgEnum('commission_kind', ['first_deposit', 'ticket_stake']);
export const commissionStatus = pgEnum('commission_status', ['earned', 'reversed']);

/**
 * Every commission an agent earns, one row per source event. (kind, source_ref) is unique so
 * the same deposit or ticket can never pay twice; a customer can only ever produce one
 * first-deposit commission.
 */
export const agentCommissions = pgTable(
  'agent_commissions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    agentId: integer('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'restrict' }),
    customerId: integer('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: commissionKind('kind').notNull(),
    /** The deposit or ticket id this commission comes from. */
    sourceRef: varchar('source_ref', { length: 64 }).notNull(),
    baseAmountCents: bigint('base_amount_cents', { mode: 'number' }).notNull(),
    rateBp: integer('rate_bp').notNull(),
    capCents: integer('cap_cents').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    status: commissionStatus('status').notNull().default('earned'),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agent_commissions_source_uq').on(t.kind, t.sourceRef),
    uniqueIndex('agent_commissions_first_deposit_uq').on(t.customerId).where(sql`${t.kind} = 'first_deposit'`),
    index('agent_commissions_agent_idx').on(t.agentId, t.createdAt),
    check('agent_commissions_amount_nonneg', sql`${t.amountCents} >= 0 and ${t.baseAmountCents} >= 0`),
  ],
);
