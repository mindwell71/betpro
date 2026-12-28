import { Module } from '@nestjs/common';
import { AdminTransactionsController } from './transactions.controller';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AgentsModule } from '../agents/agents.module';
import { AdminWalletController, WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { BonusService } from './bonus.service';
import { AdminBonusController, PlayerBonusController } from './bonus.controller';

@Module({
  imports: [AuthModule, AdminModule, AgentsModule],
  controllers: [WalletController, AdminWalletController, PlayerBonusController, AdminBonusController, AdminTransactionsController],
  providers: [WalletService, BonusService],
  exports: [WalletService, BonusService],
})
export class WalletModule {}
