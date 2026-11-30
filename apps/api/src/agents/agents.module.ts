import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AdminAgentsController, AgentController, ReferralsController } from './agents.controller';
import { AgentsService } from './agents.service';

@Module({
  imports: [AuthModule, AdminModule],
  controllers: [ReferralsController, AgentController, AdminAgentsController],
  providers: [AgentsService],
  exports: [AgentsService],
})
export class AgentsModule {}
