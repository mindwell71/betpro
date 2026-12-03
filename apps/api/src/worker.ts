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
import { PaymentsService } from './payments/payments.service';
import { BonusService } from './wallet/bonus.service';
import { MaintenanceService } from './sports-data/maintenance.service';

const LOCK_KEY = 728_431_901; // arbitrary constant identifying the BetProStar sync worker
/** If no job finishes for this long, the worker exits and Docker starts a fresh one. */
const WATCHDOG_MS = 10 * 60_000;

/** Rejects if a job takes longer than its time limit (the job is then skipped until it finishes). */
function withTimeout<T>(p: Promise<T>, ms: number, name: string): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new Error(`${name} took longer than ${Math.round(ms / 1000)} s`)), ms);
    }),
  ]);
}

async function main() {
  // Background jobs may run longer queries than web requests, but never forever.
  const config = loadConfig({ ...process.env, DB_STATEMENT_TIMEOUT_MS: process.env.WORKER_DB_STATEMENT_TIMEOUT_MS ?? '60000' });
  const logger = new Logger('Worker');
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(config), { logger: ['error', 'warn', 'log'] });
  app.enableShutdownHooks();
  const db = app.get<DbHandle>(DB);
  const sync = app.get(SportsSyncService);
  const betting = app.get(BettingService);
  const promos = app.get(PromotionsService);
  const comps = app.get(CompetitionsService);
  const maintenance = app.get(MaintenanceService);
  const paymentsSvc = app.get(PaymentsService);
  const bonusSvc = app.get(BonusService);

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
  // Each job: how often it runs, when it first runs after start-up, and its time limit.
  const jobs: { name: SyncJob | 'leagues' | 'settle' | 'promotions' | 'competitions' | 'cleanup' | 'payments' | 'bonuses'; seconds: number; firstAfter: number; timeoutSec?: number; run: () => Promise<unknown> }[] = [
    // Stale, frozen and old matches, old logs and expired sessions.
    // Deposits waiting for Paynow: credited as soon as Paynow confirms them as paid.
    { name: 'payments', seconds: 60, firstAfter: 15, timeoutSec: 120, run: () => paymentsSvc.checkPending() },
    // Bonus money and free spins past their expiry are removed.
    { name: 'bonuses', seconds: 600, firstAfter: 75, run: () => bonusSvc.expire() },
    { name: 'cleanup', seconds: 900, firstAfter: 150, timeoutSec: 300, run: () => maintenance.run() },
    // Cashback, Big Friday, free-bet expiry, and agent competition levels.
    { name: 'promotions', seconds: 600, firstAfter: 90, run: () => promos.runScheduled() },
    { name: 'competitions', seconds: 600, firstAfter: 120, run: () => comps.evaluateAll() },
    // Every country and its leagues, once a day (1 request). Checked hourly so a missing key or a
    // failed try doesn't leave the list empty for a whole day.
    { name: 'leagues', seconds: 3_600, firstAfter: 5, run: () => sync.syncLeaguesIfDue() },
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
  const running = new Set<string>();
  let lastProgress = Date.now();
  logger.log(`Request budget: ${config.API_FOOTBALL_DAILY_LIMIT}/day, resets ${sync.budget.nextReset().toISOString()} (02:00 CAT)`);
  for (const job of jobs) {
    const tick = async () => {
      if (stopping) return;
      if (running.has(job.name)) {
        // The previous run is still going (e.g. it timed out but hasn't returned): never overlap.
        logger.warn(`${job.name} is still running; skipping this round`);
      } else {
        running.add(job.name);
        const limit = (job.timeoutSec ?? Math.max(60, Math.min(job.seconds * 4, 600))) * 1000;
        const work = job.run().finally(() => running.delete(job.name));
        try {
          const result = await withTimeout(work, limit, job.name);
          // Fast jobs run every few seconds: only log them when something happened.
          if (job.seconds >= 60) logger.log(`${job.name}: ${JSON.stringify(result)}`);
        } catch (err) {
          logger.error(`${job.name} failed: ${err instanceof Error ? err.message : err}`);
        }
        lastProgress = Date.now();
      }
      // Live jobs speed up when requests would otherwise expire unused at 02:00 CAT.
      const seconds = job.name === 'live_odds' || job.name === 'live_scores' ? sync.budget.boostedInterval(job.name, job.seconds) : job.seconds;
      if (!stopping) timers.push(setTimeout(tick, seconds * 1000));
    };
    // Stagger start-up so fixtures land before odds are applied.
    timers.push(setTimeout(tick, job.firstAfter * 1000));
  }

  // Watchdog: a worker that stops finishing jobs is restarted by Docker (restart: unless-stopped).
  timers.push(
    setInterval(() => {
      if (Date.now() - lastProgress > WATCHDOG_MS) {
        logger.error(`No job has finished for ${WATCHDOG_MS / 60_000} minutes: restarting the worker.`);
        process.exit(1);
      }
    }, 60_000),
  );
  process.on('unhandledRejection', (err) => logger.error(`Unhandled error: ${err instanceof Error ? err.message : err}`));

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
