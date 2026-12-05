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
import { API_FOOTBALL_CLIENT, SportsSyncService, type ApiFootballSource } from './sports-sync.service';
import { SecretsService } from '../secrets/secrets.service';
import { MaintenanceService } from './maintenance.service';

@Controller('admin/sync')
@UseGuards(AdminGuard)
export class AdminSyncController {
  constructor(
    @Inject(SportsSyncService) private readonly sync: SportsSyncService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MaintenanceService) private readonly maintenance: MaintenanceService,
  ) {}

  @Get()
  status() {
    return this.sync.status();
  }

  /** "Diagnose" button: a few real requests compared with what the site has (changes nothing). */
  @Post('diagnose/run')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async diagnose(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const report = await this.sync.diagnose();
    await this.audit.record({ adminId: admin.id, action: 'sync.diagnose', details: { requests: report.requests }, ip });
    return report;
  }

  /** "Sync now" button for staff (e.g. right after setting the API key). */
  @Post(':job')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async run(@Param('job') jobParam: string, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const job = parse(z.enum(['leagues', 'fixtures', 'odds_near', 'odds_far', 'live_scores', 'live_odds', 'live_details', 'results', 'standings', 'teams', 'h2h', 'cleanup']), jobParam);
    const runners = {
      leagues: () => this.sync.syncLeagues(),
      fixtures: () => this.sync.syncFixtures(),
      odds_near: () => this.sync.syncOddsNear(),
      odds_far: () => this.sync.syncOddsFar(),
      live_scores: () => this.sync.syncLiveScores(),
      live_odds: () => this.sync.syncLiveOdds(),
      live_details: () => this.sync.syncLiveDetails(),
      standings: () => this.sync.syncStandings(),
      h2h: () => this.sync.syncHeadToHead(),
      teams: () => this.sync.syncTeams(),
      results: () => this.sync.syncResults(),
      cleanup: () => this.maintenance.run(),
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
      // The key can be entered or changed in the admin panel at any time: build the client for the current key.
      provide: API_FOOTBALL_CLIENT,
      inject: [APP_CONFIG, SecretsService],
      useFactory: (c: AppConfig, keys: SecretsService): ApiFootballSource => {
        let cached: { key: string; client: ApiFootballClient } | null = null;
        return {
          current() {
            const key = keys.get('API_FOOTBALL_KEY');
            if (!key) return null;
            if (cached?.key !== key) cached = { key, client: new ApiFootballClient({ key, baseUrl: c.API_FOOTBALL_BASE_URL, maxPerMinute: c.API_FOOTBALL_MAX_PER_MINUTE }) };
            return cached.client;
          },
        };
      },
    },
    SportsSyncService,
    MaintenanceService,
  ],
  exports: [SportsSyncService, API_FOOTBALL_CLIENT, MaintenanceService],
})
export class SportsDataModule {}
