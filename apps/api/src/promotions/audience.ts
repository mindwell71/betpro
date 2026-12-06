import { sql } from '@betpro/db';
import type { Audience, AudienceCondition } from '@betpro/shared';

type SQL = ReturnType<typeof sql>;

/**
 * Turns a promotion's "who can get it" conditions into one SQL condition on the `users` row
 * (referred to as "users"), so the same rules decide a single claim and a "give to all" run.
 * All conditions must hold; an empty list matches every customer.
 */
const since = (days: number | undefined, column: SQL) => (days ? sql` and ${column} >= now() - make_interval(days => ${days})` : sql``);

/** Real-money deposits credited to the player's main wallet. */
const deposits = (days?: number) => sql`(
  select coalesce(sum(e.amount_cents), 0) from ledger_transactions t
  join ledger_entries e on e.transaction_id = t.id
  join wallet_accounts a on a.id = e.account_id
  where t.kind = 'deposit' and a.user_id = "users"."id" and a.kind = 'player' and e.amount_cents > 0${since(days, sql`t.created_at`)})`;

/** Cash tickets (no free bets, no bonus tickets, not void). */
const cashTickets = (select: SQL, days?: number, extra: SQL = sql``) => sql`(
  select ${select} from tickets tk
  where tk.user_id = "users"."id" and tk.free_bet_id is null and not tk.bonus_stake and tk.status <> 'void'${extra}${since(days, sql`tk.placed_at`)})`;

function condition(c: AudienceCondition): SQL {
  switch (c.kind) {
    case 'registered_within':
      return sql`"users"."created_at" >= now() - make_interval(days => ${c.days})`;
    case 'registered_before':
      return sql`"users"."created_at" < now() - make_interval(days => ${c.days})`;
    case 'deposited':
      return sql`${deposits(c.days)} >= ${c.minCents}`;
    case 'no_deposit':
      return sql`${deposits()} = 0`;
    case 'tickets':
      return sql`${cashTickets(sql`count(*)`, c.days)} >= ${c.min}`;
    case 'stakes':
      return sql`${cashTickets(sql`coalesce(sum(tk.stake_cents), 0)`, c.days)} >= ${c.minCents}`;
    case 'net_loss':
      return sql`${cashTickets(sql`coalesce(sum(tk.stake_cents - coalesce(tk.payout_cents, 0)), 0)`, c.days, sql` and tk.status in ('won', 'lost', 'cashed_out')`)} >= ${c.minCents}`;
    case 'inactive':
      return sql`not exists (select 1 from tickets tk where tk.user_id = "users"."id" and tk.placed_at >= now() - make_interval(days => ${c.days}))`;
    case 'agent_customer':
      return sql`"users"."referred_by_agent_id" is not null`;
    case 'no_agent':
      return sql`"users"."referred_by_agent_id" is null`;
    case 'country':
      return sql`"users"."country_code" in (${sql.join(
        c.codes.map((x) => sql`${x}`),
        sql`, `,
      )})`;
  }
}

export function audienceSql(a: Audience | undefined): SQL {
  if (!a || a.length === 0) return sql`true`;
  return sql.join(
    a.map((c) => sql`(${condition(c)})`),
    sql` and `,
  );
}
