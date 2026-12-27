import { BadRequestException, Body, Controller, Get, Headers, HttpCode, HttpException, Inject, Module, Param, Post, Put, Query, Req, Res, UseGuards, type RawBodyRequest, NotFoundException, ParseIntPipe } from '@nestjs/common';
import { RewardsModule } from '../rewards/rewards.module';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PERIOD_PRESETS, PeriodError, resolvePeriod } from '@betpro/shared';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { WalletModule } from '../wallet/wallet.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { CasinoService, HZURA_FETCH, COLLECTIONS } from './casino.service';
import { HzuraError } from './hzura.client';

const gamesQuery = z.object({
  provider: z.string().trim().max(100).optional(),
  category: z.string().trim().max(60).optional(),
  search: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).max(500).optional(),
  device: z.enum(['desktop', 'mobile']).optional(),
});
const launchBody = z.object({ device: z.enum(['desktop', 'mobile']).default('mobile') });
const gameId = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);

/** HZURA's errors as players should see them (never the raw provider text for config problems). */
function playerError(err: unknown): never {
  if (err instanceof HzuraError) {
    const own = ['login', 'not_active', 'frozen', 'not_configured', 'launch_unavailable', 'launch_failed', 'not_found'];
    const status = err.code === 'login' ? 401 : err.code === 'not_active' || err.code === 'frozen' ? 403 : err.code === 'not_configured' ? 503 : err.code === 'not_found' ? 404 : 502;
    throw new HttpException({ message: err.code && own.includes(err.code) ? err.message : 'This game could not be opened. Please try again later.', reason: err.code ?? 'casino_error' }, status);
  }
  throw err;
}

@Controller({ path: 'casino', version: '1' })
export class CasinoController {
  constructor(
    @Inject(CasinoService) private readonly casino: CasinoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get returnUrl() {
    return `${(this.config.PUBLIC_SITE_URL ?? 'https://betprostar.com').replace(/\/$/, '')}/casino`;
  }

  @Get('status')
  status() {
    return this.casino.status();
  }

  @Get('providers')
  async providers() {
    return this.casino.providers().catch(playerError);
  }

  /** Real wins of the last 24 hours for the lobby's winners strip (masked numbers). */
  @Get('recent-wins')
  recentWins() {
    return this.casino.recentWins();
  }

  /** The player's own casino bets, one row per game round. */
  @Get('history')
  @UseGuards(PlayerGuard)
  history(@CurrentPlayer() p: PlayerIdentity, @Query() q: Record<string, unknown>) {
    const v = parse(z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }), q);
    return this.casino.history(p.id, v.page, v.pageSize);
  }

  /** Aviator Studio's Aviator, for the Aviator button (null when it is not available). */
  @Get('aviator')
  async aviator() {
    return { game: await this.casino.aviator() };
  }

  /** Lobby collections shown first: crash & flying games, fast games. */
  @Get('collections/:key')
  async collection(@Param('key') key: string, @Query('device') device?: string) {
    if (!Object.hasOwn(COLLECTIONS, key)) throw new NotFoundException();
    const k = key as keyof typeof COLLECTIONS;
    const games = await this.casino.collection(k, device === 'mobile' || device === 'desktop' ? device : undefined).catch(playerError);
    return { key, label: COLLECTIONS[k].label, games };
  }

  /** The game behind a site button: aviator or navigator (null when it is not available). */
  @Get('featured/:key')
  async featured(@Param('key') key: string) {
    if (key !== 'aviator' && key !== 'navigator') throw new NotFoundException();
    return { game: await this.casino.featured(key) };
  }

  @Get('games')
  async games(@Query() q: unknown) {
    return this.casino.games(parse(gamesQuery, q)).catch(playerError);
  }

  /** Demo play: anyone, no money. */
  @Post('games/:id/demo')
  @HttpCode(200)
  async demo(@Param('id') id: string, @Body() body: unknown) {
    const v = parse(launchBody, body ?? {});
    return this.casino.launch(parse(gameId, id), { mode: 'demo', device: v.device, userId: null, returnUrl: this.returnUrl }).catch(playerError);
  }

  /** Real money: bets and wins go through the player's main balance (seamless wallet). */
  @Post('games/:id/play')
  @HttpCode(200)
  @UseGuards(PlayerGuard)
  async play(@Param('id') id: string, @Body() body: unknown, @CurrentPlayer() p: PlayerIdentity) {
    const v = parse(launchBody, body ?? {});
    return this.casino.launch(parse(gameId, id), { mode: 'real', device: v.device, userId: p.id, returnUrl: this.returnUrl }).catch(playerError);
  }
}

/**
 * HZURA seamless wallet: HZURA calls this one address for every balance check, bet, win and refund.
 * Each call is signed (X-Hzura-Timestamp, X-Hzura-Signature); unsigned or late calls are refused.
 * Not under /api/v1, so maintenance mode never blocks wins and refunds.
 */
@Controller('casino/hzura')
export class HzuraWalletController {
  constructor(@Inject(CasinoService) private readonly casino: CasinoService) {}

  @Post('wallet')
  async wallet(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Res() reply: FastifyReply,
    @Headers('x-hzura-timestamp') ts: string | undefined,
    @Headers('x-hzura-signature') sig: string | undefined,
  ) {
    if (!this.casino.verifySignature(req.rawBody, ts, sig)) {
      return reply.status(401).send({ error: 'invalid_request', message: 'Bad or missing signature' });
    }
    try {
      const a = await this.casino.walletCall(req.body);
      return reply.status(a.status).send(a.body);
    } catch {
      // No answer: HZURA retries the same transaction (never a refusal for wins and refunds).
      return reply.status(500).send({ error: 'server_error', message: 'Try again' });
    }
  }
}

const periodQuery = z.object({ period: z.enum(PERIOD_PRESETS).default('today'), from: z.string().optional(), to: z.string().optional() });

@Controller('admin/casino')
@UseGuards(AdminGuard)
export class AdminCasinoController {
  constructor(
    @Inject(CasinoService) private readonly casino: CasinoService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  report() {
    return this.casino.report();
  }

  /** One player's casino bets (for the admin player page). */
  @Get('players/:id/history')
  playerHistory(@Param('id', ParseIntPipe) id: number, @Query() q: Record<string, unknown>) {
    const v = parse(z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }), q);
    return this.casino.history(id, v.page, v.pageSize);
  }

  @Get('limits')
  limits() {
    return this.casino.limits();
  }

  /** The biggest bet allowed on Aviator; 0 = no limit. */
  @Put('limits')
  async setLimits(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ aviatorMaxBetCents: z.number().int().min(0).max(100_000_000) }), body);
    const r = await this.casino.setLimits(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'casino.limits', entity: 'settings', entityId: 0, details: v, ip });
    return r;
  }

  /** The casino dashboard for a period (today, yesterday, this month, this year, all time, custom). */
  @Get('dashboard')
  dashboard(@Query() q: Record<string, unknown>) {
    const v = parse(periodQuery, q);
    let p;
    try {
      p = resolvePeriod({ preset: v.period, from: v.from, to: v.to }, this.config.REPORTS_TIMEZONE);
    } catch (err) {
      if (err instanceof PeriodError) throw new BadRequestException({ message: err.message, reason: 'invalid_period' });
      throw err;
    }
    return this.casino
      .dashboard(p.from, p.to, this.config.REPORTS_TIMEZONE)
      .then((d) => ({ ...d, period: { preset: p.preset, fromDate: p.fromDate, toDate: p.toDate, timeZone: this.config.REPORTS_TIMEZONE } }));
  }

  @Post('test')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async test(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.casino.test();
    await this.audit.record({ adminId: admin.id, action: 'casino.test', entity: 'settings', entityId: 'hzura', details: { ok: r.ok }, ip });
    return r;
  }
}

@Module({
  imports: [AdminModule, AuthModule, WalletModule, RewardsModule],
  controllers: [CasinoController, HzuraWalletController, AdminCasinoController],
  providers: [CasinoService, { provide: HZURA_FETCH, useValue: (...a: Parameters<typeof fetch>) => fetch(...a) }],
  exports: [CasinoService],
})
export class CasinoModule {}
