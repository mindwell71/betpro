import { Module } from '@nestjs/common';
import { AuthController, MeController } from './auth.controller';
import { PlayerGuard } from './player.guard';
import { PlayersService } from './players.service';

@Module({
  controllers: [AuthController, MeController],
  providers: [PlayersService, PlayerGuard],
  exports: [PlayersService, PlayerGuard],
})
export class AuthModule {}
