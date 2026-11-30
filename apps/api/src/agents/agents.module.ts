import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AdminAgentsController, AgentController, ReferralsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { CommissionService } from './commission.service';

@Module({
  imports: [AuthModule, AdminModule],
  controllers: [ReferralsController, AgentController, AdminAgentsController],
  providers: [AgentsService, CommissionService],
  exports: [AgentsService, CommissionService],
})
export class AgentsModule {}
