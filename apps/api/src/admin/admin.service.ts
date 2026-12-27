import { unlink } from 'node:fs/promises';
import { gatewayFeeBp, gatewayFeesCents } from '../finance/gateway-fees';
import path from 'node:path';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  adminAuditLog,
  adminUsers,
  alias,
  and,
  asc,
  competitions,
  count,
  desc,
  eq,
  events,
  ilike,
  markets,
  or,
  selections,
  sports,
  sql,
  teams,
  userSessions,
  users,
  type DbHandle,
  ne,
} from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { AuditService } from './audit.service';

export interface Actor {
  id: number;
  ip: string;
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async stats() {
    const [byStatus, [sportCount], [competitionCount], [openMarkets], [featured], [admins], [players], [newPlayers]] = await Promise.all([
      this.db.select({ status: events.status, n: count() }).from(events).groupBy(events.status),
      this.db.select({ n: count() }).from(sports).where(eq(sports.active, true)),
      this.db.select({ n: count() }).from(competitions).where(eq(competitions.active, true)),
      this.db.select({ n: count() }).from(markets).where(eq(markets.open, true)),
      this.db.select({ n: count() }).from(events).where(and(eq(events.featured, true), or(eq(events.status, 'scheduled'), eq(events.status, 'live')))),
      this.db.select({ n: count() }).from(adminUsers).where(eq(adminUsers.active, true)),
      this.db.select({ n: count() }).from(users).where(eq(users.status, 'active')),
      this.db.select({ n: count() }).from(users).where(and(eq(users.status, 'active'), sql`${users.createdAt} > now() - interval '24 hours'`)),
    ]);
    // Everyone registered (deleted players are removed completely), and those who registered today
    // (from midnight in the reports time zone).
    const tz = this.config.REPORTS_TIMEZONE;
    const [reg] = await this.db.execute<{ total: string; today: string; balance: string }>(sql`
      select
        (select count(*) from users where status <> 'deleted') as total,
        (select count(*) from users where status <> 'deleted' and created_at >= (date_trunc('day', now() at time zone ${tz}) at time zone ${tz})) as today,
        (select coalesce(sum(w.balance_cents), 0) from wallet_accounts w join users u on u.id = w.user_id where w.kind = 'player' and u.status <> 'deleted') as balance`);
    const events_ = Object.fromEntries(byStatus.map((r) => [r.status, Number(r.n)]));
    return {
      events: {
        scheduled: events_.scheduled ?? 0,
        live: events_.live ?? 0,
        finished: events_.finished ?? 0,
        postponed: events_.postponed ?? 0,
        cancelled: events_.cancelled ?? 0,
      },
      featuredEvents: Number(featured!.n),
      activeSports: Number(sportCount!.n),
      activeCompetitions: Number(competitionCount!.n),
      openMarkets: Number(openMarkets!.n),
      activeAdmins: Number(admins!.n),
      players: Number(players!.n),
      newPlayers24h: Number(newPlayers!.n),
      registeredPlayers: Number(reg!.total),
      newPlayersToday: Number(reg!.today),
      playersBalanceCents: Number(reg!.balance),
    };
  }

  /* ---------------- sports ----------------
   * Count subqueries use explicit table aliases: Drizzle renders columns unqualified in
   * single-table selects, which would otherwise bind to the subquery's own table.
   */

  listSports() {
    return this.db
      .select({
        id: sports.id,
        slug: sports.slug,
        name: sports.name,
        icon: sports.icon,
        sortOrder: sports.sortOrder,
        active: sports.active,
        eventCount: sql<number>`(select count(*)::int from events e where e.sport_id = "sports"."id")`,
      })
      .from(sports)
      .orderBy(asc(sports.sortOrder), asc(sports.name));
  }

  async updateSport(id: number, patch: { active?: boolean; sortOrder?: number }, actor: Actor) {
    const [row] = await this.db.update(sports).set(patch).where(eq(sports.id, id)).returning();
    if (!row) throw new NotFoundException('Sport not found');
    await this.audit.record({ adminId: actor.id, action: 'sport.update', entity: 'sport', entityId: id, details: patch, ip: actor.ip });
    return row;
  }

  /* ---------------- competitions ---------------- */

  /** Leagues for the admin Leagues page: search by league or country, top leagues first. */
  async listCompetitions(q: { sportId?: number; search?: string; country?: string; top?: boolean; withMatches?: boolean; page: number; pageSize: number }) {
    const upcoming = sql`(select count(*)::int from events e where e.competition_id = ${competitions.id} and e.status in ('scheduled', 'live'))`;
    const where = and(
      q.sportId ? eq(competitions.sportId, q.sportId) : undefined,
      q.search ? or(ilike(competitions.name, `%${escapeLike(q.search)}%`), ilike(competitions.countryName, `%${escapeLike(q.search)}%`)) : undefined,
      q.country ? (q.country === 'International' ? sql`${competitions.countryName} is null` : eq(competitions.countryName, q.country)) : undefined,
      q.top ? eq(competitions.top, true) : undefined,
      q.withMatches ? sql`${upcoming} > 0` : undefined,
    );
    const [rows, [total], countries] = await Promise.all([
      this.db
        .select({
          id: competitions.id,
          name: competitions.name,
          countryName: competitions.countryName,
          countryFlagUrl: competitions.countryFlagUrl,
          logoUrl: competitions.logoUrl,
          leagueType: competitions.leagueType,
          sportName: sports.name,
          active: competitions.active,
          top: competitions.top,
          topOrder: competitions.topOrder,
          provider: competitions.provider,
          eventCount: sql<number>`${upcoming}`,
        })
        .from(competitions)
        .innerJoin(sports, eq(sports.id, competitions.sportId))
        .where(where)
        .orderBy(sql`${competitions.top} desc`, asc(competitions.topOrder), asc(sports.sortOrder), sql`${competitions.countryName} asc nulls first`, asc(competitions.name))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(competitions).where(where),
      this.db
        .selectDistinct({ name: competitions.countryName })
        .from(competitions)
        .orderBy(sql`${competitions.countryName} asc nulls first`),
    ]);
    return { data: rows, total: Number(total!.n), page: q.page, pageSize: q.pageSize, countries: countries.map((c) => c.name ?? 'International') };
  }

  async updateCompetition(id: number, patch: { active?: boolean; top?: boolean; topOrder?: number }, actor: Actor) {
    const [row] = await this.db.update(competitions).set(patch).where(eq(competitions.id, id)).returning();
    if (!row) throw new NotFoundException('Competition not found');
    await this.audit.record({ adminId: actor.id, action: 'competition.update', entity: 'competition', entityId: id, details: patch, ip: actor.ip });
    return row;
  }

  /* ---------------- events ---------------- */

  async listEvents(q: { status?: string; sportId?: number; search?: string; page: number; pageSize: number }) {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');
    const where = and(
      q.status ? eq(events.status, q.status as 'scheduled') : undefined,
      q.sportId ? eq(events.sportId, q.sportId) : undefined,
      q.search ? or(ilike(home.name, `%${escapeLike(q.search)}%`), ilike(away.name, `%${escapeLike(q.search)}%`), ilike(competitions.name, `%${escapeLike(q.search)}%`)) : undefined,
    );
    const base = this.db
      .select({
        id: events.id,
        startsAt: events.startsAt,
        status: events.status,
        featured: events.featured,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        provider: events.provider,
        sportName: sports.name,
        competitionName: competitions.name,
        homeName: home.name,
        awayName: away.name,
        openMarkets: sql<number>`(select count(*)::int from markets m where m.event_id = "events"."id" and m.open)`,
        totalMarkets: sql<number>`(select count(*)::int from markets m where m.event_id = "events"."id")`,
      })
      .from(events)
      .innerJoin(sports, eq(sports.id, events.sportId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(where);

    const [rows, [total]] = await Promise.all([
      base
        .orderBy(sql`case ${events.status} when 'live' then 0 when 'scheduled' then 1 else 2 end`, asc(events.startsAt), asc(events.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db
        .select({ n: count() })
        .from(events)
        .innerJoin(competitions, eq(competitions.id, events.competitionId))
        .innerJoin(home, eq(home.id, events.homeTeamId))
        .innerJoin(away, eq(away.id, events.awayTeamId))
        .where(where),
    ]);
    return {
      data: rows.map((r) => ({ ...r, startsAt: r.startsAt.toISOString() })),
      total: Number(total!.n),
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async getEvent(id: number) {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');
    const [ev] = await this.db
      .select({
        id: events.id,
        startsAt: events.startsAt,
        status: events.status,
        featured: events.featured,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        provider: events.provider,
        externalId: events.externalId,
        sportName: sports.name,
        competitionName: competitions.name,
        countryName: competitions.countryName,
        homeName: home.name,
        awayName: away.name,
      })
      .from(events)
      .innerJoin(sports, eq(sports.id, events.sportId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(eq(events.id, id));
    if (!ev) throw new NotFoundException('Match not found');

    const rows = await this.db
      .select({
        marketId: markets.id,
        key: markets.key,
        name: markets.name,
        isMain: markets.isMain,
        open: markets.open,
        selectionId: selections.id,
        label: selections.label,
        selectionName: selections.name,
        odds: selections.odds,
        selectionOpen: selections.open,
      })
      .from(markets)
      .leftJoin(selections, eq(selections.marketId, markets.id))
      .where(eq(markets.eventId, id))
      .orderBy(desc(markets.isMain), asc(markets.id), asc(selections.sortOrder), asc(selections.id));

    const byId = new Map<number, { id: number; key: string; name: string; isMain: boolean; open: boolean; selections: { id: number; label: string; name: string; odds: number; open: boolean }[] }>();
    for (const r of rows) {
      let m = byId.get(r.marketId);
      if (!m) {
        m = { id: r.marketId, key: r.key, name: r.name, isMain: r.isMain, open: r.open, selections: [] };
        byId.set(r.marketId, m);
      }
      if (r.selectionId !== null) {
        m.selections.push({ id: r.selectionId, label: r.label!, name: r.selectionName!, odds: Number(r.odds), open: r.selectionOpen! });
      }
    }
    return { ...ev, startsAt: ev.startsAt.toISOString(), markets: [...byId.values()] };
  }

  async updateEvent(id: number, patch: { featured: boolean }, actor: Actor) {
    const [row] = await this.db.update(events).set(patch).where(eq(events.id, id)).returning({ id: events.id, featured: events.featured });
    if (!row) throw new NotFoundException('Match not found');
    await this.audit.record({ adminId: actor.id, action: 'event.update', entity: 'event', entityId: id, details: patch, ip: actor.ip });
    return row;
  }

  /** Suspend or reopen a market. Players can only bet on open markets. */
  async updateMarket(id: number, patch: { open: boolean }, actor: Actor) {
    const [row] = await this.db.update(markets).set(patch).where(eq(markets.id, id)).returning({ id: markets.id, open: markets.open, eventId: markets.eventId });
    if (!row) throw new NotFoundException('Market not found');
    await this.audit.record({ adminId: actor.id, action: patch.open ? 'market.open' : 'market.suspend', entity: 'market', entityId: id, details: { eventId: row.eventId }, ip: actor.ip });
    return row;
  }

  /* ---------------- players ---------------- */

  async listPlayers(q: { search?: string; status?: 'pending' | 'active' | 'suspended' | 'deleted'; page: number; pageSize: number }) {
    const digits = q.search?.replace(/\D/g, '');
    const where = and(
      // Deleted players are removed completely; any left from before are never listed.
      ne(users.status, 'deleted'),
      q.status ? eq(users.status, q.status) : undefined,
      digits ? ilike(users.phone, `%${digits}%`) : undefined,
    );
    const [rows, [total], byStatus] = await Promise.all([
      this.db
        .select({
          id: users.id,
          phone: users.phone,
          fullName: users.fullName,
          countryCode: users.countryCode,
          status: users.status,
          phoneVerifiedAt: users.phoneVerifiedAt,
          lastLoginAt: users.lastLoginAt,
          lockedUntil: users.lockedUntil,
          frozenAt: users.frozenAt,
          frozenReason: users.frozenReason,
          createdAt: users.createdAt,
          balanceCents: sql<number>`(select coalesce(sum(w.balance_cents), 0)::bigint from wallet_accounts w where w.user_id = "users"."id" and w.kind = 'player')`,
          bonusCents: sql<number>`(select coalesce(sum(w.balance_cents), 0)::bigint from wallet_accounts w where w.user_id = "users"."id" and w.kind = 'player_bonus')`,
        })
        .from(users)
        .where(where)
        // Highest balance first (bonus balance breaks ties), then the newest players.
        .orderBy(
          sql`(select coalesce(sum(w.balance_cents), 0) from wallet_accounts w where w.user_id = "users"."id" and w.kind = 'player') desc`,
          sql`(select coalesce(sum(w.balance_cents), 0) from wallet_accounts w where w.user_id = "users"."id" and w.kind = 'player_bonus') desc`,
          desc(users.id),
        )
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(users).where(where),
      this.db.select({ status: users.status, n: count() }).from(users).where(ne(users.status, 'deleted')).groupBy(users.status),
    ]);
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return {
      data: rows.map((r) => ({ ...r, balanceCents: Number(r.balanceCents), bonusCents: Number(r.bonusCents), phoneVerifiedAt: iso(r.phoneVerifiedAt), lastLoginAt: iso(r.lastLoginAt), lockedUntil: iso(r.lockedUntil), frozenAt: iso(r.frozenAt), createdAt: r.createdAt.toISOString() })),
      total: Number(total!.n),
      page: q.page,
      pageSize: q.pageSize,
      counts: Object.fromEntries(byStatus.map((r) => [r.status, Number(r.n)])) as Partial<Record<'pending' | 'active' | 'suspended' | 'deleted', number>>,
    };
  }

  async getPlayer(id: number) {
    const [r] = await this.db
      .select({ id: users.id, phone: users.phone, fullName: users.fullName, countryCode: users.countryCode, status: users.status, phoneVerifiedAt: users.phoneVerifiedAt, lastLoginAt: users.lastLoginAt, lockedUntil: users.lockedUntil, frozenAt: users.frozenAt, frozenReason: users.frozenReason, signupIp: users.signupIp, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, id));
    if (!r) throw new NotFoundException('Player not found');
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    // Money totals for this player: deposits (all ways, after any rejected EcoCash deposit is taken
    // back), withdrawals sent and waiting, and the payment gateway's fee on their gateway deposits.
    const [m] = await this.db.execute<Record<string, string>>(sql`
      select
        (select coalesce(sum(e.amount_cents), 0) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = ${id} and w.kind = 'player' and t.kind = 'deposit') as deposited,
        (select count(*) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = ${id} and w.kind = 'player' and t.kind = 'deposit' and e.amount_cents > 0) as deposit_count,
        (select coalesce(sum(amount_cents), 0) from payments where user_id = ${id} and status = 'paid') as gateway_deposited,
        (select coalesce(sum(coalesce(sent_cents, amount_cents)), 0) from withdrawals where user_id = ${id} and status = 'paid') as withdrawn,
        (select count(*) from withdrawals where user_id = ${id} and status = 'paid') as withdrawal_count,
        (select coalesce(sum(amount_cents), 0) from withdrawals where user_id = ${id} and status = 'pending') as pending_withdrawals,
        (select coalesce(-sum(e.amount_cents), 0) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = ${id} and w.kind = 'player' and t.kind in ('stake', 'refund')) as sports_staked,
        (select coalesce(-sum(e.amount_cents), 0) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = ${id} and w.kind = 'player' and t.kind::text in ('casino_bet', 'casino_refund')) as casino_staked`);
    const bp = await gatewayFeeBp(this.db);
    const num = (k: string) => Number(m?.[k] ?? 0);
    const money = {
      depositedCents: num('deposited'),
      depositCount: num('deposit_count'),
      gatewayDepositedCents: num('gateway_deposited'),
      gatewayFeesCents: await gatewayFeesCents(this.db, bp, { userId: id, tz: this.config.REPORTS_TIMEZONE }),
      gatewayFeeBp: bp,
      withdrawnCents: num('withdrawn'),
      withdrawalCount: num('withdrawal_count'),
      pendingWithdrawalsCents: num('pending_withdrawals'),
      /** Deposits minus the gateway's fee: what actually reached the business. */
      depositedAfterFeesCents: 0,
      /** Staked with their own money, after refunds: sports tickets and casino bets. */
      sportsStakedCents: num('sports_staked'),
      casinoStakedCents: num('casino_staked'),
      totalStakedCents: num('sports_staked') + num('casino_staked'),
      /** Deposited minus withdrawn: what the player has put in, net. */
      netCents: num('deposited') - num('withdrawn'),
    };
    money.depositedAfterFeesCents = money.depositedCents - money.gatewayFeesCents;
    return { ...r, money, phoneVerifiedAt: iso(r.phoneVerifiedAt), lastLoginAt: iso(r.lastLoginAt), lockedUntil: iso(r.lockedUntil), frozenAt: iso(r.frozenAt), createdAt: r.createdAt.toISOString() };
  }

  /**
   * Deletes a player completely (owner only, with a reason), whatever their balance: the account
   * and every record of it (bets, wallet movements, deposits, withdrawals, bonuses, chats…) are
   * removed and no longer appear anywhere. Any money left on the account is removed with it. The
   * audit log keeps a short summary (phone, balances, totals) so the owner knows what was deleted.
   */
  async deletePlayer(id: number, reason: string, actor: Actor) {
    const [summary] = await this.db.execute<Record<string, string | null>>(sql`
      select u.phone, u.full_name,
        (select coalesce(sum(balance_cents), 0) from wallet_accounts where user_id = u.id and kind = 'player') as main,
        (select coalesce(sum(balance_cents), 0) from wallet_accounts where user_id = u.id and kind = 'player_bonus') as bonus,
        (select coalesce(sum(e.amount_cents), 0) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = u.id and w.kind = 'player' and t.kind = 'deposit') as deposited,
        (select coalesce(sum(coalesce(sent_cents, amount_cents)), 0) from withdrawals where user_id = u.id and status = 'paid') as withdrawn,
        (select count(*) from tickets where user_id = u.id) as tickets,
        (select count(*) from tickets where user_id = u.id and status = 'open') as open_tickets,
        (select count(*) from withdrawals where user_id = u.id and status = 'pending') as pending_withdrawals,
        (select count(*) from agents where user_id = u.id) as agent
      from users u where u.id = ${id}`);
    if (!summary) throw new NotFoundException('Player not found');
    // Picture files to remove from disk once the records are gone.
    const chatImages = await this.db.execute<{ id: string }>(sql`
      select i.id from chat_images i join chat_conversations c on c.id = i.conversation_id
      where c.user_a_id = ${id} or c.user_b_id = ${id} or c.support_user_id = ${id} or i.uploader_user_id = ${id}`);
    const jobFiles = await this.db.execute<{ id: string }>(sql`select id from job_application_files where user_id = ${id}`);

    await this.db.execute(sql`select purge_player(${id})`);

    await Promise.all([
      ...chatImages.map((f) => unlink(path.join(path.resolve(this.config.CHAT_UPLOAD_DIR), `${String(f.id)}.webp`)).catch(() => undefined)),
      ...jobFiles.map((f) => unlink(path.join(path.resolve(this.config.JOB_UPLOAD_DIR), String(f.id))).catch(() => undefined)),
    ]);
    const n = (k: string) => Number(summary[k] ?? 0);
    await this.audit.record({
      adminId: actor.id,
      action: 'player.delete',
      entity: 'player',
      entityId: id,
      details: {
        reason,
        phone: summary.phone,
        name: summary.full_name,
        balanceCents: n('main'),
        bonusCents: n('bonus'),
        depositedCents: n('deposited'),
        withdrawnCents: n('withdrawn'),
        tickets: n('tickets'),
        openTickets: n('open_tickets'),
        pendingWithdrawals: n('pending_withdrawals'),
        wasAgent: n('agent') > 0,
      },
      ip: actor.ip,
    });
    return { id, removed: true, balanceCents: n('main') };
  }

  /** Suspend (signs the player out everywhere) or reactivate a verified player. */
  async setPlayerStatus(id: number, status: 'active' | 'suspended', reason: string | undefined, actor: Actor) {
    const [user] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, id));
    if (!user) throw new NotFoundException('Player not found');
    if (user.status === 'pending') throw new BadRequestException('This player has not verified their phone yet');
    await this.db.update(users).set({ status }).where(eq(users.id, id));
    if (status === 'suspended') await this.db.delete(userSessions).where(eq(userSessions.userId, id));
    await this.audit.record({
      adminId: actor.id,
      action: status === 'suspended' ? 'player.suspend' : 'player.reactivate',
      entity: 'player',
      entityId: id,
      details: reason ? { reason } : undefined,
      ip: actor.ip,
    });
    return { id, status };
  }

  /* ---------------- audit ---------------- */

  async listAudit(page: number, pageSize: number) {
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: adminAuditLog.id,
          createdAt: adminAuditLog.createdAt,
          action: adminAuditLog.action,
          entity: adminAuditLog.entity,
          entityId: adminAuditLog.entityId,
          details: adminAuditLog.details,
          ip: adminAuditLog.ip,
          adminEmail: adminUsers.email,
        })
        .from(adminAuditLog)
        .leftJoin(adminUsers, eq(adminUsers.id, adminAuditLog.adminId))
        .orderBy(desc(adminAuditLog.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(adminAuditLog),
    ]);
    return {
      data: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      total: Number(total!.n),
      page,
      pageSize,
    };
  }
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}
