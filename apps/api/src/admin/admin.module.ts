import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminController } from './admin.controller';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';
import { AuditService } from './audit.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminAuthController, AdminController],
  providers: [AdminAuthService, AdminService, AuditService, AdminGuard],
  exports: [AdminAuthService, AuditService, AdminGuard],
})
export class AdminModule {}
