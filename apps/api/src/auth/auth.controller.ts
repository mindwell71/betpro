import { Body, Controller, Get, Headers, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config';
import { z } from 'zod';
import { playerPasswordProblem } from '@betpro/shared';
import { parse } from '../common/validation';
import { ClientIp } from '../admin/admin.guard';
import { PlayersService, type PlayerIdentity, type SessionResult } from './players.service';
import { AllowInStaffView, CurrentPlayer, PlayerGuard } from './player.guard';

const phone = z.string().trim().min(4).max(40);
const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional();
const newPassword = z.string().max(128).superRefine((v, ctx) => {
  const problem = playerPasswordProblem(v);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});

/** Letters (any language), spaces, apostrophes, dots and hyphens; inner spaces collapsed. */
export const fullNameSchema = z
  .string({ required_error: 'Enter your full name' })
  .trim()
  .min(2, 'Enter your full name')
  .max(80, 'Name is too long')
  .regex(/^[\p{L}\p{M}' .-]+$/u, 'Use letters, spaces, apostrophes and hyphens only')
  .transform((v) => v.replace(/\s+/g, ' '));

const registerSchema = z.object({
  fullName: fullNameSchema,
  phone,
  country,
  password: newPassword,
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must confirm you are 18 or older and accept the terms' }) }),
  // An unknown or malformed code is simply ignored: it must never block a sign-up.
  referralCode: z.string().trim().max(20).regex(/^[A-Za-z0-9]*$/).optional().catch(undefined),
});
const loginSchema = z.object({ phone, country, password: z.string().min(1).max(128) });

const session = (s: SessionResult) => ({ token: s.token, expiresAt: s.expiresAt.toISOString(), player: s.player });

@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    @Inject(PlayersService) private readonly players: PlayersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Lets the sign-up form show only the countries the operator accepts. */
  @Get('config')
  config_() {
    return { allowedCountries: this.config.ALLOWED_PHONE_COUNTRIES, defaultCountry: this.config.DEFAULT_PHONE_COUNTRY ?? null };
  }

  @Post('register')
  @HttpCode(201)
  async register(@Body() body: unknown, @ClientIp() ip: string, @Headers('user-agent') ua?: string) {
    const v = parse(registerSchema, body);
    return session(await this.players.register(v.phone, v.country, v.password, v.fullName, ip, v.referralCode || undefined, ua));
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @ClientIp() ip: string, @Headers('user-agent') ua?: string) {
    const v = parse(loginSchema, body);
    return session(await this.players.login(v.phone, v.country, v.password, ip, ua));
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(PlayerGuard)
  @AllowInStaffView()
  async logout(@CurrentPlayer() p: PlayerIdentity) {
    await this.players.logout(p.sessionId);
  }
}

@Controller({ path: 'me', version: '1' })
@UseGuards(PlayerGuard)
export class MeController {
  constructor(@Inject(PlayersService) private readonly players: PlayersService) {}

  @Get()
  async me(@CurrentPlayer() p: PlayerIdentity) {
    const profile = await this.players.profile(p.id);
    return { id: p.id, phone: p.phone, countryCode: p.countryCode, status: p.status, createdAt: p.createdAt.toISOString(), staffView: p.staffView, ...profile };
  }
}
