import { Module } from '@nestjs/common';
import { AuthController, MeController } from './auth.controller';
import { CodesService } from './codes.service';
import { PlayerGuard } from './player.guard';
import { PlayersService } from './players.service';

@Module({
  controllers: [AuthController, MeController],
  providers: [PlayersService, CodesService, PlayerGuard],
  exports: [PlayersService, PlayerGuard],
})
export class AuthModule {}
