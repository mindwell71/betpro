import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { playerPasswordProblem, staffAllowed } from '@betpro/shared';
import { PlayersService } from '../auth/players.service';
import { AuditService } from './audit.service';
import { z } from 'zod';
import { parse } from '../common/validation';
import type { AdminIdentity } from './admin-auth.service';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from './admin.guard';
import { AdminService } from './admin.service';

const id = z.coerce.number().int().positive().max(2_147_483_647);
const page = z.coerce.number().int().min(1).max(10_000).default(1);

const eventQuery = z.object({
  status: z.enum(['scheduled', 'live', 'finished', 'postponed', 'cancelled']).optional(),
  sportId: id.optional(),
  search: z.string().trim().max(80).optional().transform((v) => v || undefined),
  page,
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const sportPatch = z
  .object({ active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(1000).optional() })
  .refine((v) => v.active !== undefined || v.sortOrder !== undefined, 'Nothing to update');
const activePatch = z.object({ active: z.boolean() });
const competitionPatch = z
  .object({ active: z.boolean().optional(), top: z.boolean().optional(), topOrder: z.number().int().min(0).max(999).optional() })
  .refine((p) => Object.keys(p).length > 0, 'Nothing to change');
const featuredPatch = z.object({ featured: z.boolean() });
const openPatch = z.object({ open: z.boolean() });
const playerQuery = z.object({
  search: z.string().trim().max(40).optional().transform((v) => v || undefined),
  status: z.enum(['pending', 'active', 'suspended', 'deleted']).optional(),
  page,
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const playerPatch = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().max(300).optional() });

const profilePatch = z
  .object({
    fullName: z.string().trim().min(2, 'Enter the full name').max(100).regex(/^[\p{L}][\p{L} .'-]*$/u, 'Use letters only').optional(),
    phone: z.string().trim().min(4).max(40).optional(),
  })
  .refine((v) => v.fullName !== undefined || v.phone !== undefined, 'Nothing to update');
const passwordBody = z.object({
  /** Empty: a temporary password is made and shown once. */
  password: z
    .string()
    .max(128)
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || playerPasswordProblem(v) === null, (v) => ({ message: playerPasswordProblem(v ?? '') ?? 'Invalid password' })),
});

const WRITE_ROLES = ['owner', 'admin'] as const;

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(PlayersService) private readonly playerAccounts: PlayersService,
    @Inject(AuditService) private readonly auditLog: AuditService,
  ) {}

  /**
   * Dashboard figures. Staff only get the parts of the Dashboard the owner ticked for them;
   * the rest is left out here, not only hidden on the page.
   */
  @Get('stats')
  async stats(@CurrentAdmin() a: AdminIdentity) {
    const s = await this.admin.stats();
    if (a.role !== 'staff') return s;
    const has = (k: string) => staffAllowed(a.permissions, k, 'view');
    const zero = { scheduled: 0, live: 0, finished: 0, postponed: 0, cancelled: 0 };
    return {
      ...s,
      ...(has('dash_players') ? {} : { players: 0, newPlayers24h: 0, registeredPlayers: 0, newPlayersToday: 0, playersBalanceCents: 0 }),
      ...(has('dash_matches') ? {} : { events: zero, featuredEvents: 0, activeSports: 0, activeCompetitions: 0, openMarkets: 0 }),
      ...(has('dash_activity') ? {} : { activeAdmins: 0 }),
    };
  }

  /** Dashboard: the latest staff actions (for staff given "System & recent activity"). */
  @Get('dash-activity')
  async dashActivity() {
    return { data: (await this.admin.listAudit(1, 6)).data };
  }

  @Get('sports')
  async sports() {
    return { data: await this.admin.listSports() };
  }

  @Patch('sports/:id')
  @Roles(...WRITE_ROLES)
  updateSport(@Param('id', ParseIntPipe) sportId: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.admin.updateSport(sportId, parse(sportPatch, body), { id: a.id, ip });
  }

  @Get('competitions')
  async competitions(@Query() query: Record<string, unknown>) {
    const q = parse(
      z.object({
        sportId: id.optional(),
        search: z.string().trim().max(80).optional(),
        country: z.string().trim().max(80).optional(),
        top: z.enum(['1']).optional(),
        withMatches: z.enum(['1']).optional(),
        page: z.coerce.number().int().min(1).max(10_000).default(1),
        pageSize: z.coerce.number().int().min(1).max(200).default(50),
      }),
      query,
    );
    return this.admin.listCompetitions({ ...q, top: q.top === '1', withMatches: q.withMatches === '1' });
  }

  @Patch('competitions/:id')
  @Roles(...WRITE_ROLES)
  updateCompetition(@Param('id', ParseIntPipe) cid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.admin.updateCompetition(cid, parse(competitionPatch, body), { id: a.id, ip });
  }

  @Get('events')
  events(@Query() query: Record<string, unknown>) {
    return this.admin.listEvents(parse(eventQuery, query));
  }

  @Get('events/:id')
  event(@Param('id', ParseIntPipe) eid: number) {
    return this.admin.getEvent(eid);
  }

  @Patch('events/:id')
  @Roles(...WRITE_ROLES)
  updateEvent(@Param('id', ParseIntPipe) eid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.admin.updateEvent(eid, parse(featuredPatch, body), { id: a.id, ip });
  }

  @Patch('markets/:id')
  @Roles(...WRITE_ROLES)
  updateMarket(@Param('id', ParseIntPipe) mid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.admin.updateMarket(mid, parse(openPatch, body), { id: a.id, ip });
  }

  @Get('players')
  players(@Query() query: Record<string, unknown>) {
    return this.admin.listPlayers(parse(playerQuery, query));
  }

  @Get('players/:id')
  player(@Param('id', ParseIntPipe) pid: number) {
    return this.admin.getPlayer(pid);
  }

  @Patch('players/:id')
  @Roles(...WRITE_ROLES)
  updatePlayer(@Param('id', ParseIntPipe) pid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(playerPatch, body);
    return this.admin.setPlayerStatus(pid, v.status, v.reason, { id: a.id, ip });
  }

  /**
   * Delete a player (owner only): type DELETE to confirm and give a reason. Their name and phone
   * are removed; betting and payment records are kept. See AdminService.deletePlayer.
   */
  @Post('players/:id/delete')
  @HttpCode(200)
  @Roles('owner')
  deletePlayer(@Param('id', ParseIntPipe) pid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ confirm: z.literal('DELETE', { errorMap: () => ({ message: 'Type DELETE to confirm' }) }), reason: z.string().trim().min(5, 'Say why (at least 5 characters)').max(200) }), body);
    return this.admin.deletePlayer(pid, v.reason, { id: a.id, ip });
  }

  /** Correct a player's name or the phone number they log in with (e.g. they changed number). */
  @Patch('players/:id/profile')
  @Roles(...WRITE_ROLES)
  async updateProfile(@Param('id', ParseIntPipe) pid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.playerAccounts.staffUpdateProfile(pid, parse(profilePatch, body));
    if (Object.keys(r.changes).length) await this.auditLog.record({ adminId: a.id, action: 'player.profile', entity: 'player', entityId: pid, details: { from: r.before, to: r.changes }, ip });
    return { changed: Object.keys(r.changes) };
  }

  /** A new password for a player who forgot theirs (or a temporary one, shown once). Signs them out everywhere. */
  @Post('players/:id/password')
  @HttpCode(200)
  @Roles(...WRITE_ROLES)
  async setPassword(@Param('id', ParseIntPipe) pid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(passwordBody, body ?? {});
    const r = await this.playerAccounts.staffSetPassword(pid, v.password ?? null);
    await this.auditLog.record({ adminId: a.id, action: 'player.password_reset', entity: 'player', entityId: pid, details: { temporary: r.temporaryPassword !== null }, ip });
    return r;
  }

  /** "Log in as player": a 30-minute, look-only session to see exactly what the player sees. */
  @Post('players/:id/staff-session')
  @HttpCode(200)
  @Roles(...WRITE_ROLES)
  async staffSession(@Param('id', ParseIntPipe) pid: number, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    const s = await this.playerAccounts.createStaffSession(pid, a.id, ip);
    await this.auditLog.record({ adminId: a.id, action: 'player.staff_view', entity: 'player', entityId: pid, ip });
    return { token: s.token, expiresAt: s.expiresAt.toISOString() };
  }

  @Get('audit')
  audit(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ page, pageSize: z.coerce.number().int().min(1).max(100).default(50) }), query);
    return this.admin.listAudit(q.page, q.pageSize);
  }
}
