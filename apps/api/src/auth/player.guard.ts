import { type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { PlayersService, type PlayerIdentity } from './players.service';

type PlayerRequest = FastifyRequest & { player?: PlayerIdentity };

const ALLOW_IN_STAFF_VIEW = 'allowInStaffView';
/** Lets a request that changes something through in a staff ("Log in as player") session, e.g. logging out. */
export const AllowInStaffView = () => SetMetadata(ALLOW_IN_STAFF_VIEW, true);

@Injectable()
export class PlayerGuard implements CanActivate {
  constructor(
    @Inject(PlayersService) private readonly players: PlayersService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PlayerRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const player = token ? await this.players.authenticate(token) : null;
    if (!player) throw new UnauthorizedException('Not signed in');
    // Staff view is look-only: no bets, money movements, messages or account changes as the player.
    if (player.staffView && req.method !== 'GET' && req.method !== 'HEAD' && !this.reflector.getAllAndOverride<boolean>(ALLOW_IN_STAFF_VIEW, [ctx.getHandler(), ctx.getClass()])) {
      throw new ForbiddenException({ message: 'Staff view is look-only: this is not possible while you are viewing a player’s account.', reason: 'staff_view' });
    }
    req.player = player;
    return true;
  }
}

export const CurrentPlayer = createParamDecorator((_: unknown, ctx: ExecutionContext): PlayerIdentity => {
  return ctx.switchToHttp().getRequest<PlayerRequest>().player!;
});
