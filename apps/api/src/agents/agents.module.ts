import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AdminAgentsController, AdminCompetitionsController, AgentCompetitionsController, AgentController, ReferralsController } from './agents.controller';
import { CompetitionsService } from './competitions.service';
import { AgentsService } from './agents.service';
import { CommissionService } from './commission.service';
import { AgentLevelsService } from './agent-levels.service';

@Module({
  imports: [AuthModule, AdminModule],
  controllers: [ReferralsController, AgentController, AgentCompetitionsController, AdminAgentsController, AdminCompetitionsController],
  providers: [AgentsService, CommissionService, CompetitionsService, AgentLevelsService],
  exports: [AgentsService, CommissionService, CompetitionsService, AgentLevelsService],
})
export class AgentsModule {}
