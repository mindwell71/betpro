import { type DynamicModule, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from './config';
import { DbModule } from './db/db.module';
import { HealthController } from './health/health.controller';
import { SportsModule } from './sports/sports.module';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { AgentsModule } from './agents/agents.module';
import { AgentAccountModule } from './agent-account/agent-account.module';
import { RewardsModule } from './rewards/rewards.module';
import { ManualDepositsModule } from './manual-deposits/manual-deposits.module';
import { WalletModule } from './wallet/wallet.module';
import { BettingModule } from './betting/betting.module';
import { SportsDataModule } from './sports-data/sports-data.module';
import { PromotionsModule } from './promotions/promotions.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { FinanceModule } from './finance/finance.module';
import { PartnerInvestmentsModule } from './finance/partner-investments.module';
import { PartnersModule } from './partners/partners.module';
import { JobsModule } from './jobs/jobs.module';
import { WorkersModule } from './workers/workers.module';
import { CasinoModule } from './casino/casino.module';
import { AviatorModule } from './aviator/aviator.module';
import { ZoomModule } from './zoom/zoom.module';
import { SettingsModule } from './settings/settings.module';
import { SecretsModule } from './secrets/secrets.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ChatModule } from './chat/chat.module';
import { PaymentsModule } from './payments/payments.module';
import { FraudModule } from './fraud/fraud.module';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        { module: ConfigModule, global: true, providers: [{ provide: APP_CONFIG, useValue: config }], exports: [APP_CONFIG] },
        DbModule,
        SettingsModule,
        SecretsModule,
        NotificationsModule,
        FraudModule,
        SportsModule,
        AdminModule,
        AuthModule,
        AgentsModule,
        AgentAccountModule,
        RewardsModule,
        ManualDepositsModule,
        WalletModule,
        BettingModule,
        SportsDataModule,
        PromotionsModule,
        AnalyticsModule,
        FinanceModule,
        PartnerInvestmentsModule,
        PartnersModule,
        JobsModule,
        WorkersModule,
        CasinoModule,
        AviatorModule,
        ZoomModule,
        ChatModule,
        PaymentsModule,
      ],
      controllers: [HealthController],
    };
  }
}

@Module({})
class ConfigModule {}
