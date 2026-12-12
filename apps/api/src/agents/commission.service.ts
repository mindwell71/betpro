import { Inject, Injectable, Logger } from '@nestjs/common';
import { agentCommissions, agents, and, eq, sql, users, type DbHandle } from '@betpro/db';
import { firstDepositCommission, ticketCommission, type CommissionPlan } from '@betpro/shared';
import { DB } from '../db/db.module';
import { AgentLevelsService } from './agent-levels.service';

export type CommissionOutcome =
  | { paid: true; agentId: number; amountCents: number }
  | { paid: false; reason: 'not_referred' | 'agent_inactive' | 'not_first_deposit' | 'already_recorded' | 'zero' };

/**
 * Turns money events of referred customers into agent commission.
 *
 * The deposits module (Phase 8) calls `onDeposit` when a deposit is confirmed by the payment
 * provider; the betting module (Phase 6) calls `onTicketPlaced` / `onTicketVoided`. Every call
 * is idempotent: the database refuses a second commission for the same deposit or ticket, and
 * a customer can only ever produce one first-deposit commission.
 */
@Injectable()
export class CommissionService {
  private readonly logger = new Logger('Commission');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AgentLevelsService) private readonly levels: AgentLevelsService,
  ) {}

  private async agentFor(customerId: number) {
    const [row] = await this.handle.db
      .select({
        agentId: agents.id,
        status: agents.status,
        firstDepositRateBp: agents.firstDepositRateBp,
        firstDepositCapCents: agents.firstDepositCapCents,
        ticketStakeRateBp: agents.ticketStakeRateBp,
        ticketCapCents: agents.ticketCapCents,
      })
      .from(users)
      .innerJoin(agents, eq(agents.id, users.referredByAgentId))
      .where(eq(users.id, customerId))
      .limit(1);
    return row ?? null;
  }

  private async record(
    kind: 'first_deposit' | 'ticket_stake',
    customerId: number,
    sourceRef: string,
    baseCents: number,
    compute: (base: number, plan: CommissionPlan) => number,
    rateOf: (plan: CommissionPlan) => [number, number],
  ): Promise<CommissionOutcome> {
    const agent = await this.agentFor(customerId);
    if (!agent) return { paid: false, reason: 'not_referred' };
    if (agent.status !== 'active') return { paid: false, reason: 'agent_inactive' };
    // Commission levels by sign-ups (when staff switched them on) replace the agent's own plan.
    const plan = await this.levels.planFor(agent.agentId, agent);
    const amountCents = compute(baseCents, plan);
    if (amountCents <= 0) return { paid: false, reason: 'zero' };
    const [rateBp, capCents] = rateOf(plan);
    const inserted = await this.handle.db
      .insert(agentCommissions)
      .values({ agentId: agent.agentId, customerId, kind, sourceRef, baseAmountCents: baseCents, rateBp, capCents, amountCents })
      .onConflictDoNothing()
      .returning({ id: agentCommissions.id });
    if (inserted.length === 0) return { paid: false, reason: 'already_recorded' };
    this.logger.log(`${kind} commission ${amountCents}c to agent ${agent.agentId} (customer ${customerId}, ${sourceRef})`);
    return { paid: true, agentId: agent.agentId, amountCents };
  }

  /**
   * A confirmed deposit. Only the customer's first-ever deposit earns commission; pass
   * `isFirstDeposit` from the deposits ledger so later deposits never pay, even if the first
   * one happened while the agent was suspended.
   */
  onDeposit(e: { customerId: number; depositId: string; amountCents: number; isFirstDeposit: boolean }): Promise<CommissionOutcome> {
    if (!e.isFirstDeposit) return Promise.resolve({ paid: false, reason: 'not_first_deposit' });
    return this.record('first_deposit', e.customerId, `deposit:${e.depositId}`, e.amountCents, firstDepositCommission, (p) => [
      p.firstDepositRateBp,
      p.firstDepositCapCents,
    ]);
  }

  /** A ticket accepted by the betting engine: commission on its stake. */
  onTicketPlaced(e: { customerId: number; ticketId: string; stakeCents: number }): Promise<CommissionOutcome> {
    return this.record('ticket_stake', e.customerId, `ticket:${e.ticketId}`, e.stakeCents, ticketCommission, (p) => [p.ticketStakeRateBp, p.ticketCapCents]);
  }

  /** A ticket cancelled/voided (stake refunded): its commission is reversed. */
  async onTicketVoided(ticketId: string): Promise<boolean> {
    const rows = await this.handle.db
      .update(agentCommissions)
      .set({ status: 'reversed', reversedAt: new Date() })
      .where(and(eq(agentCommissions.kind, 'ticket_stake'), eq(agentCommissions.sourceRef, `ticket:${ticketId}`), eq(agentCommissions.status, 'earned')))
      .returning({ id: agentCommissions.id });
    return rows.length > 0;
  }

  /** Earned (not reversed) commission for an agent, optionally within [from, to). */
  async totals(agentId: number, from: Date | null, to: Date | null) {
    const [row] = await this.handle.db
      .select({
        total: sql<number>`coalesce(sum(${agentCommissions.amountCents}), 0)::bigint`,
        firstDeposit: sql<number>`coalesce(sum(${agentCommissions.amountCents}) filter (where ${agentCommissions.kind} = 'first_deposit'), 0)::bigint`,
        tickets: sql<number>`coalesce(sum(${agentCommissions.amountCents}) filter (where ${agentCommissions.kind} = 'ticket_stake'), 0)::bigint`,
        competitions: sql<number>`coalesce(sum(${agentCommissions.amountCents}) filter (where ${agentCommissions.kind} = 'competition_bonus'), 0)::bigint`,
      })
      .from(agentCommissions)
      .where(
        and(
          eq(agentCommissions.agentId, agentId),
          eq(agentCommissions.status, 'earned'),
          from ? sql`${agentCommissions.createdAt} >= ${from.toISOString()}` : undefined,
          to ? sql`${agentCommissions.createdAt} < ${to.toISOString()}` : undefined,
        ),
      );
    return { total: Number(row!.total), firstDeposit: Number(row!.firstDeposit), tickets: Number(row!.tickets), competitions: Number(row!.competitions) };
  }
}
