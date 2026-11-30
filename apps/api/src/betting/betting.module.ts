import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AgentsModule } from '../agents/agents.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminHouseCommissionController, AdminTicketsController, AgentCustomerTicketsController, BettingInfoController, TicketsController } from './betting.controller';
import { BettingService } from './betting.service';

@Module({
  imports: [AuthModule, AdminModule, AgentsModule, WalletModule],
  controllers: [BettingInfoController, TicketsController, AgentCustomerTicketsController, AdminTicketsController, AdminHouseCommissionController],
  providers: [BettingService],
  exports: [BettingService],
})
export class BettingModule {}
