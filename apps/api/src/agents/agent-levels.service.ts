import { Inject, Injectable } from '@nestjs/common';
import { appSettings, eq, sql, type DbHandle } from '@betpro/db';
import { agentLevelIndex, DEFAULT_AGENT_LEVELS, type AgentLevels, type CommissionPlan } from '@betpro/shared';
import { DB } from '../db/db.module';

const KEY = 'agent_levels';
/** Settings are re-read at most this often (commission is computed on every ticket). */
const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 5_000;

/**
 * Agent commission levels by sign-ups (set by staff). When switched on, each agent earns the rates
 * of the highest level their sign-ups have unlocked, instead of their own plan.
 */
@Injectable()
export class AgentLevelsService {
  private cache: { at: number; value: AgentLevels } | null = null;

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async get(): Promise<AgentLevels> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const [row] = await this.handle.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
    const value = (row?.value as AgentLevels | undefined) ?? DEFAULT_AGENT_LEVELS;
    this.cache = { at: Date.now(), value };
    return value;
  }

  async set(value: AgentLevels, adminId: number) {
    await this.handle.db
      .insert(appSettings)
      .values({ key: KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return value;
  }

  /** Sign-ups that count for levels: verified referred customers (who have deposited, if staff chose that). */
  async signups(agentId: number, depositedOnly: boolean): Promise<number> {
    const [row] = await this.handle.db.execute<{ n: string }>(sql`
      select count(*) as n from users u
       where u.referred_by_agent_id = ${agentId} and u.phone_verified_at is not null
         ${
           depositedOnly
             ? sql`and exists (select 1 from ledger_entries e join ledger_transactions t on t.id = e.transaction_id join wallet_accounts a on a.id = e.account_id
                                where a.user_id = u.id and t.kind = 'deposit' and e.amount_cents > 0)`
             : sql``
         }`);
    // Plus sign-ups the owner added or took off by hand.
    const [adj] = await this.handle.db.execute<{ n: string }>(sql`select coalesce(sum(delta), 0) as n from agent_signup_adjustments where agent_id = ${agentId}`);
    return Math.max(0, Number(row?.n ?? 0) + Number(adj?.n ?? 0));
  }

  /** The commission plan an agent earns right now: their unlocked level, or their own plan when levels are off. */
  async planFor(agentId: number, own: CommissionPlan): Promise<CommissionPlan> {
    const s = await this.get();
    if (!s.enabled || s.levels.length === 0) return own;
    const l = s.levels[agentLevelIndex(s.levels, await this.signups(agentId, s.depositedOnly))]!;
    return { firstDepositRateBp: l.firstDepositRateBp, firstDepositCapCents: l.firstDepositCapCents, ticketStakeRateBp: l.ticketStakeRateBp, ticketCapCents: l.ticketCapCents };
  }

  /** What an agent sees: their sign-ups, the level they are on, and what the next one unlocks. */
  async progress(agentId: number) {
    const s = await this.get();
    if (!s.enabled || s.levels.length === 0) return null;
    const signups = await this.signups(agentId, s.depositedOnly);
    const i = agentLevelIndex(s.levels, signups);
    const next = s.levels[i + 1] ?? null;
    // For the agent: sign-ups only. The rates of each level are known to staff only.
    const view = (l: (typeof s.levels)[number]) => ({ minSignups: l.minSignups });
    return {
      depositedOnly: s.depositedOnly,
      signups,
      level: i + 1,
      current: view(s.levels[i]!),
      next: next ? { ...view(next), level: i + 2, signupsLeft: next.minSignups - signups } : null,
      levels: s.levels.map(view),
    };
  }
}
