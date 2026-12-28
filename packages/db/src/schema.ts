import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  date,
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
    /** From the provider's league list: logo, country flag, "League" or "Cup". */
    logoUrl: varchar('logo_url', { length: 300 }),
    countryFlagUrl: varchar('country_flag_url', { length: 300 }),
    leagueType: varchar('league_type', { length: 20 }),
    /** Current season (from fixtures), used to fetch the league table. */
    season: smallint('season'),
    /** League table from the provider (refreshed hourly while the league has matches), and when. */
    standings: jsonb('standings'),
    standingsUpdatedAt: timestamp('standings_updated_at', { withTimezone: true }),
    /** Chosen by staff: its matches appear in "Top matches" on the home page (lower order first). */
    top: boolean('top').notNull().default(false),
    topOrder: integer('top_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('competitions_sport_idx').on(t.sportId),
    index('competitions_top_idx').on(t.top),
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
    /** Team information from the provider (refreshed once a day). */
    country: varchar('country', { length: 80 }),
    founded: smallint('founded'),
    venueName: varchar('venue_name', { length: 120 }),
    venueCity: varchar('venue_city', { length: 80 }),
    infoUpdatedAt: timestamp('info_updated_at', { withTimezone: true }),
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
    /** Score after regular time (90 min) — what markets settle on, even after extra time. */
    regulationHomeScore: smallint('regulation_home_score'),
    regulationAwayScore: smallint('regulation_away_score'),
    /** Provider's raw status code (e.g. NS, 1H, FT, PST) for staff and debugging. */
    providerStatus: varchar('provider_status', { length: 8 }),
    /** Minute of play while live (from the provider). */
    elapsedMinutes: smallint('elapsed_minutes'),
    /** When live odds were last refreshed; live bets are only accepted on fresh prices. */
    liveOddsUpdatedAt: timestamp('live_odds_updated_at', { withTimezone: true }),
    /** When the live score last changed (live prices lock for a short time after a goal). */
    scoreChangedAt: timestamp('score_changed_at', { withTimezone: true }),
    /** Red cards shown so far, and when the last one was shown (live prices lock for a short time after it). */
    redCards: smallint('red_cards'),
    redCardAt: timestamp('red_card_at', { withTimezone: true }),
    /** When the match was first seen finished: tickets settle 5 minutes later. */
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** When the final statistics, events and line-ups were fetched (a few minutes after the end). */
    finalDetailsAt: timestamp('final_details_at', { withTimezone: true }),
    /** When the result was checked again about an hour after the end (late official corrections). */
    resultVerifiedAt: timestamp('result_verified_at', { withTimezone: true }),
    /** Names of the players who played (line-ups + substitutes who came on), for goal-scorer bets. */
    matchPlayers: jsonb('match_players'),
    /** Half-time score (shown on tickets). */
    halftimeHomeScore: smallint('halftime_home_score'),
    halftimeAwayScore: smallint('halftime_away_score'),
    /** Live match events (goals, cards, substitutions) and statistics, refreshed every minute while live. */
    matchEvents: jsonb('match_events'),
    matchStats: jsonb('match_stats'),
    detailsUpdatedAt: timestamp('details_updated_at', { withTimezone: true }),
    /** Earlier meetings of the two teams (head to head), fetched once a day before kick-off. */
    headToHead: jsonb('head_to_head'),
    headToHeadUpdatedAt: timestamp('head_to_head_updated_at', { withTimezone: true }),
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
    /**
     * Result entered by staff, for markets the score can't settle (corners, cards, scorers…):
     * 'won' | 'lost' | 'void'. Null until staff decide; never set for score-settled markets.
     */
    staffResult: varchar('staff_result', { length: 9 }),
    staffResultAt: timestamp('staff_result_at', { withTimezone: true }),
    staffResultBy: integer('staff_result_by'),
    ...timestamps,
  },
  (t) => [
    index('selections_market_idx').on(t.marketId),
    uniqueIndex('selections_market_label_uq').on(t.marketId, t.label),
    check('selections_odds_min', sql`${t.odds} >= 1`),
    check('selections_staff_result', sql`${t.staffResult} in ('won', 'lost', 'void', 'half_won', 'half_lost')`),
  ],
);

/* ------------------------------------------------------------------ */
/* Back office                                                         */
/* ------------------------------------------------------------------ */

/** owner: everything incl. managing admins · admin: day-to-day changes · viewer: read-only */
export const adminRole = pgEnum('admin_role', ['owner', 'admin', 'viewer', 'staff']);

export const adminUsers = pgTable('admin_users', {
  id: serial('id').primaryKey(),
  /** Always stored lower-case. */
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: adminRole('role').notNull().default('viewer'),
  /** Staff only: section key → 'view' | 'manage', chosen by the owner. */
  permissions: jsonb('permissions').$type<Record<string, 'view' | 'manage'>>(),
  fullName: varchar('full_name', { length: 120 }),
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
/** deleted: closed by staff; name and phone removed, money and betting history kept. */
export const userStatus = pgEnum('user_status', ['pending', 'active', 'suspended', 'deleted']);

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
    /** Till operator or marketing worker whose link the player signed up through. */
    referredByWorkerId: integer('referred_by_worker_id'),
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    failedLogins: smallint('failed_logins').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    /** Notifications created before this are shown as read. */
    notificationsReadAt: timestamp('notifications_read_at', { withTimezone: true }),
    /** Chat: push for group messages (grouped), and moderation by staff. */
    chatGroupPush: boolean('chat_group_push').notNull().default(true),
    chatLastGroupPushAt: timestamp('chat_last_group_push_at', { withTimezone: true }),
    chatMutedUntil: timestamp('chat_muted_until', { withTimezone: true }),
    chatBanned: boolean('chat_banned').notNull().default(false),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** Anti-fraud: a frozen player can log in but cannot bet, withdraw or claim promotions. */
    frozenAt: timestamp('frozen_at', { withTimezone: true }),
    frozenReason: varchar('frozen_reason', { length: 200 }),
    /** Network address the account was created from (anti-fraud: many accounts from one place). */
    signupIp: varchar('signup_ip', { length: 64 }),
    /** When staff deleted the account (personal details removed). */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('users_status_idx').on(t.status),
    index('users_signup_ip_idx').on(t.signupIp, t.createdAt),
    index('users_created_idx').on(t.createdAt),
    index('users_referred_by_idx').on(t.referredByAgentId, t.createdAt),
    index('users_referred_by_worker_idx').on(t.referredByWorkerId, t.createdAt),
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
    /** Set when staff opened this session from the admin panel ("Log in as player"): view only. */
    staffAdminId: integer('staff_admin_id').references(() => adminUsers.id, { onDelete: 'cascade' }),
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

export const commissionKind = pgEnum('commission_kind', ['first_deposit', 'ticket_stake', 'competition_bonus']);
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
    /** The referred customer (null for competition bonuses, which aren't tied to one customer). */
    customerId: integer('customer_id').references(() => users.id, { onDelete: 'restrict' }),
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

/* ------------------------------------------------------------------ */
/* Wallet: double-entry ledger (US cents)                              */
/* ------------------------------------------------------------------ */

/**
 * player: a player's spendable balance (never negative).
 * house: the operator's book (receives stakes, pays winnings) — may go negative.
 * cash_in: where staff-recorded deposits come from (and future payment-provider deposits).
 * adjustments: corrections made by staff.
 * paynow: where deposits paid through Paynow come from.
 * withdrawals_pending: money held for withdrawal requests waiting for staff approval.
 * cash_out: money paid out to players (approved withdrawals).
 * player_bonus: a player's bonus account (bonus money, used only on bonus tickets; can expire).
 */
export const walletAccountKind = pgEnum('wallet_account_kind', ['player', 'house', 'cash_in', 'adjustments', 'promotions', 'paynow', 'withdrawals_pending', 'cash_out', 'player_bonus', 'casino']);

export const walletAccounts = pgTable(
  'wallet_accounts',
  {
    id: serial('id').primaryKey(),
    kind: walletAccountKind('kind').notNull(),
    /** Set for player accounts only. */
    userId: integer('user_id').references(() => users.id, { onDelete: 'restrict' }),
    currency: varchar('currency', { length: 3 }).notNull().default('USD'),
    balanceCents: bigint('balance_cents', { mode: 'number' }).notNull().default(0),
    ...timestamps,
  },
  (t) => [
    // One main account and one bonus account per player.
    uniqueIndex('wallet_accounts_user_kind_uq').on(t.userId, t.kind),
    uniqueIndex('wallet_accounts_system_uq').on(t.kind).where(sql`${t.userId} is null`),
    // Compared as text: a brand-new enum value can't be used in the migration that adds it.
    // The bonus account never goes below zero. The main balance only can, and only through a settlement
    // correction (winnings paid in error and already spent); the wallet service refuses it otherwise.
    check('wallet_player_nonneg', sql`${t.kind}::text <> 'player_bonus' or ${t.balanceCents} >= 0`),
    check('wallet_player_has_user', sql`(${t.kind}::text in ('player', 'player_bonus')) = (${t.userId} is not null)`),
  ],
);

export const ledgerTxnKind = pgEnum('ledger_txn_kind', ['deposit', 'withdrawal', 'stake', 'payout', 'refund', 'adjustment', 'commission', 'bonus', 'cashout', 'bonus_stake', 'bonus_refund', 'bonus_expired', 'correction', 'agent_payout', 'casino_bet', 'casino_win', 'casino_refund', 'worker_salary']);

/** One money movement. `reference` makes every movement idempotent (e.g. "stake:ticket:42"). */
export const ledgerTransactions = pgTable(
  'ledger_transactions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    kind: ledgerTxnKind('kind').notNull(),
    reference: varchar('reference', { length: 100 }).notNull().unique(),
    description: varchar('description', { length: 200 }),
    /** Staff member who made it (deposits recorded by staff, adjustments). */
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ledger_txn_created_idx').on(t.createdAt)],
);

/** The legs of a transaction; the amounts of one transaction always add up to zero. */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    transactionId: bigint('transaction_id', { mode: 'number' })
      .notNull()
      .references(() => ledgerTransactions.id, { onDelete: 'restrict' }),
    accountId: integer('account_id')
      .notNull()
      .references(() => walletAccounts.id, { onDelete: 'restrict' }),
    /** Positive = money into the account, negative = out of it. */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    balanceAfterCents: bigint('balance_after_cents', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ledger_entries_account_idx').on(t.accountId, t.id),
    index('ledger_entries_txn_idx').on(t.transactionId),
    check('ledger_entry_nonzero', sql`${t.amountCents} <> 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Betting                                                             */
/* ------------------------------------------------------------------ */

export const ticketStatus = pgEnum('ticket_status', ['open', 'won', 'lost', 'void', 'cashed_out']);
/** half_won / half_lost: quarter lines (Asian handicap −0.25, over 2.75…) where half the stake wins or loses and the other half is returned. */
export const selectionResult = pgEnum('selection_result', ['pending', 'won', 'lost', 'void', 'half_won', 'half_lost']);

export const tickets = pgTable(
  'tickets',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    stakeCents: bigint('stake_cents', { mode: 'number' }).notNull(),
    /** Combined odds × 1000 at placement (e.g. 2.300 × 3.400 = 7820). */
    totalOddsMilli: bigint('total_odds_milli', { mode: 'number' }).notNull(),
    /** What the customer would receive if it wins (stake × odds; free/bonus tickets: net winnings). */
    potentialPayoutCents: bigint('potential_payout_cents', { mode: 'number' }).notNull(),
    /** Stake × odds. */
    potentialGrossCents: bigint('potential_gross_cents', { mode: 'number' }),
    status: ticketStatus('status').notNull().default('open'),
    /** Amount actually paid to the customer (winnings, or the refund). */
    payoutCents: bigint('payout_cents', { mode: 'number' }),
    /** For won tickets: gross return. commissionCents is only set on old tickets from when BetProStar took a share of winnings. */
    grossPayoutCents: bigint('gross_payout_cents', { mode: 'number' }),
    commissionCents: bigint('commission_cents', { mode: 'number' }),
    /** Postponement rule: taken off the winnings because a match on the ticket was removed for not starting in time. */
    postponedDeductionCents: bigint('postponed_deduction_cents', { mode: 'number' }),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    /** Why a ticket was voided by staff, if it was. */
    voidReason: varchar('void_reason', { length: 200 }),
    /** Random id sent by the bet slip so a double-tap can never place the same ticket twice. */
    clientRequestId: varchar('client_request_id', { length: 64 }).notNull(),
    /** Set when the stake came from a free bet (no money left the wallet; the stake is not returned on a win). */
    freeBetId: integer('free_bet_id'),
    /** Old tickets only: the share of net winnings BetProStar used to take (basis points). Always 0 now. */
    commissionBp: integer('commission_bp').notNull().default(0),
    /** Bonus ticket: the stake came from the bonus account (not returned on a win; winnings go to the main balance). */
    bonusStake: boolean('bonus_stake').notNull().default(false),
    /** Bonus ticket: the most it can pay (0 = no limit), fixed when placed. */
    bonusMaxWinCents: bigint('bonus_max_win_cents', { mode: 'number' }),
    /** Bonus ticket: when the bonus money it used would have expired (a void ticket returns it until then). */
    bonusExpiresAt: timestamp('bonus_expires_at', { withTimezone: true }),
    /** The wagering bonus this settled ticket's stake counted towards (each ticket counts once). */
    wageringGrantId: integer('wagering_grant_id'),
    /** One losing match refund paid on this lost ticket, and when (null = none). */
    refundCents: bigint('refund_cents', { mode: 'number' }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    /** Raised each time a settled ticket is corrected; its money movements carry it so none is posted twice. */
    settlementVersion: integer('settlement_version').notNull().default(0),
    /** The player removed this settled ticket from their own list (staff still see it). */
    hiddenByPlayerAt: timestamp('hidden_by_player_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('tickets_client_request_uq').on(t.userId, t.clientRequestId),
    index('tickets_user_idx').on(t.userId, t.placedAt),
    index('tickets_status_idx').on(t.status),
    check('tickets_stake_pos', sql`${t.stakeCents} > 0`),
  ],
);

export const ticketSelections = pgTable(
  'ticket_selections',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    ticketId: bigint('ticket_id', { mode: 'number' })
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    selectionId: integer('selection_id')
      .notNull()
      .references(() => selections.id, { onDelete: 'restrict' }),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'restrict' }),
    /** Odds × 1000 locked at placement. */
    oddsMilli: integer('odds_milli').notNull(),
    /** Kick-off time when the bet was placed: the 2-hour postponement countdown runs from here,
     *  so rescheduling a match later can't extend it. */
    eventStartsAt: timestamp('event_starts_at', { withTimezone: true }).notNull().defaultNow(),
    /** COMBINED bets: picks of the same match sharing a group number form ONE selection, priced together. */
    comboGroup: smallint('combo_group'),
    /** The COMBINED price (× 1000), stored on every pick of the group. */
    comboOddsMilli: bigint('combo_odds_milli', { mode: 'number' }),
    /** Snapshots so the ticket reads the same forever. */
    eventName: varchar('event_name', { length: 260 }).notNull(),
    marketName: varchar('market_name', { length: 120 }).notNull(),
    selectionName: varchar('selection_name', { length: 120 }).notNull(),
    result: selectionResult('result').notNull().default('pending'),
    /** Why a selection was voided (e.g. "Match postponed"). */
    voidReason: varchar('void_reason', { length: 120 }),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    index('ticket_selections_ticket_idx').on(t.ticketId),
    index('ticket_selections_event_idx').on(t.eventId, t.result),
    // One normal selection per match per ticket (a COMBINED group holds several picks of one match).
    uniqueIndex('ticket_selections_one_per_event').on(t.ticketId, t.eventId).where(sql`${t.comboGroup} is null`),
    // The same pick never twice on a ticket.
    uniqueIndex('ticket_selections_unique_pick').on(t.ticketId, t.selectionId),
  ],
);

/**
 * Every settlement decision for a selection, oldest first: what decided it (the score, the final
 * statistics, a staff result, a match rule, a correction), the data used and, for corrections, who
 * and why. Rows are only ever added.
 */
export const settlementHistory = pgTable(
  'settlement_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    ticketSelectionId: bigint('ticket_selection_id', { mode: 'number' })
      .notNull()
      .references(() => ticketSelections.id, { onDelete: 'cascade' }),
    ticketId: bigint('ticket_id', { mode: 'number' }).notNull(),
    eventId: integer('event_id').notNull(),
    result: selectionResult('result').notNull(),
    previousResult: selectionResult('previous_result'),
    /** score | statistics | staff | match_rule | correction | feed_correction */
    source: varchar('source', { length: 20 }).notNull(),
    reason: varchar('reason', { length: 300 }),
    /** The data the decision was based on (score, half-time score, statistic values…). */
    data: jsonb('data'),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('settlement_history_selection_idx').on(t.ticketSelectionId), index('settlement_history_ticket_idx').on(t.ticketId), index('settlement_history_event_idx').on(t.eventId)],
);

/* ------------------------------------------------------------------ */
/* Sports-data sync bookkeeping                                        */
/* ------------------------------------------------------------------ */

export const syncRuns = pgTable(
  'sync_runs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    job: varchar('job', { length: 40 }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ok: boolean('ok'),
    requests: integer('requests').notNull().default(0),
    summary: jsonb('summary'),
    error: text('error'),
  },
  (t) => [index('sync_runs_job_idx').on(t.job, t.startedAt)],
);

/* ------------------------------------------------------------------ */
/* Promotions & free bets                                              */
/* ------------------------------------------------------------------ */

export const promotionType = pgEnum('promotion_type', ['deposit', 'cashback', 'big_friday', 'offer']);

/** A promotion configured by staff. `rules` is validated per type by the API. */
export const promotions = pgTable('promotions', {
  id: serial('id').primaryKey(),
  type: promotionType('type').notNull(),
  name: varchar('name', { length: 80 }).notNull(),
  description: varchar('description', { length: 300 }),
  active: boolean('active').notNull().default(false),
  rules: jsonb('rules').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  ...timestamps,
});

export const freeBetStatus = pgEnum('free_bet_status', ['available', 'used', 'expired', 'cancelled']);

export const freeBets = pgTable(
  'free_bets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Minimum combined odds of the ticket it can be used on, × 1000. */
    minOddsMilli: integer('min_odds_milli').notNull().default(1000),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: freeBetStatus('status').notNull().default('available'),
    /** e.g. "Big Friday", "Cashback", "Given by staff: welcome gift". */
    source: varchar('source', { length: 120 }).notNull(),
    usedTicketId: bigint('used_ticket_id', { mode: 'number' }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('free_bets_user_idx').on(t.userId, t.status), check('free_bets_amount_pos', sql`${t.amountCents} > 0`)],
);

/**
 * Every reward a promotion paid. `reference` is unique, so the same deposit, cashback period or
 * Friday can never reward a player twice.
 */
export const promotionGrants = pgTable(
  'promotion_grants',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    promotionId: integer('promotion_id').references(() => promotions.id, { onDelete: 'restrict' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reference: varchar('reference', { length: 120 }).notNull().unique(),
    rewardType: varchar('reward_type', { length: 10 }).notNull(), // 'cash' | 'free_bet'
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** What the reward was calculated from (deposit, net loss, Friday stakes), in cents. */
    baseAmountCents: bigint('base_amount_cents', { mode: 'number' }).notNull(),
    freeBetId: integer('free_bet_id').references(() => freeBets.id, { onDelete: 'set null' }),
    note: varchar('note', { length: 200 }),
    /** Network address of a claim (anti-fraud: one claim per household/network). */
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('promotion_grants_ip_idx').on(t.promotionId, t.ip), index('promotion_grants_promo_idx').on(t.promotionId, t.createdAt), index('promotion_grants_user_idx').on(t.userId)],
);

/* ------------------------------------------------------------------ */
/* Agent competitions                                                  */
/* ------------------------------------------------------------------ */

export const competitionMetric = pgEnum('competition_metric', ['signups', 'first_deposits', 'deposit_volume', 'stake_volume', 'depositing_signups']);

export const agentCompetitions = pgTable('agent_competitions', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  description: varchar('description', { length: 300 }),
  metric: competitionMetric('metric').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  active: boolean('active').notNull().default(true),
  /** [{ target, rewardCents }] sorted by target. Counts for signups/first_deposits, cents for volumes. */
  tiers: jsonb('tiers').notNull(),
  /** depositing_signups: a sign-up counts once they have deposited at least this much in the competition. */
  minDepositCents: integer('min_deposit_cents').notNull().default(0),
  /**
   * A clearly marked "Target to beat" row on the agents' leaderboard (same unit as the tiers).
   * Not an agent: agents see it as the owner's target. Null = none.
   */
  targetToBeat: bigint('target_to_beat', { mode: 'number' }),
  /** Prizes are paid only to agents who passed the target to beat. */
  targetRequired: boolean('target_required').notNull().default(false),
  createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  ...timestamps,
});

/**
 * Settings staff change in the admin panel (betting limits, live betting, rules text).
 * One row per key; a missing key falls back to the server's environment default.
 */
export const appSettings = pgTable('app_settings', {
  key: varchar('key', { length: 60 }).primaryKey(),
  value: jsonb('value').notNull(),
  updatedByAdminId: integer('updated_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Messages shown on the player's Notifications page (and sent as push notifications).
 * user_id null = a broadcast to every player.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 30 }).notNull(),
    title: varchar('title', { length: 80 }).notNull(),
    body: varchar('body', { length: 500 }).notNull(),
    /** Page inside the site to open, e.g. /my-bets. */
    url: varchar('url', { length: 200 }),
    createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    pushRequested: boolean('push_requested').notNull().default(false),
    pushSent: integer('push_sent').notNull().default(0),
    pushFailed: integer('push_failed').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.createdAt), index('notifications_created_idx').on(t.createdAt)],
);

/** A browser/phone that agreed to receive push notifications for a player. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: varchar('p256dh', { length: 200 }).notNull(),
    auth: varchar('auth', { length: 100 }).notNull(),
    userAgent: varchar('user_agent', { length: 300 }),
    failureCount: integer('failure_count').notNull().default(0),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('push_subscriptions_endpoint_uq').on(t.endpoint), index('push_subscriptions_user_idx').on(t.userId)],
);

export const chatKind = pgEnum('chat_kind', ['group', 'direct', 'support']);

/**
 * A chat: the single group room, a private chat between two players (user_a_id < user_b_id),
 * or a player's support conversation with BetProStar staff.
 */
export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: serial('id').primaryKey(),
    kind: chatKind('kind').notNull(),
    userAId: integer('user_a_id').references(() => users.id, { onDelete: 'cascade' }),
    userBId: integer('user_b_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Support: the player; also the player in a direct chat is user_a/user_b. */
    supportUserId: integer('support_user_id').references(() => users.id, { onDelete: 'cascade' }),
    supportStatus: varchar('support_status', { length: 10 }),
    /** Last message staff have read in a support chat. */
    staffReadMessageId: bigint('staff_read_message_id', { mode: 'number' }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    /** Support: the AI assistant stopped answering here (handed to a person). Cleared when the chat is closed. */
    assistantPausedAt: timestamp('assistant_paused_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('chat_direct_pair_uq').on(t.userAId, t.userBId),
    uniqueIndex('chat_support_user_uq').on(t.supportUserId),
    index('chat_conversations_last_idx').on(t.kind, t.lastMessageAt),
    check('chat_direct_order', sql`${t.kind} <> 'direct' or (${t.userAId} is not null and ${t.userBId} is not null and ${t.userAId} < ${t.userBId})`),
    check('chat_support_user', sql`${t.kind} <> 'support' or ${t.supportUserId} is not null`),
  ],
);

/** Pictures sent in chats. Re-encoded on upload (metadata such as GPS removed) and stored on disk. */
export const chatImages = pgTable('chat_images', {
  id: varchar('id', { length: 32 }).primaryKey(),
  conversationId: integer('conversation_id')
    .notNull()
    .references(() => chatConversations.id, { onDelete: 'cascade' }),
  uploaderUserId: integer('uploader_user_id').references(() => users.id, { onDelete: 'set null' }),
  uploaderAdminId: integer('uploader_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  bytes: integer('bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    senderUserId: integer('sender_user_id').references(() => users.id, { onDelete: 'cascade' }),
    senderAdminId: integer('sender_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    body: varchar('body', { length: 2000 }),
    imageId: varchar('image_id', { length: 32 }).references(() => chatImages.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedByAdminId: integer('deleted_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    /** Written by the AI support assistant (Google Gemini), not by a person. */
    fromAssistant: boolean('from_assistant').notNull().default(false),
    /** The message this one replies to (same chat). Not a foreign key: a deleted account's messages may go. */
    replyToId: bigint('reply_to_id', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('chat_messages_conv_idx').on(t.conversationId, t.id), index('chat_messages_sender_idx').on(t.senderUserId, t.createdAt)],
);

/** How far each player has read in each chat (for unread badges). */
export const chatReads = pgTable(
  'chat_reads',
  {
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadMessageId: bigint('last_read_message_id', { mode: 'number' }).notNull().default(0),
  },
  (t) => [uniqueIndex('chat_reads_pk').on(t.conversationId, t.userId)],
);

/** A player who blocked another: no private messages, and their group messages are hidden. */
export const chatBlocks = pgTable(
  'chat_blocks',
  {
    blockerId: integer('blocker_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: integer('blocked_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('chat_blocks_pk').on(t.blockerId, t.blockedId)],
);

export const chatReports = pgTable(
  'chat_reports',
  {
    id: serial('id').primaryKey(),
    messageId: bigint('message_id', { mode: 'number' })
      .notNull()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    reporterId: integer('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: varchar('reason', { length: 200 }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByAdminId: integer('resolved_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    resolution: varchar('resolution', { length: 30 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('chat_reports_once_uq').on(t.messageId, t.reporterId), index('chat_reports_open_idx').on(t.resolvedAt, t.createdAt)],
);

/**
 * Keys for outside services (API-Football, SMS, push) entered by the owner in the admin panel.
 * Values are encrypted (AES-256-GCM with a key derived from AUTH_SECRET); only the last
 * characters are kept in clear so staff can recognise which key is set.
 */
export const appSecrets = pgTable('app_secrets', {
  name: varchar('name', { length: 60 }).primaryKey(),
  ciphertext: text('ciphertext').notNull(),
  hint: varchar('hint', { length: 12 }),
  updatedByAdminId: integer('updated_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------------- payments: Paynow deposits and withdrawal requests ---------------- */

export const paymentMethod = pgEnum('payment_method', ['ecocash', 'onemoney', 'innbucks', 'card']);
export const paymentStatus = pgEnum('payment_status', ['pending', 'paid', 'failed', 'cancelled', 'expired']);

/** A deposit through Paynow. Money is credited only once Paynow confirms it as paid (see PaymentsService). */
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    method: paymentMethod('method').notNull(),
    /** US dollars added to the player's balance. */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** What the player paid in: USD, or ZWG (ZiG, turned into US dollars at `zigPerUsdMilli`). */
    currency: varchar('currency', { length: 3 }).notNull().default('USD'),
    /** ZiG deposits: the ZiG amount charged by Dischub. */
    chargedCents: bigint('charged_cents', { mode: 'number' }),
    /** ZiG deposits: the rate used (ZiG per $1, thousandths). */
    zigPerUsdMilli: integer('zig_per_usd_milli'),
    /** Mobile money number (E.164) for EcoCash / OneMoney / InnBucks. */
    phone: varchar('phone', { length: 20 }),
    status: paymentStatus('status').notNull().default('pending'),
    /** Our reference sent to the payment provider (Dischub order id, e.g. BPSD42). */
    reference: varchar('reference', { length: 40 }).notNull(),
    paynowReference: varchar('paynow_reference', { length: 40 }),
    pollUrl: varchar('poll_url', { length: 500 }),
    /** Card (web) payments: the Paynow page the player is sent to. */
    redirectUrl: varchar('redirect_url', { length: 500 }),
    instructions: varchar('instructions', { length: 500 }),
    /** InnBucks: the code the player enters in the InnBucks app. */
    authCode: varchar('auth_code', { length: 40 }),
    authExpires: varchar('auth_expires', { length: 40 }),
    /** InnBucks via Dischub: the QR code to scan (base64 PNG). */
    qrCode: text('qr_code'),
    /** Last status text from Paynow (e.g. Sent, Paid, Cancelled). */
    providerStatus: varchar('provider_status', { length: 40 }),
    error: varchar('error', { length: 600 }),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('payments_reference_uq').on(t.reference),
    index('payments_user_idx').on(t.userId, t.createdAt),
    index('payments_status_idx').on(t.status),
    check('payments_amount_pos', sql`${t.amountCents} > 0`),
  ],
);

export const withdrawalStatus = pgEnum('withdrawal_status', ['pending', 'paid', 'rejected']);

/** A player's request to be paid out to EcoCash. The money is held when requested; staff approve (after sending it) or reject (money returned). */
export const withdrawals = pgTable(
  'withdrawals',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    fullName: varchar('full_name', { length: 100 }).notNull(),
    /** EcoCash number (E.164). */
    ecocashNumber: varchar('ecocash_number', { length: 20 }).notNull(),
    /** What is sent to the player's EcoCash (after any fee). */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Fee kept by BetProStar: a withdrawal before the player bet enough of their deposits. */
    feeCents: bigint('fee_cents', { mode: 'number' }).notNull().default(0),
    /** Taken back from free-bet winnings when the withdrawal was requested. */
    forfeitedCents: bigint('forfeited_cents', { mode: 'number' }).notNull().default(0),
    status: withdrawalStatus('status').notNull().default('pending'),
    /** Random id from the form so a double tap never creates two requests. */
    clientRequestId: varchar('client_request_id', { length: 64 }).notNull(),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    /** EcoCash transaction reference when paid, or the reason when rejected. */
    adminNote: varchar('admin_note', { length: 200 }),
    /** What staff actually sent (whole dollars, no cents on EcoCash); the rest went back to the player. Null = the full amount. */
    sentCents: bigint('sent_cents', { mode: 'number' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('withdrawals_client_request_uq').on(t.userId, t.clientRequestId),
    index('withdrawals_status_idx').on(t.status, t.createdAt),
    index('withdrawals_user_idx').on(t.userId, t.createdAt),
    check('withdrawals_amount_pos', sql`${t.amountCents} > 0`),
  ],
);

/**
 * The money the owner says is in the business bank (or EcoCash) account at a moment. The latest one
 * is the starting point: the site then adds players' deposits and new investments and takes off
 * withdrawals sent, expenses and payments to partners made after it.
 */
export const bankChecks = pgTable(
  'bank_checks',
  {
    id: serial('id').primaryKey(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    note: varchar('note', { length: 300 }),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bank_checks_created_idx').on(t.createdAt), check('bank_checks_amount', sql`${t.amountCents} >= 0`)],
);

/* ---------------- bonus account and free spins ---------------- */

export const bonusGrantStatus = pgEnum('bonus_grant_status', ['active', 'used', 'expired', 'cancelled', 'converted']);

/**
 * Money in a player's bonus account, one row per bonus received. Bonus tickets spend the grants
 * that expire first; whatever is left when a grant expires is removed from the bonus account.
 * The bonus account balance always equals the sum of remaining amounts of active grants.
 */
export const bonusGrants = pgTable(
  'bonus_grants',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    remainingCents: bigint('remaining_cents', { mode: 'number' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: bonusGrantStatus('status').notNull().default('active'),
    /** e.g. "Welcome bonus", "Given by staff: loyalty". */
    source: varchar('source', { length: 120 }).notNull(),
    /** Unique per bonus, so the same reward can never be given twice. */
    reference: varchar('reference', { length: 100 }).notNull(),
    createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    /** Wagering: total stakes the player must place before this bonus (and its locked winnings) can be withdrawn. 0 = none. */
    wageringRequiredCents: bigint('wagering_required_cents', { mode: 'number' }).notNull().default(0),
    wageredCents: bigint('wagered_cents', { mode: 'number' }).notNull().default(0),
    /** Locked winnings from bonus tickets belong to the wagering bonus they were won with. */
    parentGrantId: integer('parent_grant_id'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('bonus_grants_reference_uq').on(t.reference),
    index('bonus_grants_parent_idx').on(t.parentGrantId),
    index('bonus_grants_user_idx').on(t.userId, t.status, t.expiresAt),
    check('bonus_grants_amounts', sql`${t.amountCents} > 0 and ${t.remainingCents} >= 0 and ${t.remainingCents} <= ${t.amountCents}`),
  ],
);

export const freeSpinStatus = pgEnum('free_spin_status', ['available', 'used', 'expired', 'cancelled']);

/**
 * Free spins (rounds) for a casino game, e.g. Aviator. They are played through the game provider
 * once it is connected; until then players see them waiting. Winnings go to the bonus account.
 */
export const freeSpins = pgTable(
  'free_spins',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    game: varchar('game', { length: 40 }).notNull().default('aviator'),
    spins: integer('spins').notNull(),
    spinsUsed: integer('spins_used').notNull().default(0),
    /** Bet value of each free spin. */
    spinValueCents: integer('spin_value_cents').notNull(),
    /** The most these spins can win in total (0 = no limit). */
    maxWinCents: bigint('max_win_cents', { mode: 'number' }).notNull().default(0),
    winningsCents: bigint('winnings_cents', { mode: 'number' }).notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: freeSpinStatus('status').notNull().default('available'),
    source: varchar('source', { length: 120 }).notNull(),
    /** Random id from the admin form so a double click never gives twice. */
    requestId: varchar('request_id', { length: 64 }).notNull(),
    createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('free_spins_request_uq').on(t.requestId),
    index('free_spins_user_idx').on(t.userId, t.status),
    check('free_spins_counts', sql`${t.spins} > 0 and ${t.spinsUsed} >= 0 and ${t.spinsUsed} <= ${t.spins} and ${t.spinValueCents} > 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Anti-fraud                                                          */
/* ------------------------------------------------------------------ */

export const fraudAlertStatus = pgEnum('fraud_alert_status', ['open', 'cleared', 'confirmed']);

/**
 * Something suspicious the anti-fraud checks found. `reference` is unique so the same finding is
 * recorded once. `action` is what was done automatically (flag only, freeze or suspend).
 */
export const fraudAlerts = pgTable(
  'fraud_alerts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rule: varchar('rule', { length: 40 }).notNull(),
    action: varchar('action', { length: 10 }).notNull(),
    details: varchar('details', { length: 300 }).notNull(),
    reference: varchar('reference', { length: 120 }).notNull(),
    status: fraudAlertStatus('status').notNull().default('open'),
    reviewedByAdminId: integer('reviewed_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    note: varchar('note', { length: 200 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('fraud_alerts_reference_uq').on(t.reference), index('fraud_alerts_status_idx').on(t.status, t.createdAt), index('fraud_alerts_user_idx').on(t.userId)],
);

/* ------------------------------------------------------------------ */
/* Business finance (owner's own books, apart from player wallets)     */
/* ------------------------------------------------------------------ */

export const businessEntryKind = pgEnum('business_entry_kind', ['investment', 'expense', 'distribution', 'capital_return']);

/**
 * Money the owner puts into the business (investment) and what the business spends (expenses:
 * rent, salaries, data feed, hosting, marketing…). Expenses are taken off the betting profit to
 * give the net profit. Kept apart from the player ledger: no player balance ever changes.
 */
/** Business partners (owner only): who owns what share of the business. */
export const businessPartners = pgTable('business_partners', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  /** Share of the business, basis points (2500 = 25%). */
  ownershipBp: integer('ownership_bp').notNull(),
  note: varchar('note', { length: 300 }),
  active: boolean('active').notNull().default(true),
  /** The partner's BetProStar account: when they log in they see their partner dashboard. */
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'set null' })
    .unique(),
  /** First day they earn a share of the profit. */
  earningsStart: date('earnings_start', { mode: 'string' }),
  /** Last day of their earning period; after it they earn nothing until they subscribe again (null = no end). */
  earningsUntil: date('earnings_until', { mode: 'string' }),
  /** Whether the money they invested can be asked back (agreed when they join). */
  capitalReturnable: boolean('capital_returnable').notNull().default(true),
  /** Most they can earn per day (a month's earnings are capped at this × days in the month); null = no cap. */
  maxDailyEarningsCents: bigint('max_daily_earnings_cents', { mode: 'number' }),
  /** The partnership package they joined, if any. */
  packageId: integer('package_id').references(() => partnerPackages.id, { onDelete: 'set null' }),
  ...timestamps,
});

/**
 * Partnership packages the owner offers (e.g. "Silver: invest $1,000 for 1% of the net profit").
 * People ask to join one from the website; the owner signs an agreement, receives the money outside
 * the site and only then makes them a partner. The site never takes the money itself.
 */
export const partnerPackages = pgTable('partner_packages', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 60 }).notNull(),
  description: varchar('description', { length: 500 }),
  investmentCents: bigint('investment_cents', { mode: 'number' }).notNull(),
  ownershipBp: integer('ownership_bp').notNull(),
  capitalReturnable: boolean('capital_returnable').notNull().default(true),
  maxDailyEarningsCents: bigint('max_daily_earnings_cents', { mode: 'number' }),
  /** How many days the investment earns; then it expires and they subscribe again (null = no end). */
  durationDays: integer('duration_days'),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps,
});

/**
 * A partner's share of one month's real net profit (betting + casino profit − business expenses).
 * Worked out once a month is over; a loss month gives nothing and the loss is carried forward and
 * taken off later profits before the partner earns again.
 */
/**
 * Revenue share, day by day: each finished day a partner earns their percentage of that day's site
 * profit, up to their daily maximum. A day with a loss earns nothing. One row per partner per day.
 */
/** A booked bet slip: picks saved under a short code anyone can load into their slip (prices are refreshed on load). */
export const bookedSlips = pgTable('booked_slips', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 12 }).notNull().unique(),
  /** { selections: SlipSelection[], combos: SlipCombo[] } as the slip had them. */
  slip: jsonb('slip').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  loads: integer('loads').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const partnerDailyEarnings = pgTable(
  'partner_daily_earnings',
  {
    id: serial('id').primaryKey(),
    partnerId: integer('partner_id')
      .notNull()
      .references(() => businessPartners.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    /** The site's profit that day (can be negative). */
    profitCents: bigint('profit_cents', { mode: 'number' }).notNull(),
    shareBp: integer('share_bp').notNull(),
    /** Their share before the daily maximum. */
    shareCents: bigint('share_cents', { mode: 'number' }).notNull(),
    earnedCents: bigint('earned_cents', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('partner_daily_earnings_uq').on(t.partnerId, t.day)],
);

export const partnerEarnings = pgTable(
  'partner_earnings',
  {
    id: serial('id').primaryKey(),
    partnerId: integer('partner_id')
      .notNull()
      .references(() => businessPartners.id, { onDelete: 'cascade' }),
    month: varchar('month', { length: 7 }).notNull(),
    /** The company's net profit that month (can be negative). */
    netProfitCents: bigint('net_profit_cents', { mode: 'number' }).notNull(),
    /** Loss carried in from earlier months and taken off this month's profit. */
    lossBroughtCents: bigint('loss_brought_cents', { mode: 'number' }).notNull().default(0),
    /** Loss still to be made up after this month. */
    lossCarriedCents: bigint('loss_carried_cents', { mode: 'number' }).notNull().default(0),
    ownershipBp: integer('ownership_bp').notNull(),
    /** Days of the month inside their earning period (the share is for those days only). */
    activeDays: integer('active_days').notNull().default(0),
    /** Their share before the daily maximum was applied. */
    shareCents: bigint('share_cents', { mode: 'number' }).notNull().default(0),
    earnedCents: bigint('earned_cents', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('partner_earnings_month_uq').on(t.partnerId, t.month)],
);

export const partnerWithdrawalKind = pgEnum('partner_withdrawal_kind', ['earnings', 'capital']);
export const partnerWithdrawalStatus = pgEnum('partner_withdrawal_status', ['pending', 'paid', 'rejected']);

/** A partner asks to take out earnings or invested money; the owner pays outside the site and marks it paid. */
export const partnerWithdrawals = pgTable(
  'partner_withdrawals',
  {
    id: serial('id').primaryKey(),
    partnerId: integer('partner_id')
      .notNull()
      .references(() => businessPartners.id, { onDelete: 'cascade' }),
    kind: partnerWithdrawalKind('kind').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    status: partnerWithdrawalStatus('status').notNull().default('pending'),
    /** Earliest day it may be paid (invested money: after the notice period). */
    payableOn: date('payable_on', { mode: 'string' }).notNull(),
    note: varchar('note', { length: 300 }),
    rejectReason: varchar('reject_reason', { length: 300 }),
    /** The business entry recorded when it was paid. */
    entryId: integer('entry_id').references(() => businessEntries.id, { onDelete: 'set null' }),
    decidedByAdminId: integer('decided_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('partner_withdrawals_status_idx').on(t.status, t.id), check('partner_withdrawals_amount', sql`${t.amountCents} > 0`)],
);

export const businessEntries = pgTable(
  'business_entries',
  {
    id: serial('id').primaryKey(),
    /** The partner who put in this capital, or was paid this distribution. */
    partnerId: integer('partner_id').references(() => businessPartners.id, { onDelete: 'set null' }),
    kind: businessEntryKind('kind').notNull(),
    category: varchar('category', { length: 40 }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    note: varchar('note', { length: 300 }),
    /** The day the money went in or out (the owner's own date, in the reports time zone). */
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('business_entries_day_idx').on(t.kind, t.occurredOn), check('business_entries_amount', sql`${t.amountCents} > 0`)],
);

/* ------------------------------------------------------------------ */
/* Becoming an agent, and the agent account                            */
/* ------------------------------------------------------------------ */

export const agentApplicationStatus = pgEnum('agent_application_status', ['pending', 'approved', 'rejected']);

/** A player asks to become an agent; staff approve (an agent profile is created) or reject it. */
export const agentApplications = pgTable(
  'agent_applications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: varchar('display_name', { length: 80 }).notNull(),
    /** Why they want to be an agent / where they will find customers. */
    message: varchar('message', { length: 500 }),
    status: agentApplicationStatus('status').notNull().default('pending'),
    rejectReason: varchar('reject_reason', { length: 300 }),
    decidedByAdminId: integer('decided_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('agent_applications_one_pending_uq').on(t.userId).where(sql`${t.status} = 'pending'`), index('agent_applications_status_idx').on(t.status, t.id)],
);

/**
 * Commission an agent moved from their agent account to their main wallet. Commission stays locked
 * in the agent account until the weekly release (Wednesday 12:00); only released money can be moved.
 */
export const agentPayouts = pgTable(
  'agent_payouts',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** The ledger transaction's reference (unique). */
    reference: varchar('reference', { length: 100 }).notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_payouts_agent_idx').on(t.agentId), check('agent_payouts_amount', sql`${t.amountCents} > 0`)],
);

/**
 * Money staff add to (positive) or take off (negative) an agent's locked account. It joins the
 * agent's commission in the locked account and is released with it on Wednesday 12:00.
 */
/**
 * Sign-ups the owner adds to (or takes off) an agent's count by hand, with a reason for the audit
 * log (the agent is not told). They count for the agent's level, dashboard and competitions.
 */
export const agentSignupAdjustments = pgTable(
  'agent_signup_adjustments',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    reason: varchar('reason', { length: 300 }).notNull(),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_signup_adj_agent_idx').on(t.agentId, t.createdAt), check('agent_signup_adj_delta', sql`${t.delta} <> 0`)],
);

export const agentAdjustments = pgTable(
  'agent_adjustments',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Shown to the agent. */
    reason: varchar('reason', { length: 300 }).notNull(),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_adjustments_agent_idx').on(t.agentId, t.createdAt), check('agent_adjustments_amount', sql`${t.amountCents} <> 0`)],
);

/* ------------------------------------------------------------------ */
/* Zoom Football (virtual leagues playing around the clock)            */
/* ------------------------------------------------------------------ */

export const zoomLeagues = pgTable('zoom_leagues', {
  id: serial('id').primaryKey(),
  slug: varchar('slug', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 60 }).notNull(),
  country: varchar('country', { length: 40 }).notNull(),
  /** Leagues take turns in this order. */
  sort: integer('sort').notNull().default(0),
  /** Switched off: no new rounds are scheduled for this league (rounds already scheduled still play). */
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

export const zoomTeams = pgTable(
  'zoom_teams',
  {
    id: serial('id').primaryKey(),
    leagueId: integer('league_id')
      .notNull()
      .references(() => zoomLeagues.id, { onDelete: 'cascade' }),
    /** 0..19: the team's place in the fixture list. */
    position: smallint('position').notNull(),
    name: varchar('name', { length: 60 }).notNull(),
    short: varchar('short', { length: 4 }).notNull(),
    /** 50 (weakest) to 95 (strongest): sets the expected goals, so the odds and results. */
    rating: smallint('rating').notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('zoom_teams_pos_uq').on(t.leagueId, t.position), check('zoom_teams_rating', sql`${t.rating} between 30 and 99`)],
);

/** One round of a league: its 10 matches kick off together and last the same time. */
export const zoomRounds = pgTable(
  'zoom_rounds',
  {
    id: serial('id').primaryKey(),
    /** 'zoom' (Zoom Football) or 'virtual' (Virtual Soccer): same teams, separate competitions. */
    product: varchar('product', { length: 10 }).notNull().default('zoom'),
    leagueId: integer('league_id')
      .notNull()
      .references(() => zoomLeagues.id, { onDelete: 'restrict' }),
    season: integer('season').notNull(),
    /** 1..38 */
    round: smallint('round').notNull(),
    kickoffAt: timestamp('kickoff_at', { withTimezone: true }).notNull(),
    /** Full time (kickoff + both halves + the half-time pause, in real time). */
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    /** Real-time pause between the halves (0 = none). */
    halftimeSeconds: smallint('halftime_seconds').notNull().default(0),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('zoom_rounds_uq').on(t.product, t.leagueId, t.season, t.round), index('zoom_rounds_kickoff_idx').on(t.kickoffAt), index('zoom_rounds_unsettled_idx').on(t.endsAt).where(sql`${t.settledAt} is null`)],
);

/**
 * A match. Its whole result is generated from a secret random seed when the round is scheduled,
 * before anyone can bet, and the row can never be changed or deleted afterwards (a database
 * trigger refuses it). The seed's SHA-256 is shown before kickoff and the seed after full time.
 */
export const zoomMatches = pgTable(
  'zoom_matches',
  {
    id: serial('id').primaryKey(),
    roundId: integer('round_id')
      .notNull()
      .references(() => zoomRounds.id, { onDelete: 'restrict' }),
    homeTeamId: integer('home_team_id')
      .notNull()
      .references(() => zoomTeams.id, { onDelete: 'restrict' }),
    awayTeamId: integer('away_team_id')
      .notNull()
      .references(() => zoomTeams.id, { onDelete: 'restrict' }),
    /** The teams' ratings when the match was scheduled. */
    homeRating: smallint('home_rating').notNull(),
    awayRating: smallint('away_rating').notNull(),
    /** Odds × 1000 for every market and pick, fixed when scheduled. */
    odds: jsonb('odds').notNull(),
    seed: varchar('seed', { length: 64 }).notNull(),
    seedHash: varchar('seed_hash', { length: 64 }).notNull(),
    homeGoals: smallint('home_goals').notNull(),
    awayGoals: smallint('away_goals').notNull(),
    htHome: smallint('ht_home').notNull(),
    htAway: smallint('ht_away').notNull(),
    firstGoal: varchar('first_goal', { length: 4 }).notNull(),
    /** [{ minute, type: goal|yellow|red, side: home|away }] */
    events: jsonb('events').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('zoom_matches_round_idx').on(t.roundId), check('zoom_matches_teams', sql`${t.homeTeamId} <> ${t.awayTeamId}`)],
);

export const zoomBetStatus = pgEnum('zoom_bet_status', ['open', 'won', 'lost']);

export const zoomBets = pgTable(
  'zoom_bets',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    product: varchar('product', { length: 10 }).notNull().default('zoom'),
    stakeCents: bigint('stake_cents', { mode: 'number' }).notNull(),
    totalOddsMilli: bigint('total_odds_milli', { mode: 'number' }).notNull(),
    potentialPayoutCents: bigint('potential_payout_cents', { mode: 'number' }).notNull(),
    payoutCents: bigint('payout_cents', { mode: 'number' }),
    status: zoomBetStatus('status').notNull().default('open'),
    /** From the bet slip, so a double tap never places the bet twice. */
    clientRequestId: varchar('client_request_id', { length: 64 }).notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('zoom_bets_request_uq').on(t.userId, t.clientRequestId), index('zoom_bets_user_idx').on(t.userId, t.id), index('zoom_bets_open_idx').on(t.status).where(sql`${t.status} = 'open'`), check('zoom_bets_stake', sql`${t.stakeCents} > 0`)],
);

export const zoomBetLegs = pgTable(
  'zoom_bet_legs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    betId: bigint('bet_id', { mode: 'number' })
      .notNull()
      .references(() => zoomBets.id, { onDelete: 'cascade' }),
    matchId: integer('match_id')
      .notNull()
      .references(() => zoomMatches.id, { onDelete: 'restrict' }),
    market: varchar('market', { length: 12 }).notNull(),
    pick: varchar('pick', { length: 8 }).notNull(),
    oddsMilli: integer('odds_milli').notNull(),
    /** null until the match is over. */
    won: boolean('won'),
  },
  (t) => [uniqueIndex('zoom_bet_legs_uq').on(t.betId, t.matchId), index('zoom_bet_legs_match_idx').on(t.matchId)],
);

/* ------------------------------------------------------------------ */
/* Loyalty rewards: weekly VIP cashback and daily streak free bets      */
/* ------------------------------------------------------------------ */

/** One VIP cashback per player per week (Monday date, reports time zone). */
export const vipPayouts = pgTable(
  'vip_payouts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    weekStart: date('week_start', { mode: 'string' }).notNull(),
    levelName: varchar('level_name', { length: 40 }).notNull(),
    stakesCents: bigint('stakes_cents', { mode: 'number' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    reward: varchar('reward', { length: 10 }).notNull(),
    freeBetId: integer('free_bet_id').references(() => freeBets.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('vip_payouts_user_week_uq').on(t.userId, t.weekStart), index('vip_payouts_week_idx').on(t.weekStart)],
);

/** One row per player per day they kept their streak going (reports time zone). */
export const streakDays = pgTable(
  'streak_days',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    day: date('day', { mode: 'string' }).notNull(),
    streakDay: integer('streak_day').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    freeBetId: integer('free_bet_id').references(() => freeBets.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('streak_days_user_day_uq').on(t.userId, t.day), index('streak_days_day_idx').on(t.day)],
);


/* ---------------- manual EcoCash deposits ---------------- */

export const manualDepositStatus = pgEnum('manual_deposit_status', ['pending', 'approved', 'rejected']);

/**
 * A deposit the player sent by EcoCash themselves and reported with the SMS. It is credited at once
 * (provisionally, up to the limits in settings) while staff check it. Until it is approved, the money
 * it brought and everything won with it stays locked: it can be bet but not withdrawn.
 */
export const manualDeposits = pgTable(
  'manual_deposits',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** The EcoCash number the money came from (E.164). */
    senderPhone: varchar('sender_phone', { length: 20 }).notNull(),
    /** EcoCash transaction reference, normalised (upper case, no spaces): never accepted twice. */
    reference: varchar('reference', { length: 60 }).notNull(),
    smsText: varchar('sms_text', { length: 1000 }).notNull(),
    /** sha256 of the SMS (normalised): the same SMS is never accepted twice. */
    smsHash: varchar('sms_hash', { length: 64 }).notNull(),
    /** The number the player was told to pay to. */
    receivingNumber: varchar('receiving_number', { length: 20 }).notNull(),
    status: manualDepositStatus('status').notNull().default('pending'),
    /** True when the amount was credited at submission (provisionally). */
    creditedEarly: boolean('credited_early').notNull().default(false),
    /** Still in the player's balance and not withdrawable: unspent deposit + winnings from it. */
    lockedCents: bigint('locked_cents', { mode: 'number' }).notNull().default(0),
    /** Staked from this deposit (and its winnings). */
    spentCents: bigint('spent_cents', { mode: 'number' }).notNull().default(0),
    /** Won (or refunded) on tickets paid from this deposit. */
    winningsCents: bigint('winnings_cents', { mode: 'number' }).notNull().default(0),
    /** Taken back when rejected. */
    reversedCents: bigint('reversed_cents', { mode: 'number' }).notNull().default(0),
    /** Automatic checks of the SMS against what the player typed. */
    checks: jsonb('checks').notNull().default([]),
    clientRequestId: varchar('client_request_id', { length: 64 }).notNull(),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    adminNote: varchar('admin_note', { length: 300 }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('manual_deposits_reference_uq').on(t.reference),
    uniqueIndex('manual_deposits_sms_uq').on(t.smsHash),
    uniqueIndex('manual_deposits_client_request_uq').on(t.userId, t.clientRequestId),
    index('manual_deposits_status_idx').on(t.status, t.createdAt),
    index('manual_deposits_user_idx').on(t.userId, t.status),
    check('manual_deposits_amount_pos', sql`${t.amountCents} > 0`),
  ],
);

/** Which tickets (and Zoom bets) were paid from which unchecked deposit, and what they paid back. */
export const manualDepositAllocations = pgTable(
  'manual_deposit_allocations',
  {
    id: serial('id').primaryKey(),
    depositId: integer('deposit_id')
      .notNull()
      .references(() => manualDeposits.id, { onDelete: 'cascade' }),
    /** "t:<ticket id>" or "z:<zoom bet id>". */
    betKey: varchar('bet_key', { length: 40 }).notNull(),
    /** The whole stake of the bet, and the part paid from this deposit. */
    stakeCents: bigint('stake_cents', { mode: 'number' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Returned to the deposit's locked money from this bet (winnings, refunds, cash outs; less corrections). */
    returnedCents: bigint('returned_cents', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('manual_deposit_alloc_uq').on(t.depositId, t.betKey), index('manual_deposit_alloc_bet_idx').on(t.betKey)],
);

export const partnerEnquiryStatus = pgEnum('partner_enquiry_status', ['new', 'contacted', 'closed']);

/**
 * "Become a partner" requests from the website. Only contact details and a message: no money is
 * taken and nothing is promised; the owner follows up outside the site.
 */
export const partnerEnquiries = pgTable(
  'partner_enquiries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    fullName: varchar('full_name', { length: 100 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    email: varchar('email', { length: 200 }),
    kind: varchar('kind', { length: 20 }).notNull(),
    /** The partnership package they asked for, if any. */
    packageId: integer('package_id').references(() => partnerPackages.id, { onDelete: 'set null' }),
    /** The partner made from this request once the owner approved it. */
    partnerId: integer('partner_id').references(() => businessPartners.id, { onDelete: 'set null' }),
    message: varchar('message', { length: 2000 }).notNull(),
    status: partnerEnquiryStatus('status').notNull().default('new'),
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('partner_enquiries_status_idx').on(t.status, t.id)],
);

export const casinoTxnOperation = pgEnum('casino_txn_operation', ['debit', 'credit', 'rollback']);
export const casinoTxnStatus = pgEnum('casino_txn_status', ['applied', 'refused', 'noop']);

/**
 * Every money call from a casino game provider (HZURA seamless wallet): bets (debit), wins
 * (credit) and refunds (rollback). The provider's transaction id is unique, so a retried call is
 * never applied twice. A rollback that arrives before its bet is kept ("noop") so the late bet is
 * refused.
 */
export const casinoTransactions = pgTable(
  'casino_transactions',
  {
    id: serial('id').primaryKey(),
    provider: varchar('provider', { length: 20 }).notNull().default('hzura'),
    txnId: varchar('txn_id', { length: 128 }).notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    operation: casinoTxnOperation('operation').notNull(),
    reason: varchar('reason', { length: 20 }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    currency: varchar('currency', { length: 8 }).notNull(),
    /** Rollbacks: the bet (debit) they refund. */
    refTxnId: varchar('ref_txn_id', { length: 128 }),
    roundId: varchar('round_id', { length: 128 }),
    gameId: varchar('game_id', { length: 128 }),
    status: casinoTxnStatus('status').notNull(),
    /** Refused bets: why (insufficient_balance, player_blocked, invalid_request). */
    error: varchar('error', { length: 40 }),
    /** A bet refunded by a rollback. */
    rolledBack: boolean('rolled_back').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('casino_txn_provider_txn_uq').on(t.provider, t.txnId),
    index('casino_txn_user_idx').on(t.userId, t.id),
    index('casino_txn_ref_idx').on(t.provider, t.refTxnId),
    index('casino_txn_created_idx').on(t.createdAt),
  ],
);

export const jobApplicationStatus = pgEnum('job_application_status', ['new', 'shortlisted', 'approved', 'rejected']);
export const jobFileKind = pgEnum('job_file_kind', ['cv', 'id', 'passport', 'photo']);

/** "Apply for work at BetProStar": one application per player at a time, reviewed by the owner. */
export const jobApplications = pgTable(
  'job_applications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id),
    position: varchar('position', { length: 20 }).notNull(),
    fullName: varchar('full_name', { length: 120 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    email: varchar('email', { length: 254 }).notNull(),
    province: varchar('province', { length: 40 }).notNull(),
    country: varchar('country', { length: 60 }).notNull(),
    town: varchar('town', { length: 60 }).notNull().default(''),
    salaryBand: varchar('salary_band', { length: 20 }).notNull(),
    experienceLevel: varchar('experience_level', { length: 10 }).notNull(),
    experience: text('experience').notNull(),
    knowsUs: varchar('knows_us', { length: 10 }).notNull(),
    whatsappChannels: integer('whatsapp_channels').notNull().default(0),
    whatsappFollowers: integer('whatsapp_followers'),
    supportPlan: text('support_plan').notNull(),
    status: jobApplicationStatus('status').notNull().default('new'),
    /** Shown to the applicant when rejected. */
    decisionReason: text('decision_reason'),
    /** Private owner notes. */
    staffNote: text('staff_note'),
    decidedBy: integer('decided_by').references(() => adminUsers.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** The staff login made on approval. */
    adminUserId: integer('admin_user_id').references(() => adminUsers.id),
    ip: varchar('ip', { length: 64 }),
    ...timestamps,
  },
  (t) => [index('job_applications_user_idx').on(t.userId), index('job_applications_status_idx').on(t.status, t.createdAt)],
);

/** CV, ID, passport and pictures sent with an application; files live on disk under a random id. */
export const jobApplicationFiles = pgTable(
  'job_application_files',
  {
    id: varchar('id', { length: 32 }).primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id),
    applicationId: integer('application_id').references(() => jobApplications.id),
    kind: jobFileKind('kind').notNull(),
    mime: varchar('mime', { length: 40 }).notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('job_files_user_idx').on(t.userId, t.createdAt), index('job_files_app_idx').on(t.applicationId)],
);

/**
 * Till operators and marketing workers. A player who applies for one of these jobs becomes one at
 * once, with their own referral link; their pay comes from monthly targets set per job type.
 */
export const workers = pgTable(
  'workers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    applicationId: integer('application_id').references(() => jobApplications.id, { onDelete: 'set null' }),
    /** 'till' or 'marketing'. */
    position: varchar('position', { length: 20 }).notNull(),
    displayName: varchar('display_name', { length: 120 }).notNull(),
    /** Used in the referral link: /r/<code> */
    code: varchar('code', { length: 20 }).notNull().unique(),
    active: boolean('active').notNull().default(true),
    ...timestamps,
  },
  (t) => [index('workers_position_idx').on(t.position)],
);

/**
 * What a worker earned for one target in one month (the highest pay level reached). Locked until the
 * first Monday 08:00 after it was worked out, then paid into the worker's main balance once.
 */
export const workerEarnings = pgTable(
  'worker_earnings',
  {
    id: serial('id').primaryKey(),
    workerId: integer('worker_id')
      .notNull()
      .references(() => workers.id, { onDelete: 'cascade' }),
    /** "YYYY-MM" in the reports time zone. */
    month: varchar('month', { length: 7 }).notNull(),
    targetId: varchar('target_id', { length: 40 }).notNull(),
    metric: varchar('metric', { length: 30 }).notNull(),
    value: bigint('value', { mode: 'number' }).notNull(),
    level: integer('level').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Set when paid into the main balance (the ledger reference). */
    releasedAt: timestamp('released_at', { withTimezone: true }),
    reference: varchar('reference', { length: 100 }).unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('worker_earnings_once').on(t.workerId, t.month, t.targetId),
    index('worker_earnings_locked_idx').on(t.releasedAt, t.createdAt),
    check('worker_earnings_amount', sql`${t.amountCents} >= 0`),
  ],
);
