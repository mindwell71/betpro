import { Controller, Get, HttpCode, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';

@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  @Get()
  @HttpCode(200)
  async check(@Res({ passthrough: true }) reply: FastifyReply) {
    let db: 'up' | 'down' = 'up';
    try {
      await this.handle.sql`select 1`;
    } catch {
      db = 'down';
    }
    if (db === 'down') reply.status(503);
    return { status: db === 'up' ? 'ok' : 'degraded', db, time: new Date().toISOString() };
  }
}
