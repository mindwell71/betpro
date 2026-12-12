import 'server-only';
import { PERIOD_PRESETS, type PeriodPreset } from '@betpro/shared';

export interface Metric { value: number; available: boolean }
export interface AgentLevelView { minSignups: number; firstDepositRateBp: number; ticketStakeRateBp: number }
export interface AgentLevelsProgress {
  depositedOnly: boolean;
  signups: number;
  level: number;
  current: AgentLevelView;
  next: (AgentLevelView & { level: number; signupsLeft: number }) | null;
  levels: AgentLevelView[];
}
export interface AgentProfile { id: number; code: string; displayName: string; status: 'active' | 'suspended'; planText: { firstDeposit: string; tickets: string }; levels?: AgentLevelsProgress | null }
export interface AgentStats {
  period: { preset: PeriodPreset; fromDate: string | null; toDate: string | null; timeZone: string };
  clicks: Metric; uniqueVisitors: Metric; signups: Metric; unverifiedSignups: Metric; totalCustomers: Metric;
  deposited: Metric; commission: Metric; commissionFirstDeposit: Metric; commissionTickets: Metric; commissionCompetitions: Metric; balance: Metric; ticketsPlayed: Metric; ticketsWon: Metric;
}
export interface AgentCustomer {
  id: number; name: string | null; maskedPhone: string; countryCode: string; verified: boolean; status: string; joinedAt: string;
  deposited: number; ticketsPlayed: number; ticketsWon: number;
}
export interface CustomersPage { data: AgentCustomer[]; total: number; page: number; pageSize: number }

/** Reads ?period=…&from=…&to=… safely from the URL. */
export function readPeriod(sp: Record<string, string | string[] | undefined>) {
  const raw = typeof sp.period === 'string' ? sp.period : 'today';
  const period = (PERIOD_PRESETS as readonly string[]).includes(raw) ? (raw as PeriodPreset) : 'today';
  const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  return { period, from: date(sp.from), to: date(sp.to) };
}

export function periodQuery(p: { period: string; from?: string; to?: string }, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({ period: p.period, ...extra });
  if (p.period === 'custom') {
    if (p.from) q.set('from', p.from);
    if (p.to) q.set('to', p.to);
  }
  return q.toString();
}
