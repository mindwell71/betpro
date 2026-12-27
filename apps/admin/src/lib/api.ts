import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getToken } from './session';

/**
 * Server-side client for the admin API. The browser never sees the session token or
 * talks to the API: this Next.js server adds the token from the httpOnly cookie.
 */
export const API_URL = (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

export async function forwardHeaders(): Promise<Record<string, string>> {
  const h = await headers();
  const out: Record<string, string> = { accept: 'application/json' };
  const xff = h.get('x-forwarded-for');
  if (xff) out['x-forwarded-for'] = xff;
  const ua = h.get('user-agent');
  if (ua) out['user-agent'] = ua.slice(0, 300);
  return out;
}

export async function apiRequest<T>(
  path: string,
  init: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const hdrs = await forwardHeaders();
  if (init.auth !== false) {
    const token = await getToken();
    if (!token) redirect('/login');
    hdrs.authorization = `Bearer ${token}`;
  }
  if (init.body !== undefined) hdrs['content-type'] = 'application/json';

  const res = await fetch(`${API_URL}/api/admin${path}`, {
    method: init.method ?? 'GET',
    headers: hdrs,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 401 && init.auth !== false) redirect('/login?expired=1');
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
  if (!res.ok) {
    const message = typeof body?.message === 'string' ? body.message : `Request failed (${res.status})`;
    throw new ApiError(res.status, message, body);
  }
  return body as T;
}

/* ---------- response types ---------- */

export type Role = 'owner' | 'admin' | 'viewer' | 'staff';
export interface Me { id: number; email: string; role: Role; permissions?: Record<string, 'view' | 'manage'> | null }
export interface Stats {
  events: Record<'scheduled' | 'live' | 'finished' | 'postponed' | 'cancelled', number>;
  featuredEvents: number;
  activeSports: number;
  activeCompetitions: number;
  openMarkets: number;
  activeAdmins: number;
  players: number;
  newPlayers24h: number;
  registeredPlayers: number;
  newPlayersToday: number;
  playersBalanceCents: number;
}
export interface AdminSport { id: number; slug: string; name: string; icon: string; sortOrder: number; active: boolean; eventCount: number }
export interface AdminCompetition {
  id: number; name: string; countryName: string | null; countryFlagUrl: string | null; logoUrl: string | null; leagueType: string | null;
  sportName: string; active: boolean; top: boolean; topOrder: number; provider: string | null; eventCount: number;
}
export interface AdminEventRow {
  id: number; startsAt: string; status: string; featured: boolean; homeScore: number | null; awayScore: number | null;
  provider: string | null; sportName: string; competitionName: string; homeName: string; awayName: string;
  openMarkets: number; totalMarkets: number;
}
export interface Paged<T> { data: T[]; total: number; page: number; pageSize: number }
export interface AdminEventDetail extends Omit<AdminEventRow, 'openMarkets' | 'totalMarkets'> {
  externalId: string | null;
  countryName: string | null;
  markets: { id: number; key: string; name: string; isMain: boolean; open: boolean; selections: { id: number; label: string; name: string; odds: number; open: boolean }[] }[];
}
export interface AuditRow { id: number; createdAt: string; action: string; entity: string | null; entityId: string | null; details: unknown; ip: string | null; adminEmail: string | null }

export const canWrite = (role: Role) => role === 'owner' || role === 'admin';
export interface AdminPlayer {
  money?: { depositedCents: number; depositCount: number; gatewayDepositedCents: number; gatewayFeesCents: number; gatewayFeeBp: number; withdrawnCents: number; withdrawalCount: number; pendingWithdrawalsCents: number; netCents: number; depositedAfterFeesCents?: number; sportsStakedCents?: number; casinoStakedCents?: number; totalStakedCents?: number };
  id: number; phone: string; fullName: string | null; countryCode: string; status: 'pending' | 'active' | 'suspended' | 'deleted';
  phoneVerifiedAt: string | null; lastLoginAt: string | null; lockedUntil: string | null; createdAt: string;
  frozenAt: string | null; frozenReason: string | null; signupIp?: string | null;
  balanceCents?: number; bonusCents?: number;
}
export interface FraudAlert {
  id: number; userId: number; rule: string; ruleName: string; action: 'off' | 'flag' | 'freeze' | 'suspend'; details: string;
  status: 'open' | 'cleared' | 'confirmed'; note: string | null; createdAt: string; reviewedAt: string | null;
  phone: string; fullName: string | null; playerStatus: AdminPlayer['status']; frozen: boolean;
}
export interface FraudAlertsPage extends Paged<FraudAlert> { open: number }
export interface PlayersPage extends Paged<AdminPlayer> { counts: Partial<Record<AdminPlayer['status'], number>> }
export interface AdminAgent {
  id: number; code: string; displayName: string; status: 'active' | 'suspended';
  firstDepositRateBp: number; firstDepositCapCents: number; ticketStakeRateBp: number; ticketCapCents: number;
  createdAt: string; userId?: number; phone: string; clicks: number; signups: number; commissionCents: number; lockedCents: number;
}

export type PromotionType = 'deposit' | 'cashback' | 'big_friday' | 'offer';
export interface AdminPromotion {
  id: number; type: PromotionType; name: string; description: string | null; active: boolean; rules: Record<string, unknown>;
  startsAt: string | null; endsAt: string | null; createdAt: string; grants: number; grantedCents: number; summary: string; forWho: string; code: string | null;
}
export interface PromotionGrant {
  id: number; promotionId: number | null; promotionName: string | null; userId: number; playerName: string | null; phone: string;
  rewardType: 'cash' | 'free_bet'; amountCents: number; baseAmountCents: number | null; reference: string; note: string | null; createdAt: string;
}
export type FreeBetStatus = 'available' | 'used' | 'expired' | 'cancelled';
export interface AdminFreeBet {
  id: number; userId: number; playerName: string | null; phone: string; amountCents: number; minOdds: number;
  expiresAt: string; status: FreeBetStatus; source: string; usedTicketId: number | null; createdAt: string;
}
export interface FreeBetsPage extends Paged<AdminFreeBet> { summary: Partial<Record<FreeBetStatus, { count: number; amountCents: number }>> }
export type CompetitionMetric = 'signups' | 'first_deposits' | 'deposit_volume' | 'stake_volume' | 'depositing_signups';
export interface AgentCompetition {
  targetToBeat?: number | null; targetRequired?: boolean;
  id: number; name: string; description: string | null; metric: CompetitionMetric; startsAt: string; endsAt: string; active: boolean;
  tiers: { target: number; rewardCents: number }[]; bonusesPaid: number; bonusCents: number; minDepositCents?: number;
}
export interface CompetitionBoard {
  competition: AgentCompetition;
  data: { rank: number; agentId: number; displayName: string; progress: number; code: string; levelsReached: number; bonusCents: number }[];
}

export interface BettingSettings {
  bettingEnabled: boolean; liveBettingEnabled: boolean; minStakeCents: number; maxStakeCents: number; maxPayoutCents: number;
  maxSelections: number; postponedVoidHours: number; liveBetDelaySeconds: number; liveOddsMaxAgeSeconds: number;
  liveGoalLockSeconds: number; liveCutoffMinute: number; liveLateMarkets: string[]; liveLateCutoffMinute: number; postponedDeductionBp: number; liveRedCardLockSeconds: number; liveBigLeadGoals: number; liveMinOddsMilli: number; cashoutEnabled: boolean; cashoutMarginBp: number; combinedEnabled: boolean; combinedMarginBp: number;
  oneLossRefundEnabled: boolean; oneLossMinOddsMilli: number; oneLossDivisorMilli: number; oneLossMinStakeCents: number; oneLossMaxRefundCents: number;
  depositEcocash: boolean; depositOnemoney: boolean; depositInnbucks: boolean; depositCard: boolean; minDepositCents: number; maxDepositCents: number; zigDepositsEnabled: boolean; zigPerUsdMilli: number;
  withdrawalsEnabled: boolean; withdrawalDays?: number[]; minWithdrawalCents: number; maxWithdrawalCents: number; withdrawalTurnoverBp: number; withdrawalFeeBp: number; withdrawalForfeitsFreeBets: boolean;
  freeBetMaxSelections: number; freeBetMinTotalOddsMilli: number; bonusBettingEnabled: boolean; bonusMinSelections: number; bonusMaxSelections: number; bonusMinSelectionOddsMilli: number; bonusMinTotalOddsMilli: number; bonusMaxWinCents: number; bonusExpiryHours: number; depositBonusWagering: number;
  freeSpinsEnabled: boolean; freeSpinValueCents: number; freeSpinMaxSpins: number; freeSpinMaxWinCents: number; freeSpinExpiryDays: number;
}
export interface SettingsResponse {
  betting: BettingSettings;
  defaults: BettingSettings;
  rules: { text: string; isDefault: boolean; updatedAt: string | null };
  whatsappGroupUrl?: string | null;
  telegramGroupUrl?: string | null;
  defaultRules: string;
}

export interface BroadcastsPage extends Paged<{ id: number; title: string; body: string; url: string | null; pushRequested: boolean; pushSent: number; pushFailed: number; createdAt: string }> {
  pushEnabled: boolean;
  devices: number;
  playersWithPush: number;
}

export interface StaffChatMessage {
  id: number;
  /** The message this one replies to (a short preview). */
  replyTo?: { id: number; senderName: string; text: string } | null;
  fromStaff: boolean;
  /** Written by the AI support assistant (Gemini). */
  fromAssistant?: boolean;
  player: { userId: number; fullName: string | null; phone: string | null; displayName: string; mutedUntil: string | null; banned: boolean } | null;
  body: string | null;
  image: { id: string; width: number; height: number } | null;
  removed: boolean;
  createdAt: string;
}
export interface SupportThread { id: number; status: string; lastMessageAt: string | null; player: { userId: number; fullName: string | null; phone: string }; unread: number; preview: string; lastFromStaff: boolean }
export interface ChatReport {
  id: number; reason: string | null; createdAt: string; resolution: string | null;
  message: { id: number; body: string | null; imageId: string | null; removed: boolean; createdAt: string; chat: 'group' | 'direct' | 'support' };
  sender: { userId: number; fullName: string | null; phone: string; mutedUntil: string | null; banned: boolean } | null;
  reporter: { userId: number; displayName: string };
}

export interface IntegrationKey {
  name: string; group: 'sports' | 'push' | 'ai' | 'payments' | 'casino'; label: string; secret: boolean; help: string | null;
  options: { value: string; label: string }[] | null; showWhen: { name: string; values: string[] } | null;
  source: 'panel' | 'env' | 'none'; set: boolean; unreadable: boolean; value: string | null; hint: string | null; updatedAt: string | null;
}
export interface IntegrationsResponse {
  keys: IntegrationKey[];
  status: { sports: { ready: boolean }; push: { ready: boolean }; ai?: { ready: boolean }; payments?: { ready: boolean }; casino?: { ready: boolean } };
}
