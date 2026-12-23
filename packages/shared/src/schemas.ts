import { z } from 'zod';

/** Contracts shared by the API (response shapes) and the web app (runtime validation). */

export const eventStatusSchema = z.enum(['scheduled', 'live', 'finished', 'postponed', 'cancelled']);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const sportSchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  name: z.string(),
  icon: z.string(),
  sortOrder: z.number().int(),
  eventCount: z.number().int().nonnegative(),
  /** Matches in play now. */
  liveCount: z.number().int().nonnegative().default(0),
  /** Matches starting within the next 3 hours. */
  soonCount: z.number().int().nonnegative().default(0),
});
export type Sport = z.infer<typeof sportSchema>;

export const competitionSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  sportSlug: z.string(),
  countryCode: z.string().nullable(),
  countryName: z.string().nullable(),
  logoUrl: z.string().nullable().optional(),
  countryFlagUrl: z.string().nullable().optional(),
  /** Staff marked it a top league (its matches go to "Top matches"). */
  top: z.boolean().optional(),
  eventCount: z.number().int().nonnegative(),
});
export type Competition = z.infer<typeof competitionSchema>;

export const selectionSchema = z.object({
  id: z.number().int(),
  /** Short label shown on the button, e.g. "1", "X", "2". */
  label: z.string(),
  name: z.string(),
  /** Decimal odds, e.g. 2.3 */
  odds: z.number().positive(),
  /** Live only: shown with a padlock and can't be bet on until it unlocks (suspended or prices not current). */
  locked: z.boolean().optional(),
});
export type Selection = z.infer<typeof selectionSchema>;

export const marketSchema = z.object({
  id: z.number().int(),
  key: z.string(),
  name: z.string(),
  selections: z.array(selectionSchema),
});
export type Market = z.infer<typeof marketSchema>;

export const teamSchema = z.object({
  name: z.string(),
  logoUrl: z.string().nullable(),
});

export const matchSummarySchema = z.object({
  id: z.number().int(),
  sport: z.object({ slug: z.string(), name: z.string(), icon: z.string() }),
  competition: z.object({ id: z.number().int(), name: z.string(), countryName: z.string().nullable() }),
  home: teamSchema,
  away: teamSchema,
  startsAt: z.string(),
  status: eventStatusSchema,
  score: z.object({ home: z.number().int(), away: z.number().int() }).nullable(),
  featured: z.boolean(),
  /** Minute of play while live. */
  minute: z.number().int().nullable().optional(),
  /** The headline market (1X2 / match winner), if one is open. */
  mainMarket: marketSchema.nullable(),
  /** Number of additional open markets beyond the headline one. */
  extraMarkets: z.number().int().nonnegative(),
});
export type MatchSummary = z.infer<typeof matchSummarySchema>;

/** One match with every market that can still be bet on (decided live markets are left out). */
const comboCellSchema = z.object({
  label: z.string(),
  odds: z.number(),
  legs: z.array(z.object({ selectionId: z.number().int(), marketKey: z.string(), marketName: z.string(), label: z.string(), selectionName: z.string(), odds: z.number() })),
});
/** Ready-made COMBINED tables (before kick-off), e.g. "Result + Goals". */
export const comboTableSchema = z.object({
  key: z.string(),
  title: z.string(),
  lineColumn: z.boolean(),
  rows: z.array(z.object({ line: z.string().nullable(), cells: z.array(comboCellSchema.nullable()) })),
});

export const matchDetailSchema = matchSummarySchema.omit({ mainMarket: true, extraMarkets: true }).extend({
  markets: z.array(marketSchema),
  combinedTables: z.array(comboTableSchema).optional(),
  /** Live: every price is locked right now (feed paused, or live betting switched off). */
  locked: z.boolean(),
  /** Match information: goals, cards and substitutions, statistics, the league table and the stadium. */
  info: z
    .object({
      events: z.array(
        z.object({
          minute: z.number(),
          extra: z.number().optional(),
          side: z.enum(['home', 'away']),
          type: z.enum(['goal', 'own_goal', 'penalty', 'missed_penalty', 'yellow', 'red', 'sub', 'var']),
          player: z.string().optional(),
          assist: z.string().optional(),
          detail: z.string().optional(),
        }),
      ),
      stats: z.array(z.object({ type: z.string(), home: z.string(), away: z.string() })),
      table: z
        .object({
          name: z.string(),
          rows: z.array(
            z.object({
              rank: z.number(),
              teamId: z.string(),
              team: z.string(),
              logo: z.string().optional(),
              played: z.number(),
              won: z.number(),
              drawn: z.number(),
              lost: z.number(),
              gf: z.number(),
              ga: z.number(),
              gd: z.number(),
              points: z.number(),
              form: z.string().optional(),
            }),
          ),
        })
        .nullable(),
      /** Provider ids of the two teams (to highlight them in the table). */
      teamIds: z.array(z.string()),
      venue: z.string().nullable(),
      /** Earlier meetings of the two teams, newest first. */
      headToHead: z
        .array(z.object({ date: z.string(), home: z.string(), away: z.string(), homeGoals: z.number(), awayGoals: z.number(), league: z.string().optional() }))
        .default([]),
      /** Each team's latest results, newest first. */
      form: z
        .object({
          home: z.array(z.object({ date: z.string(), opponent: z.string(), venue: z.enum(['H', 'A']), goalsFor: z.number(), goalsAgainst: z.number(), result: z.enum(['W', 'D', 'L']) })),
          away: z.array(z.object({ date: z.string(), opponent: z.string(), venue: z.enum(['H', 'A']), goalsFor: z.number(), goalsAgainst: z.number(), result: z.enum(['W', 'D', 'L']) })),
        })
        .default({ home: [], away: [] }),
    })
    .optional(),
});
export type MatchDetail = z.infer<typeof matchDetailSchema>;

/** Markets players can switch the match list to. */
export const LIST_MARKETS = ['1x2', 'over_under_2_5', 'double_chance', 'btts'] as const;
export type ListMarket = (typeof LIST_MARKETS)[number];

export const matchListQuerySchema = z.object({
  sport: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  status: z.enum(['live', 'upcoming']).optional(),
  featured: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  competitionId: z.coerce.number().int().positive().optional(),
  /** Several leagues at once ("1,7,42"), as ticked in the countries list (at most 50). */
  competitions: z
    .string()
    .regex(/^\d{1,9}(,\d{1,9}){0,49}$/)
    .transform((v) => [...new Set(v.split(',').map(Number))])
    .optional(),
  /** Kick-off day, Zimbabwe time: 0 = today, 1 = tomorrow … 6. */
  day: z.coerce.number().int().min(0).max(6).optional(),
  /** "time" (default): live first, then soonest kick-off. "league": grouped by league, top leagues first. */
  sort: z.enum(['time', 'league']).optional(),
  /** Team, league or country name (part of it). */
  q: z.string().trim().min(2).max(60).optional(),
  /** Market shown in the list instead of the match result (the quick market buttons). */
  market: z.enum(LIST_MARKETS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(30),
  /** Skip this many ("Show more"). */
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type MatchListQuery = z.infer<typeof matchListQuerySchema>;

export const listResponse = <T extends z.ZodTypeAny>(item: T) => z.object({ data: z.array(item) });

/* ---------- player accounts ---------- */

export const playerSchema = z.object({
  id: z.number().int(),
  phone: z.string(),
  countryCode: z.string(),
  status: z.enum(['pending', 'active', 'suspended']),
  createdAt: z.string(),
});
export type Player = z.infer<typeof playerSchema>;
