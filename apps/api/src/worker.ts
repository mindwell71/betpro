/**
 * Background worker: keeps fixtures, odds and results in sync with API-Football and settles
 * tickets. Run exactly one (docker compose service "worker"); a PostgreSQL advisory lock makes
 * sure a second copy stays idle instead of doing the work twice.
 *
 *   node dist/worker.js
 */
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DB } from './db/db.module';
import type { DbHandle } from '@betpro/db';
import { AppModule } from './app.module';
import { loadConfig } from './config';
import { BettingService } from './betting/betting.service';
import { SportsSyncService, type SyncJob } from './sports-data/sports-sync.service';
import { PromotionsService } from './promotions/promotions.service';
import { CompetitionsService } from './agents/competitions.service';

const LOCK_KEY = 728_431_901; // arbitrary constant identifying the BetProStar sync worker

async function main() {
  const config = loadConfig();
  const logger = new Logger('Worker');
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(config), { logger: ['error', 'warn', 'log'] });
  app.enableShutdownHooks();
  const db = app.get<DbHandle>(DB);
  const sync = app.get(SportsSyncService);
  const betting = app.get(BettingService);
  const promos = app.get(PromotionsService);
  const comps = app.get(CompetitionsService);

  const reserved = await db.sql.reserve();
  const [row] = await reserved<{ locked: boolean }[]>`select pg_try_advisory_lock(${LOCK_KEY}) as locked`;
  if (!row?.locked) {
    logger.warn('Another worker is already running; this one will stay idle.');
    reserved.release();
    await new Promise(() => undefined);
    return;
  }
  if (!sync.configured) logger.warn('No API-Football key yet: add it in the admin panel (Keys & integrations). Tickets are still settled meanwhile.');

  // Intervals come from the 75,000-requests/day budget (docs/SPORTS_DATA.md); the budget planner
  // additionally pauses any job that gets ahead of its share before the 02:00 CAT reset.
  const jobs: { name: SyncJob | 'settle' | 'promotions' | 'competitions'; seconds: number; firstAfter: number; run: () => Promise<unknown> }[] = [
    // Cashback, Big Friday, free-bet expiry, and agent competition levels.
    { name: 'promotions', seconds: 600, firstAfter: 90, run: () => promos.runScheduled() },
    { name: 'competitions', seconds: 600, firstAfter: 120, run: () => comps.evaluateAll() },
    { name: 'fixtures', seconds: config.SYNC_FIXTURES_MINUTES * 60, firstAfter: 0, run: () => sync.syncFixtures() },
    { name: 'odds_near', seconds: config.SYNC_ODDS_NEAR_MINUTES * 60, firstAfter: 20, run: () => sync.syncOddsNear() },
    { name: 'odds_far', seconds: config.SYNC_ODDS_FAR_MINUTES * 60, firstAfter: 60, run: () => sync.syncOddsFar() },
    { name: 'live_scores', seconds: config.SYNC_LIVE_SCORES_SECONDS, firstAfter: 10, run: () => sync.syncLiveScores() },
    { name: 'live_odds', seconds: config.SYNC_LIVE_ODDS_SECONDS, firstAfter: 12, run: () => sync.syncLiveOdds() },
    { name: 'results', seconds: config.SYNC_RESULTS_SECONDS, firstAfter: 30, run: () => sync.syncResults() },
    { name: 'settle', seconds: 300, firstAfter: 45, run: () => betting.settlePending() },
  ];

  let stopping = false;
  const timers: NodeJS.Timeout[] = [];
  logger.log(`Request budget: ${config.API_FOOTBALL_DAILY_LIMIT}/day, resets ${sync.budget.nextReset().toISOString()} (02:00 CAT)`);
  for (const job of jobs) {
    const tick = async () => {
      if (stopping) return;
      try {
        const result = await job.run();
        // Fast jobs run every few seconds: only log them when something happened.
        if (job.seconds >= 60) logger.log(`${job.name}: ${JSON.stringify(result)}`);
      } catch (err) {
        logger.error(`${job.name} failed: ${err instanceof Error ? err.message : err}`);
      }
      // Live jobs speed up when requests would otherwise expire unused at 02:00 CAT.
      const seconds = job.name === 'live_odds' || job.name === 'live_scores' ? sync.budget.boostedInterval(job.name, job.seconds) : job.seconds;
      if (!stopping) timers.push(setTimeout(tick, seconds * 1000));
    };
    // Stagger start-up so fixtures land before odds are applied.
    timers.push(setTimeout(tick, job.firstAfter * 1000));
  }

  const shutdown = async () => {
    stopping = true;
    timers.forEach(clearTimeout);
    reserved.release();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  logger.log('Worker started');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
