import { Body, Controller, Get, Inject, Param, ParseIntPipe, Patch, Query, UseGuards } from '@nestjs/common';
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
const featuredPatch = z.object({ featured: z.boolean() });
const openPatch = z.object({ open: z.boolean() });
const playerQuery = z.object({
  search: z.string().trim().max(40).optional().transform((v) => v || undefined),
  status: z.enum(['pending', 'active', 'suspended']).optional(),
  page,
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const playerPatch = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().max(300).optional() });

const WRITE_ROLES = ['owner', 'admin'] as const;

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('stats')
  stats() {
    return this.admin.stats();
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
    const q = parse(z.object({ sportId: id.optional() }), query);
    return { data: await this.admin.listCompetitions(q.sportId) };
  }

  @Patch('competitions/:id')
  @Roles(...WRITE_ROLES)
  updateCompetition(@Param('id', ParseIntPipe) cid: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.admin.updateCompetition(cid, parse(activePatch, body), { id: a.id, ip });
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

  @Get('audit')
  audit(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ page, pageSize: z.coerce.number().int().min(1).max(100).default(50) }), query);
    return this.admin.listAudit(q.page, q.pageSize);
  }
}
