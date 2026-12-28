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
import { AgentAccountService } from './agent-account/agent-account.module';
import { WorkersService } from './workers/workers.module';
import { RewardsService } from './rewards/rewards.module';
import { PartnerInvestmentsService } from './finance/partner-investments.module';
import { ZoomService } from './zoom/zoom.service';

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
  const agentAccounts = app.get(AgentAccountService);
  const workerPay = app.get(WorkersService);
  const zoom = app.get(ZoomService);
  const rewards = app.get(RewardsService);
  const partnerInvestments = app.get(PartnerInvestmentsService);

  const reserved = await db.sql.reserve();
  const [row] = await reserved<{ locked: boolean }[]>`select pg_try_advisory_lock(${LOCK_KEY}) as locked`;
  if (!row?.locked) {
    logger.warn('Another worker is already running; this one will stay idle.');
    reserved.release();
    await new Promise(() => undefined);
    return;
  }
  if (!sync.configured) logger.warn('No API-Football key yet: add it in the admin panel (Keys & integrations). Tickets are still settled meanwhile.');

  // Intervals follow the fetching plan (docs/SPORTS_DATA.md): live data every 30-60 s while matches
  // are on, fixtures every 15 min, pre-match odds every 3 h (next 48 h first), tables hourly, teams
  // and leagues daily. API requests are made only from 02:00 to midnight Zimbabwe time, 15% of the
  // daily quota is never used, and the budget planner pauses any job that gets ahead of its share.
  // Each job: how often it runs, when it first runs after start-up, and its time limit.
  const jobs: { name: SyncJob | 'settle' | 'promotions' | 'competitions' | 'cleanup' | 'payments' | 'bonuses' | 'agent-payouts' | 'zoom' | 'rewards' | 'partner-earnings' | 'worker-months' | 'worker-salaries'; seconds: number; firstAfter: number; timeoutSec?: number; run: () => Promise<unknown> }[] = [
    // Stale, frozen and old matches, old logs and expired sessions.
    // Bonus money and free spins past their expiry are removed.
    // Bonuses expire after a few hours: removed within a minute of their expiry time.
    { name: 'bonuses', seconds: 60, firstAfter: 75, run: () => bonusSvc.expire() },
    // Dischub deposits: ask about pending payments and credit the ones Dischub confirms as paid.
    { name: 'payments', seconds: 15, firstAfter: 20, run: () => paymentsSvc.checkPending() },
    { name: 'cleanup', seconds: 900, firstAfter: 150, timeoutSec: 300, run: () => maintenance.run() },
    // Cashback, Big Friday, free-bet expiry, and agent competition levels.
    { name: 'promotions', seconds: 600, firstAfter: 90, run: () => promos.runScheduled() },
    // Locked agent commission is released into agents' wallets every Wednesday at 12:00 (within a minute).
    { name: 'agent-payouts', seconds: 60, firstAfter: 45, run: () => agentAccounts.releaseDue() },
    // Worker pay: each month's targets are worked out once it ends; locked pay is paid every Monday 08:00.
    { name: 'worker-months', seconds: 600, firstAfter: 50, run: () => workerPay.closeMonths() },
    { name: 'worker-salaries', seconds: 60, firstAfter: 55, run: () => workerPay.releaseDue() },
    // Zoom Football: keep the next rounds scheduled and settle rounds at full time, around the clock.
    { name: 'zoom', seconds: 5, firstAfter: 10, timeoutSec: 60, run: () => zoom.tick() },
    { name: 'rewards', seconds: 300, firstAfter: 60, run: () => rewards.payVipWeek() },
    // Partners' revenue share: each finished day's profit, worked out automatically (hourly check).
    { name: 'partner-earnings', seconds: 3_600, firstAfter: 300, timeoutSec: 1800, run: () => partnerInvestments.runEarnings() },
    { name: 'competitions', seconds: 600, firstAfter: 120, run: () => comps.evaluateAll() },
    // Every country and its leagues, once a day (1 request). Checked hourly so a missing key or a
    // failed try doesn't leave the list empty for a whole day.
    { name: 'leagues', seconds: 3_600, firstAfter: 5, run: () => sync.syncLeaguesIfDue() },
    { name: 'fixtures', seconds: config.SYNC_FIXTURES_MINUTES * 60, firstAfter: 0, run: () => sync.syncFixtures() },
    // Next 48 hours first, then days 2-7.
    { name: 'odds_near', seconds: config.SYNC_ODDS_NEAR_MINUTES * 60, firstAfter: 20, timeoutSec: 1800, run: () => sync.syncOddsNear() },
    { name: 'odds_far', seconds: config.SYNC_ODDS_FAR_MINUTES * 60, firstAfter: 300, timeoutSec: 3000, run: () => sync.syncOddsFar() },
    { name: 'live_scores', seconds: config.SYNC_LIVE_SCORES_SECONDS, firstAfter: 10, run: () => sync.syncLiveScores() },
    { name: 'live_odds', seconds: config.SYNC_LIVE_ODDS_SECONDS, firstAfter: 12, run: () => sync.syncLiveOdds() },
    { name: 'live_details', seconds: config.SYNC_LIVE_DETAILS_SECONDS, firstAfter: 25, run: () => sync.syncLiveDetails() },
    { name: 'results', seconds: config.SYNC_RESULTS_SECONDS, firstAfter: 30, run: () => sync.syncResults() },
    { name: 'standings', seconds: config.SYNC_STANDINGS_MINUTES * 60, firstAfter: 180, timeoutSec: 1800, run: () => sync.syncStandings() },
    // Checked hourly; each league's teams are refreshed once a day.
    // Head to head for matches in the next 48 h (each refreshed once a day).
    { name: 'h2h', seconds: config.SYNC_H2H_MINUTES * 60, firstAfter: 270, timeoutSec: 1800, run: () => sync.syncHeadToHead() },
    { name: 'teams', seconds: 3_600, firstAfter: 240, timeoutSec: 1800, run: () => sync.syncTeams() },
    // Every minute: tickets settle SETTLE_DELAY_MINUTES (5) after the final whistle.
    { name: 'settle', seconds: 60, firstAfter: 45, run: () => betting.settlePending() },
  ];

  let stopping = false;
  const timers: NodeJS.Timeout[] = [];
  const running = new Set<string>();
  let lastProgress = Date.now();
  logger.log(`Request budget: ${config.API_FOOTBALL_DAILY_LIMIT}/day (${sync.budget.reserve} kept in reserve), fetching ${sync.hoursText()} Zimbabwe time, resets ${sync.budget.nextReset().toISOString()} (02:00 CAT)`);
  for (const job of jobs) {
    const tick = async () => {
      if (stopping) return;
      // The later days' odds wait while the next 48 hours are being fetched (those come first).
      if (job.name === 'odds_far' && running.has('odds_near')) {
        timers.push(setTimeout(tick, 5 * 60_000));
        return;
      }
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
      if (!stopping) timers.push(setTimeout(tick, job.seconds * 1000));
    };
    // Stagger start-up so fixtures land before odds are applied.
    timers.push(setTimeout(tick, job.firstAfter * 1000));
  }

  /**
   * Morning start: the moment fetching opens (02:00 Zimbabwe time, when the new day's requests
   * arrive) fixtures are refreshed and the next 48 hours of odds are fetched straight away, then the
   * later days, so early players find prices ready. Also on start-up inside the fetching hours.
   */
  const runOnce = async (name: string) => {
    const job = jobs.find((j) => j.name === name);
    if (!job || running.has(name) || stopping) return;
    running.add(name);
    try {
      const result = await withTimeout(job.run(), (job.timeoutSec ?? 600) * 1000, name);
      logger.log(`${name} (morning start): ${JSON.stringify(result)}`);
    } catch (err) {
      logger.error(`${name} (morning start) failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      running.delete(name);
      lastProgress = Date.now();
    }
  };
  let wasOpen = false;
  timers.push(
    setInterval(() => {
      const open = sync.operating();
      if (open && !wasOpen) {
        logger.log('Fetching hours open: fixtures, then odds for the next 48 hours first, then later days');
        void (async () => {
          await runOnce('fixtures');
          await runOnce('odds_near');
          await runOnce('odds_far');
        })();
      }
      wasOpen = open;
    }, 30_000),
  );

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
