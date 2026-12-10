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
} from '@betpro/db';
import { DB } from '../db/db.module';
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
        })
        .from(users)
        .where(where)
        .orderBy(desc(users.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(users).where(where),
      this.db.select({ status: users.status, n: count() }).from(users).groupBy(users.status),
    ]);
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return {
      data: rows.map((r) => ({ ...r, phoneVerifiedAt: iso(r.phoneVerifiedAt), lastLoginAt: iso(r.lastLoginAt), lockedUntil: iso(r.lockedUntil), frozenAt: iso(r.frozenAt), createdAt: r.createdAt.toISOString() })),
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
    return { ...r, phoneVerifiedAt: iso(r.phoneVerifiedAt), lastLoginAt: iso(r.lastLoginAt), lockedUntil: iso(r.lockedUntil), frozenAt: iso(r.frozenAt), createdAt: r.createdAt.toISOString() };
  }

  /**
   * Deletes a player account (owner only, with a reason). The balance must be $0 and nothing may be
   * waiting (open tickets, pending withdrawals). A player with no history at all is removed
   * completely; otherwise the account is closed for good and their name and phone number are
   * removed, while their betting and payment records are kept (accounts and the law need them).
   */
  async deletePlayer(id: number, reason: string, actor: Actor) {
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, id));
    if (!u) throw new NotFoundException('Player not found');
    if (u.status === 'deleted') throw new ConflictException({ message: 'This player was already deleted', reason: 'already_deleted' });
    const [money] = await this.db.execute<{ main: string; bonus: string; open: string; withdrawals: string; agent: string }>(sql`
      select
        (select coalesce(sum(balance_cents), 0) from wallet_accounts where user_id = ${id} and kind = 'player') as main,
        (select coalesce(sum(balance_cents), 0) from wallet_accounts where user_id = ${id} and kind = 'player_bonus') as bonus,
        (select count(*) from tickets where user_id = ${id} and status = 'open') + (select count(*) from zoom_bets where user_id = ${id} and status = 'open') as open,
        (select count(*) from withdrawals where user_id = ${id} and status = 'pending') as withdrawals,
        (select count(*) from agents where user_id = ${id} and status = 'active') as agent`);
    if (Number(money!.main) !== 0) throw new ConflictException({ message: `The player's balance is $${(Number(money!.main) / 100).toFixed(2)}: bring it to $0 first (pay it out or adjust it).`, reason: 'balance_not_zero' });
    if (Number(money!.bonus) !== 0) throw new ConflictException({ message: 'The bonus account is not empty: cancel the bonus first.', reason: 'bonus_not_zero' });
    if (Number(money!.open) > 0) throw new ConflictException({ message: 'The player has open tickets: wait until they are settled, or void them first.', reason: 'open_tickets' });
    if (Number(money!.withdrawals) > 0) throw new ConflictException({ message: 'A withdrawal is waiting: approve or reject it first.', reason: 'pending_withdrawal' });
    if (Number(money!.agent) > 0) throw new ConflictException({ message: 'This player is an active agent: stop the agent account first.', reason: 'active_agent' });

    // No history at all: removed completely. If anything is linked to it (tickets, payments…), the
    // database refuses, and the account is closed and anonymised instead.
    let removed = false;
    try {
      await this.db.transaction(async (tx) => {
        await tx.delete(userSessions).where(eq(userSessions.userId, id));
        await tx.execute(sql`delete from notifications where user_id = ${id}`);
        await tx.execute(sql`delete from push_subscriptions where user_id = ${id}`);
        await tx.execute(sql`delete from wallet_accounts w where w.user_id = ${id} and not exists (select 1 from ledger_entries e where e.account_id = w.id)`);
        await tx.delete(users).where(eq(users.id, id));
      });
      removed = true;
    } catch {
      removed = false;
    }
    if (!removed) {
      await this.db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({
            status: 'deleted',
            deletedAt: new Date(),
            phone: `deleted-${id}`.slice(0, 20),
            fullName: null,
            // Can never be used to log in.
            passwordHash: `deleted$${crypto.randomUUID()}`,
            signupIp: null,
            lockedUntil: null,
          })
          .where(eq(users.id, id));
        await tx.delete(userSessions).where(eq(userSessions.userId, id));
        await tx.execute(sql`delete from push_subscriptions where user_id = ${id}`);
      });
    }
    await this.audit.record({ adminId: actor.id, action: removed ? 'player.delete' : 'player.delete_anonymise', entity: 'player', entityId: id, details: { reason }, ip: actor.ip });
    return { id, removed, anonymised: !removed };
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
