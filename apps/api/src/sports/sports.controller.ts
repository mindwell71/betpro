import { Controller, Get, Inject, NotFoundException, Param, ParseIntPipe, Query } from '@nestjs/common';
import { z } from 'zod';
import { matchListQuerySchema } from '@betpro/shared';
import { parse } from '../common/validation';
import { SportsService } from './sports.service';

const competitionQuerySchema = z.object({ sport: z.string().regex(/^[a-z0-9-]{1,40}$/).optional() });

@Controller({ version: '1' })
export class SportsController {
  constructor(@Inject(SportsService) private readonly sports: SportsService) {}

  @Get('sports')
  async listSports() {
    return { data: await this.sports.listSports() };
  }

  @Get('competitions')
  async listCompetitions(@Query() query: Record<string, unknown>) {
    const q = parse(competitionQuerySchema, query);
    return { data: await this.sports.listCompetitions(q.sport) };
  }

  @Get('matches/:id')
  async match(@Param('id', ParseIntPipe) id: number) {
    const m = await this.sports.getMatch(id);
    if (!m) throw new NotFoundException('Match not found');
    return m;
  }

  @Get('matches')
  async listMatches(@Query() query: Record<string, unknown>) {
    const q = parse(matchListQuerySchema, query);
    return { data: await this.sports.listMatches(q) };
  }
}
