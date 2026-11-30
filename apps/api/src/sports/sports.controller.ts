import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';
import { z } from 'zod';
import { matchListQuerySchema } from '@betpro/shared';
import { SportsService } from './sports.service';

const competitionQuerySchema = z.object({ sport: z.string().regex(/^[a-z0-9-]{1,40}$/).optional() });

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      message: 'Invalid query parameters',
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}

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

  @Get('matches')
  async listMatches(@Query() query: Record<string, unknown>) {
    const q = parse(matchListQuerySchema, query);
    return { data: await this.sports.listMatches(q) };
  }
}
