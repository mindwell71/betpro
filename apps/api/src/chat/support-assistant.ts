import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, chatConversations, chatMessages, desc, eq, isNull, sql, type DbHandle } from '@betpro/db';
import { expiryText, formatUsd, PAYMENT_METHOD_INFO } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { SecretsService } from '../secrets/secrets.service';
import { SettingsService } from '../settings/settings.module';
import { ChatService } from './chat.service';

/** Gemini starts its answer with this when a person from the team should take over. */
const HANDOFF = '[HANDOFF]';
const HISTORY = 20;
const DEFAULT_MODEL = 'gemini-2.5-flash';

type Turn = { role: 'user' | 'model'; parts: { text: string }[] };

/**
 * The AI support assistant: when a player writes in the support chat, Google Gemini answers as
 * "BetProStar Assistant (AI)", using the site's own rules and a short, anonymous summary of the
 * player's account (balances, recent tickets, waiting withdrawals: never their name or phone).
 * It hands the chat to the team when it cannot help or the player asks for a person, and it stays
 * quiet in a chat once staff have answered there, until the chat is closed.
 */
@Injectable()
export class SupportAssistant {
  private readonly logger = new Logger('SupportAssistant');
  private readonly busy = new Set<number>();
  private readonly again = new Set<number>();
  /** For tests: resolves when the last reply has been sent (or skipped). */
  last: Promise<void> = Promise.resolve();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SecretsService) private readonly secrets: SecretsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {
    chat.setAssistant((conversationId) => {
      this.last = this.onPlayerMessage(conversationId);
    });
  }

  private get db() {
    return this.handle.db;
  }

  get enabled() {
    return this.secrets.get('GEMINI_SUPPORT') === 'on' && Boolean(this.secrets.get('GEMINI_API_KEY'));
  }

  /** A player wrote in their support chat. One answer at a time per chat; a message sent meanwhile gets the next one. */
  async onPlayerMessage(conversationId: number): Promise<void> {
    if (!this.enabled) return;
    if (this.busy.has(conversationId)) {
      this.again.add(conversationId);
      return;
    }
    this.busy.add(conversationId);
    try {
      do {
        this.again.delete(conversationId);
        await this.answer(conversationId);
      } while (this.again.has(conversationId));
    } catch (err) {
      this.logger.warn(`No answer for support chat ${conversationId}: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.busy.delete(conversationId);
    }
  }

  private async answer(conversationId: number) {
    const [c] = await this.db.select().from(chatConversations).where(eq(chatConversations.id, conversationId));
    if (!c || c.kind !== 'support' || !c.supportUserId || c.assistantPausedAt) return;
    const rows = await this.db
      .select({ senderUserId: chatMessages.senderUserId, fromAssistant: chatMessages.fromAssistant, body: chatMessages.body, imageId: chatMessages.imageId })
      .from(chatMessages)
      .where(and(eq(chatMessages.conversationId, c.id), isNull(chatMessages.deletedAt)))
      .orderBy(desc(chatMessages.id))
      .limit(HISTORY);
    const history = rows.reverse();
    // Only answer when the player has the last word.
    if (!history.length || history[history.length - 1]!.senderUserId === null) return;
    const contents: Turn[] = [];
    for (const m of history) {
      const role = m.senderUserId !== null ? 'user' : 'model';
      const text = [m.body ?? '', m.imageId ? '[The player sent a picture]' : ''].filter(Boolean).join('\n') || '…';
      const prev = contents[contents.length - 1];
      if (prev && prev.role === role) prev.parts[0]!.text += `\n${text}`;
      else contents.push({ role, parts: [{ text }] });
    }
    while (contents.length && contents[0]!.role === 'model') contents.shift();
    if (!contents.length) return;

    const reply = await this.generate(await this.instructions(c.supportUserId), contents);
    if (!reply) return;
    const handoff = reply.startsWith(HANDOFF);
    const text = (handoff ? reply.slice(HANDOFF.length) : reply).trim() || 'I am passing your question to our support team. A person will reply here as soon as possible.';
    // Don't answer if staff replied (or the chat was paused) while Gemini was thinking.
    const [fresh] = await this.db.select({ paused: chatConversations.assistantPausedAt }).from(chatConversations).where(eq(chatConversations.id, c.id));
    if (fresh?.paused) return;
    await this.chat.sendAssistant(c, text);
    if (handoff) await this.db.update(chatConversations).set({ assistantPausedAt: new Date() }).where(eq(chatConversations.id, c.id));
  }

  /** Calls Gemini. Returns the answer text, or null if there is none. */
  async generate(system: string, contents: Turn[]): Promise<string | null> {
    const key = this.secrets.get('GEMINI_API_KEY');
    if (!key) return null;
    const model = this.secrets.get('GEMINI_MODEL') || DEFAULT_MODEL;
    // Two kinds of Google keys: Gemini API keys from AI Studio ("AIza…") and Vertex AI express-mode
    // keys ("AQ.…"). They use different addresses but the same request and answer format.
    const url = key.startsWith('AQ.')
      ? `${this.config.GEMINI_VERTEX_BASE_URL.replace(/\/$/, '')}/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`
      : `${this.config.GEMINI_BASE_URL.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { temperature: 0.3, maxOutputTokens: 600 },
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const data = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; error?: { message?: string } } | null;
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${data?.error?.message ?? 'request failed'}`.slice(0, 300));
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
    return text ? text.slice(0, 1900) : null;
  }

  /** For the "Test" button in Keys & integrations. */
  async test(): Promise<{ ok: boolean; message?: string; reply?: string; model?: string }> {
    if (!this.secrets.get('GEMINI_API_KEY')) return { ok: false, message: 'Add the Gemini API key first.' };
    try {
      const reply = await this.generate('You are a test. Answer in five words or fewer.', [{ role: 'user', parts: [{ text: 'Say that the connection works.' }] }]);
      return reply ? { ok: true, reply, model: this.secrets.get('GEMINI_MODEL') || DEFAULT_MODEL } : { ok: false, message: 'Gemini answered with nothing.' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Gemini could not be reached' };
    }
  }

  /** What Gemini knows: who it is, the rules, the site's facts, and the player's own account. */
  private async instructions(userId: number) {
    const s = this.settings.betting;
    const { PaymentsService } = await import('../payments/payments.service');
    const pay = this.moduleRef.get(PaymentsService, { strict: false }).options();
    const methodNames = pay.methods.map((m) => PAYMENT_METHOD_INFO[m].name).join(', ');
    const promos = await this.promotions();
    const acct = await this.account(userId);
    return [
      'You are "BetProStar Assistant", the AI support assistant of BetProStar (betprostar.com), a sports betting and casino website in Zimbabwe. Amounts are in US dollars.',
      'Answer the player in the support chat: short, friendly and clear, in the language they write in (English, Shona or Ndebele). Use plain text, no markdown tables.',
      'Only use the facts below. Never invent results, odds, balances, payments, promotions or rules. If you do not know, or the player needs something done on their account (a missing deposit, a withdrawal problem, a ticket dispute, a complaint, account changes, verification, self-exclusion), or they ask for a person, start your answer with [HANDOFF] and tell them a member of the team will reply here.',
      'Never ask for passwords, PINs or verification codes. Never promise money, bonuses or results. Encourage responsible gambling: players must be 18+, and can ask support for limits or a break.',
      '',
      'SITE FACTS',
      pay.depositsAvailable
        ? `- Deposits: ${methodNames}, from ${formatUsd(pay.minDepositCents)} to ${formatUsd(pay.maxDepositCents)}, on the Deposit page; payments are processed by Dischub. EcoCash: enter the amount and EcoCash number, tap Deposit, then approve the prompt on the phone with the PIN. InnBucks: scan the QR code or enter the code in the InnBucks app. Card: enter the card details in the card form shown on the Deposit page (the player stays on BetProStar). The money is added as soon as the payment is confirmed (usually within a minute). Cash deposits are also possible through an agent or support.${pay.zig.enabled ? ` ZiG deposits: on the Deposit page choose Pay in: Zimbabwe Gold (ZiG); the ZiG is changed to US dollars at ZiG ${pay.zig.zigPerUsd} = $1 when it arrives, and the balance is always in US dollars.` : ''}`
        : '- Deposits: online deposits are paused right now; cash deposits through an agent or support still work.',
      `- Withdrawals: ${s.withdrawalsEnabled ? `from ${formatUsd(s.minWithdrawalCents)} to ${formatUsd(s.maxWithdrawalCents)}, requested on the Deposit page (Withdraw tab) and approved by our team` : 'currently paused'}.`,
      `- Betting: stakes from ${formatUsd(s.minStakeCents)} to ${formatUsd(s.maxStakeCents)}, up to ${s.maxSelections} selections per ticket, biggest payout ${formatUsd(s.maxPayoutCents)}. Live betting is ${s.liveBettingEnabled ? 'on' : 'off'}. Cash out is ${s.cashoutEnabled ? 'available on some open tickets (the offer is shown on the ticket)' : 'off'}.`,
      '- Tickets are settled automatically about 5 minutes after a match ends, from the official result; markets that need checked statistics can take longer and stay pending until the data is verified.',
      `- Bonus account: bonus money is kept apart from the main balance and used on bonus tickets (${s.bonusMinSelections} to ${s.bonusMaxSelections} selections, each at odds ${(s.bonusMinSelectionOddsMilli / 1000).toFixed(2)}+, total odds ${(s.bonusMinTotalOddsMilli / 1000).toFixed(2)}+). Bonus money expires ${expiryText(s.bonusExpiryHours)} after it is received if it is not used. Some bonuses must be bet through a number of times before they can be withdrawn.`,
      '- Agents: any player can become an agent from My account → Become an agent (approved at once). Agents earn commission on their customers\' first deposit and tickets; it is kept in a locked agent account and released to their wallet every Wednesday at 12:00. Do not discuss which games or bet types count towards commission; if asked, say the agent dashboard shows everything they have earned.',
      `- Promotions now: ${promos || 'none listed'}.`,
      '- Pages: Home, Live, Upcoming, My bets, Wallet, Deposit, Promotions, My bonuses, Chat. The menu is at the top left.',
      '',
      "THIS PLAYER'S ACCOUNT (private: talk about it only with this player)",
      acct,
    ].join('\n');
  }

  private async promotions() {
    try {
      const { PromotionsService } = await import('../promotions/promotions.service');
      const list = await this.moduleRef.get(PromotionsService, { strict: false }).publicList();
      return list
        .slice(0, 8)
        .map((p) => `${p.name}: ${p.summary}`)
        .join(' | ');
    } catch {
      return '';
    }
  }

  private async account(userId: number) {
    const [w] = await this.db.execute<{ main: string | null; bonus: string | null }>(sql`
      select (select balance_cents from wallet_accounts where user_id = ${userId} and kind = 'player') as main,
             (select balance_cents from wallet_accounts where user_id = ${userId} and kind = 'player_bonus') as bonus`);
    const tickets = await this.db.execute<{ id: number; status: string; stake_cents: number; potential_payout_cents: number | null; payout_cents: number | null; placed_at: string }>(sql`
      select id, status, stake_cents, potential_payout_cents, payout_cents, placed_at from tickets where user_id = ${userId} order by id desc limit 5`);
    const [wd] = await this.db.execute<{ n: string; total: string | null }>(sql`
      select count(*) as n, sum(amount_cents) as total from withdrawals where user_id = ${userId} and status = 'pending'`);
    const lines = [`- Main balance: ${formatUsd(Number(w?.main ?? 0))}. Bonus balance: ${formatUsd(Number(w?.bonus ?? 0))}.`];
    lines.push(
      tickets.length
        ? `- Latest tickets: ${tickets.map((t) => `#${t.id} ${t.status}, stake ${formatUsd(Number(t.stake_cents))}${t.status === 'open' && t.potential_payout_cents ? `, could win ${formatUsd(Number(t.potential_payout_cents))}` : ''}${t.payout_cents ? `, paid ${formatUsd(Number(t.payout_cents))}` : ''}, placed ${new Date(t.placed_at).toISOString().slice(0, 10)}`).join('; ')}.`
        : '- No tickets yet.',
    );
    lines.push(Number(wd?.n ?? 0) > 0 ? `- Withdrawals waiting for approval: ${wd!.n} (${formatUsd(Number(wd!.total ?? 0))}).` : '- No withdrawals waiting.');
    return lines.join('\n');
  }
}
