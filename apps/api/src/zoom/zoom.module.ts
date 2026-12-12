import { RewardsModule } from '../rewards/rewards.module';
import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Module, Param, ParseIntPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PERIOD_PRESETS, PeriodError, resolvePeriod } from '@betpro/shared';
import { parse } from '../common/validation';
import { APP_CONFIG, type AppConfig } from '../config';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { WalletModule } from '../wallet/wallet.module';
import { AgentsModule } from '../agents/agents.module';
import { FraudModule } from '../fraud/fraud.module';
import { ZoomService, type ZoomProduct } from './zoom.service';

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(20);

/** Live rounds, next rounds with odds, results and tables, for everyone. One set of routes per product. */
function publicController(product: ZoomProduct, path: string) {
  @Controller({ path, version: '1' })
  class PublicController {
    constructor(@Inject(ZoomService) readonly zoom: ZoomService) {}

    @Get()
    overview() {
      return this.zoom.overview(new Date(), product);
    }

    @Get('leagues/:slug')
    league(@Param('slug') slug: string) {
      if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new BadRequestException({ message: 'League not found', reason: 'not_found' });
      return this.zoom.league(slug, new Date(), product);
    }

    @Get('matches/:id')
    match(@Param('id', ParseIntPipe) id: number) {
      return this.zoom.match(id, new Date(), product);
    }
  }
  return PublicController;
}

const betSchema = z.object({
  legs: z.array(z.object({ matchId: z.number().int().positive(), market: z.string().min(2).max(12), pick: z.string().min(1).max(8) })).min(1).max(30),
  stakeCents: z.number().int().positive().max(100_000_000),
  clientRequestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
});

function playerController(product: ZoomProduct, path: string) {
  @Controller({ path: `${path}/bets`, version: '1' })
  @UseGuards(PlayerGuard)
  class PlayerController {
    constructor(@Inject(ZoomService) readonly zoom: ZoomService) {}

    @Post()
    place(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
      return this.zoom.placeBet(p.id, parse(betSchema, body), new Date(), product);
    }

    @Get()
    mine(@CurrentPlayer() p: PlayerIdentity, @Query() q: Record<string, unknown>) {
      const v = parse(z.object({ page, pageSize }), q);
      return this.zoom.myBets(p.id, v.page, v.pageSize, product);
    }
  }
  return PlayerController;
}

const settingsSchema = z
  .object({
    enabled: z.boolean(),
    matchSeconds: z.number().int().min(30).max(1800),
    halftimeSeconds: z.number().int().min(0).max(600),
    breakSeconds: z.number().int().min(10).max(1800),
    marginBp: z.number().int().min(0).max(3000),
    closeSeconds: z.number().int().min(0).max(300),
    roundsAhead: z.number().int().min(1).max(20),
    maxLegs: z.number().int().min(1).max(30),
  })
  .partial();

/**
 * Zoom Football for staff. Settings, names and ratings affect rounds scheduled from then on only;
 * no endpoint can change or delete a scheduled match or show a result before full time.
 */
function adminController(product: ZoomProduct, path: string) {
@Controller(`admin/${path}`)
@UseGuards(AdminGuard)
class AdminController {
  constructor(
    @Inject(ZoomService) private readonly zoom: ZoomService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  overview() {
    return this.zoom.adminOverview(product);
  }

  @Put('settings')
  @Roles('owner', 'admin')
  async settings(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(settingsSchema, body);
    const r = await this.zoom.saveConfig(v, admin.id, product);
    await this.audit.record({ adminId: admin.id, action: `${product}.settings`, details: v, ip });
    return r;
  }

  @Patch('leagues/:id')
  @Roles('owner', 'admin')
  async league(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ name: z.string().trim().min(2).max(60), active: z.boolean() }).partial(), body);
    const r = await this.zoom.updateLeague(id, v, admin.id, product);
    await this.audit.record({ adminId: admin.id, action: `${product}.league`, entity: 'zoom_league', entityId: id, details: v, ip });
    return r;
  }

  @Patch('teams/:id')
  @Roles('owner', 'admin')
  async team(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ name: z.string().trim().min(2).max(60), short: z.string().trim().min(2).max(4).transform((s) => s.toUpperCase()), rating: z.number().int().min(30).max(99) }).partial(), body);
    const r = await this.zoom.updateTeam(id, v);
    await this.audit.record({ adminId: admin.id, action: 'zoom.team', entity: 'zoom_team', entityId: id, details: v, ip });
    return r;
  }

  @Get('rounds')
  rounds(@Query() q: Record<string, unknown>) {
    const v = parse(z.object({ status: z.enum(['upcoming', 'live', 'finished']).default('upcoming'), page, pageSize }), q);
    return this.zoom.adminRounds(v.status, v.page, v.pageSize, new Date(), product);
  }

  @Get('bets')
  bets(@Query() q: Record<string, unknown>) {
    const v = parse(z.object({ status: z.enum(['open', 'won', 'lost']).optional(), userId: z.coerce.number().int().positive().optional(), page, pageSize }), q);
    return this.zoom.adminBets({ status: v.status, userId: v.userId }, v.page, v.pageSize, product);
  }

  @Get('report')
  report(@Query() q: Record<string, unknown>) {
    const v = parse(z.object({ period: z.enum(PERIOD_PRESETS).default('today'), from: z.string().optional(), to: z.string().optional() }), q);
    let p;
    try {
      p = resolvePeriod({ preset: v.period, from: v.from, to: v.to }, this.config.REPORTS_TIMEZONE);
    } catch (err) {
      if (err instanceof PeriodError) throw new BadRequestException({ message: err.message, reason: 'invalid_period' });
      throw err;
    }
    return this.zoom.report(p.from, p.to, product).then((r) => ({ ...r, period: { preset: p.preset, fromDate: p.fromDate, toDate: p.toDate } }));
  }

  /** Schedule ahead and settle now (the worker does this every few seconds). */
  @Post('tick')
  @HttpCode(200)
  @Roles('owner', 'admin')
  tick() {
    return this.zoom.tick();
  }
}
return AdminController;
}

@Module({
  imports: [AdminModule, AuthModule, WalletModule, AgentsModule, FraudModule, RewardsModule],
  // Zoom Football at /zoom, Virtual Soccer at /virtual: same teams, separate competitions.
  controllers: [
    publicController('zoom', 'zoom'),
    playerController('zoom', 'zoom'),
    adminController('zoom', 'zoom'),
    publicController('virtual', 'virtual'),
    playerController('virtual', 'virtual'),
    adminController('virtual', 'virtual'),
  ],
  providers: [ZoomService],
  exports: [ZoomService],
})
export class ZoomModule {}
