import { type CanActivate, type ExecutionContext, Inject, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { PlayersService, type PlayerIdentity } from './players.service';

type PlayerRequest = FastifyRequest & { player?: PlayerIdentity };

@Injectable()
export class PlayerGuard implements CanActivate {
  constructor(@Inject(PlayersService) private readonly players: PlayersService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PlayerRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const player = token ? await this.players.authenticate(token) : null;
    if (!player) throw new UnauthorizedException('Not signed in');
    req.player = player;
    return true;
  }
}

export const CurrentPlayer = createParamDecorator((_: unknown, ctx: ExecutionContext): PlayerIdentity => {
  return ctx.switchToHttp().getRequest<PlayerRequest>().player!;
});
