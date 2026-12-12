import { RewardsModule } from '../rewards/rewards.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AgentsModule } from '../agents/agents.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminTicketsController, AgentCustomerTicketsController, BettingInfoController, TicketsController } from './betting.controller';
import { BettingService } from './betting.service';
import { CashoutService } from './cashout.service';

@Module({
  imports: [AuthModule, AdminModule, AgentsModule, WalletModule, RewardsModule],
  controllers: [BettingInfoController, TicketsController, AgentCustomerTicketsController, AdminTicketsController],
  providers: [BettingService, CashoutService],
  exports: [BettingService, CashoutService],
})
export class BettingModule {}
