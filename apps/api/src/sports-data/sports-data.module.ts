import { Controller, Get, HttpCode, Inject, Module, Param, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { BettingModule } from '../betting/betting.module';
import { parse } from '../common/validation';
import { ApiFootballClient } from './api-football.client';
import { API_FOOTBALL_CLIENT, SportsSyncService } from './sports-sync.service';

@Controller('admin/sync')
@UseGuards(AdminGuard)
export class AdminSyncController {
  constructor(
    @Inject(SportsSyncService) private readonly sync: SportsSyncService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  status() {
    return this.sync.status();
  }

  /** "Sync now" button for staff (e.g. right after setting the API key). */
  @Post(':job')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async run(@Param('job') jobParam: string, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const job = parse(z.enum(['fixtures', 'odds_near', 'odds_far', 'live_scores', 'live_odds', 'results']), jobParam);
    const runners = {
      fixtures: () => this.sync.syncFixtures(),
      odds_near: () => this.sync.syncOddsNear(),
      odds_far: () => this.sync.syncOddsFar(),
      live_scores: () => this.sync.syncLiveScores(),
      live_odds: () => this.sync.syncLiveOdds(),
      results: () => this.sync.syncResults(),
    };
    const result = await runners[job]();
    await this.audit.record({ adminId: admin.id, action: 'sync.run', details: { job }, ip });
    return result;
  }
}

@Module({
  imports: [AdminModule, BettingModule],
  controllers: [AdminSyncController],
  providers: [
    {
      provide: API_FOOTBALL_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) =>
        c.API_FOOTBALL_KEY ? new ApiFootballClient({ key: c.API_FOOTBALL_KEY, baseUrl: c.API_FOOTBALL_BASE_URL, maxPerMinute: c.API_FOOTBALL_MAX_PER_MINUTE }) : null,
    },
    SportsSyncService,
  ],
  exports: [SportsSyncService],
})
export class SportsDataModule {}
