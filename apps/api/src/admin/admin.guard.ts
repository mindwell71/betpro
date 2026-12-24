import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { sectionForApiPath, staffAllowed } from '@betpro/shared';
import { AdminAuthService, type AdminIdentity, type AdminRole } from './admin-auth.service';

const ROLES_KEY = 'adminRoles';
/** Restrict a route to these roles (default: any signed-in admin, including viewers). */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);

type AdminRequest = FastifyRequest & { admin?: AdminIdentity };

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    @Inject(AdminAuthService) private readonly auth: AdminAuthService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const admin = token ? await this.auth.authenticate(token) : null;
    if (!admin) throw new UnauthorizedException('Not signed in');
    const roles = this.reflector.getAllAndOverride<AdminRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (admin.role === 'staff') {
      // Staff: the owner chose each section (view = read only, manage = change). Owner-only routes
      // and paths that belong to no section are always refused.
      const ownerOnly = roles?.length === 1 && roles[0] === 'owner';
      const need = req.method === 'GET' || req.method === 'HEAD' ? 'view' : 'manage';
      if (ownerOnly || !staffAllowed(admin.permissions, sectionForApiPath(req.url), need)) {
        throw new ForbiddenException(need === 'view' ? 'You do not have access to this section' : 'Your role only lets you view this section');
      }
    } else if (roles && !roles.includes(admin.role)) throw new ForbiddenException('Your role does not allow this action');
    req.admin = admin;
    return true;
  }
}

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminIdentity => {
  return ctx.switchToHttp().getRequest<AdminRequest>().admin!;
});

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest<FastifyRequest>().ip;
});
