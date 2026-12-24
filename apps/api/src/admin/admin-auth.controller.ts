import { Body, Controller, Get, Headers, HttpCode, Inject, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { parse } from '../common/validation';
import { AdminAuthService, type AdminIdentity } from './admin-auth.service';
import { AdminGuard, ClientIp, CurrentAdmin } from './admin.guard';
import { passwordProblem } from '../common/password';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().max(200) })
  .superRefine((v, ctx) => {
    const problem = passwordProblem(v.newPassword);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['newPassword'], message: problem });
  });

const LOGIN_MESSAGES = {
  invalid: 'Wrong email or password',
  locked: 'Too many failed attempts. This account is locked for 15 minutes.',
  throttled: 'Too many failed attempts from your network. Try again later.',
} as const;

@Controller('admin')
export class AdminAuthController {
  constructor(@Inject(AdminAuthService) private readonly auth: AdminAuthService) {}

  @Post('auth/login')
  @HttpCode(200)
  async login(@Body() body: unknown, @ClientIp() ip: string, @Headers('user-agent') ua?: string) {
    const { email, password } = parse(loginSchema, body);
    const result = await this.auth.login(email, password, ip, ua);
    if (!result.ok) throw new UnauthorizedException({ message: LOGIN_MESSAGES[result.reason], reason: result.reason });
    return { token: result.token, expiresAt: result.expiresAt.toISOString(), admin: result.admin };
  }

  @Post('auth/logout')
  @HttpCode(204)
  @UseGuards(AdminGuard)
  async logout(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    await this.auth.logout(admin.sessionId, admin.id, ip);
  }

  @Get('me')
  @UseGuards(AdminGuard)
  me(@CurrentAdmin() admin: AdminIdentity) {
    return { id: admin.id, email: admin.email, role: admin.role, permissions: admin.role === 'staff' ? (admin.permissions ?? {}) : null };
  }

  @Post('me/password')
  @HttpCode(204)
  @UseGuards(AdminGuard)
  async changePassword(@CurrentAdmin() admin: AdminIdentity, @Body() body: unknown, @ClientIp() ip: string) {
    const v = parse(changePasswordSchema, body);
    if (!(await this.auth.changePassword(admin, v.currentPassword, v.newPassword, ip))) {
      throw new UnauthorizedException({ message: 'Current password is wrong' });
    }
  }
}
