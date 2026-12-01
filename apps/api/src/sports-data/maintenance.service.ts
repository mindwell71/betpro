import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql, syncRuns, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';

/**
 * Housekeeping, run by the worker every 15 minutes (and from the admin dashboard):
 * - stale matches: still "not started" 6 h after kick-off → postponed, markets closed
 *   (the postponed rule then voids their selections);
 * - frozen matches: still "live" 4 h after kick-off → frozen: hidden from the site, markets
 *   closed. If real data arrives later, the next update brings them back;
 * - old matches: finished/cancelled/postponed/frozen and older than OLD_MATCH_DAYS, with no
 *   tickets on them → deleted (with their markets). Matches with tickets are kept as records;
 * - old job logs, expired login sessions and old SMS codes → deleted, so tables don't grow forever.
 */
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger('Maintenance');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run() {
    const [row] = await this.handle.db.insert(syncRuns).values({ job: 'cleanup' }).returning({ id: syncRuns.id });
    try {
      const summary = await this.work();
      await this.handle.db.update(syncRuns).set({ finishedAt: new Date(), ok: true, requests: 0, summary }).where(eq(syncRuns.id, row!.id));
      if (summary.staleMatches || summary.frozenMatches || summary.deletedMatches) this.logger.log(`cleanup: ${JSON.stringify(summary)}`);
      return summary;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.handle.db.update(syncRuns).set({ finishedAt: new Date(), ok: false, error: message.slice(0, 500) }).where(eq(syncRuns.id, row!.id));
      throw err;
    }
  }

  private async work() {
    const sqlc = this.handle.sql;
    const stale = await sqlc<{ id: number }[]>`
      update events set status = 'postponed', updated_at = now()
      where status = 'scheduled' and starts_at < now() - interval '6 hours'
      returning id`;
    const frozen = await sqlc<{ id: number }[]>`
      update events set provider_status = 'FROZEN', updated_at = now()
      where status = 'live' and provider_status is distinct from 'FROZEN' and starts_at < now() - interval '4 hours'
      returning id`;
    const closeIds = [...stale, ...frozen].map((r) => r.id);
    if (closeIds.length) await sqlc`update markets set open = false where event_id = any(${closeIds}::int[]) and open`;

    // In batches, so a big first clean-up never locks the tables for long.
    let deleted = 0;
    for (;;) {
      const batch = await sqlc<{ id: number }[]>`
        delete from events where id in (
          select e.id from events e
          where (e.status in ('finished', 'cancelled', 'postponed') or e.provider_status = 'FROZEN')
            and e.starts_at < now() - make_interval(days => ${this.config.OLD_MATCH_DAYS})
            and not exists (select 1 from ticket_selections ts where ts.event_id = e.id)
          limit 500
        ) returning id`;
      deleted += batch.length;
      if (batch.length < 500) break;
    }
    const logs = await sqlc`delete from sync_runs where started_at < now() - interval '7 days'`;
    const sessions = await sqlc`delete from user_sessions where expires_at < now() - interval '1 day'`;
    const adminSessions = await sqlc`delete from admin_sessions where expires_at < now() - interval '1 day'`;
    const codes = await sqlc`delete from phone_codes where created_at < now() - interval '2 days'`;
    return {
      staleMatches: stale.length,
      frozenMatches: frozen.length,
      deletedMatches: deleted,
      deletedLogs: logs.count,
      deletedSessions: sessions.count + adminSessions.count,
      deletedCodes: codes.count,
    };
  }
}
