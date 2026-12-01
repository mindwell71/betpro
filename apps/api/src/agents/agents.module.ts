import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AdminAgentsController, AdminCompetitionsController, AgentCompetitionsController, AgentController, ReferralsController } from './agents.controller';
import { CompetitionsService } from './competitions.service';
import { AgentsService } from './agents.service';
import { CommissionService } from './commission.service';

@Module({
  imports: [AuthModule, AdminModule],
  controllers: [ReferralsController, AgentController, AgentCompetitionsController, AdminAgentsController, AdminCompetitionsController],
  providers: [AgentsService, CommissionService, CompetitionsService],
  exports: [AgentsService, CommissionService, CompetitionsService],
})
export class AgentsModule {}
