import { z } from 'zod';

/**
 * Staff roles: the owner (superadmin) gives each approved staff member access section by section,
 * either "view" (read only) or "manage" (read and change). Every admin API path and every admin
 * page belongs to exactly one section; anything not listed is refused for staff (fail closed).
 */
export const PERMISSION_LEVELS = ['view', 'manage'] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

export interface StaffSection {
  key: string;
  label: string;
  description: string;
  /** First segment of the admin API path (/api/admin/<segment>/...). */
  api: string[];
  /** Admin panel pages (path prefixes) in this section. */
  pages: string[];
  /** A part of the Dashboard page (shown as a tick box under Dashboard, view only). */
  dashboardPart?: boolean;
}

export const STAFF_SECTIONS: StaffSection[] = [
  { key: 'dashboard', label: 'Dashboard', description: 'Open the Dashboard page. Tick below what it shows them.', api: ['stats'], pages: ['/'] },
  { key: 'dash_players', label: 'Player numbers & balances', description: "Registered players, new today, players' balances", api: [], pages: [], dashboardPart: true },
  { key: 'dash_money', label: "Today's money & profit", description: 'Stakes, profit, margin, deposits and withdrawals: today and yesterday', api: ['dash-today'], pages: [], dashboardPart: true },
  { key: 'dash_risk', label: 'Risk & money held', description: 'Open bets, money held for players, profit last 7 days, biggest tickets, big wins', api: ['dash-overview'], pages: [], dashboardPart: true },
  { key: 'dash_matches', label: 'Matches & leagues', description: 'Live and upcoming matches, top matches, open markets, sports and leagues', api: [], pages: [], dashboardPart: true },
  { key: 'dash_activity', label: 'System & recent activity', description: 'System status and the latest staff actions', api: ['dash-activity'], pages: [], dashboardPart: true },
  { key: 'analytics', label: 'Analytics', description: 'Profit, deposits and reports', api: ['analytics'], pages: ['/analytics'] },
  { key: 'matches', label: 'Matches & data', description: 'Matches, markets and the sports data feed', api: ['events', 'markets', 'sync'], pages: ['/matches'] },
  { key: 'sports', label: 'Sports', description: 'Which sports are shown', api: ['sports'], pages: ['/sports'] },
  { key: 'leagues', label: 'Leagues', description: 'Leagues and top leagues', api: ['competitions'], pages: ['/competitions'] },
  { key: 'players', label: 'Players', description: 'Player accounts, balances, passwords', api: ['players'], pages: ['/users'] },
  { key: 'agents', label: 'Agents', description: 'Agents, agent requests and competitions', api: ['agents', 'agent-applications', 'agent-competitions'], pages: ['/agents', '/agent-competitions'] },
  { key: 'bets', label: 'Bets & settlement', description: 'Tickets, settling markets, refunds', api: ['tickets'], pages: ['/bets', '/settle-markets', '/refunds'] },
  { key: 'fraud', label: 'Anti-fraud', description: 'Fraud alerts, freezing accounts', api: ['fraud'], pages: ['/fraud'] },
  { key: 'support', label: 'Support & chat', description: 'Support inbox and chat moderation', api: ['chat'], pages: ['/support', '/chat-moderation'] },
  { key: 'notifications', label: 'Notifications', description: 'Messages to players', api: ['notifications'], pages: ['/notifications'] },
  { key: 'promotions', label: 'Promotions & bonuses', description: 'Promotions, bonuses, free bets, free spins, VIP rewards', api: ['promotions', 'bonuses', 'free-spins', 'free-bets', 'bulk-bonus', 'rewards'], pages: ['/promotions', '/bonuses', '/bulk-bonus', '/free-bets', '/free-spins', '/rewards'] },
  { key: 'payments', label: 'Payments', description: 'Deposits, withdrawals and transaction history', api: ['payments', 'manual-deposits', 'transactions'], pages: ['/payments', '/withdrawals', '/ecocash-deposits', '/transactions'] },
  { key: 'casino', label: 'Casino', description: 'Casino figures and our Aviator game', api: ['casino', 'aviator'], pages: ['/casino', '/aviator'] },
  { key: 'virtuals', label: 'Zoom & Virtual', description: 'Zoom Football and Virtual Soccer', api: ['zoom', 'virtual'], pages: ['/zoom', '/virtual-soccer'] },
  { key: 'settings', label: 'Betting settings', description: 'Betting rules, limits, maintenance mode', api: ['settings', 'maintenance'], pages: ['/settings'] },
  { key: 'integrations', label: 'Keys & integrations', description: 'API keys of outside services', api: ['integrations'], pages: ['/integrations'] },
  { key: 'audit', label: 'Audit log', description: 'Who changed what', api: ['audit'], pages: ['/audit'] },
];

/** Owner-only areas: never given to staff. */
export const OWNER_ONLY_API = ['finance', 'partner-investments', 'partner-enquiries', 'jobs', 'staff', 'workers'];
export const OWNER_ONLY_PAGES = ['/finance', '/partner-requests', '/partner-investments', '/revenue-share', '/countries', '/careers', '/staff', '/workers'];
/** Open to every signed-in staff member. */
const ALWAYS_API = ['auth', 'login', 'logout', 'me'];
const ALWAYS_PAGES = ['/account', '/login'];

export type StaffPermissions = Partial<Record<string, PermissionLevel>>;

export const staffPermissionsSchema = z
  .record(z.string(), z.enum(PERMISSION_LEVELS))
  .refine((p) => Object.keys(p).every((k) => STAFF_SECTIONS.some((s) => s.key === k)), 'Unknown section');

/** 'always', 'owner', a section key, or null when the path belongs to nothing (refused). */
export function sectionForApiPath(path: string): string | null {
  const clean = path.split('?')[0]!.replace(/^\/+/, '').replace(/^api\/+/, '').replace(/^admin\/+/, '');
  const seg = clean.split('/')[0] ?? '';
  if (ALWAYS_API.includes(seg)) return 'always';
  if (OWNER_ONLY_API.includes(seg)) return 'owner';
  return STAFF_SECTIONS.find((s) => s.api.includes(seg))?.key ?? null;
}

export function sectionForPage(pathname: string): string | null {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (ALWAYS_PAGES.some((x) => p === x || p.startsWith(`${x}/`))) return 'always';
  if (OWNER_ONLY_PAGES.some((x) => p === x || p.startsWith(`${x}/`))) return 'owner';
  if (p === '/') return 'dashboard';
  return STAFF_SECTIONS.find((s) => s.pages.some((x) => x !== '/' && (p === x || p.startsWith(`${x}/`))))?.key ?? null;
}

/** Whether a staff member with these permissions may do this (view = read, manage = change). */
export function staffAllowed(perms: StaffPermissions | null | undefined, section: string | null, need: PermissionLevel): boolean {
  if (section === 'always') return true;
  if (!section || section === 'owner' || !perms) return false;
  const have = perms[section];
  return have === 'manage' || (have === 'view' && need === 'view');
}

/* ---------- Job applications ---------- */

export const JOB_POSITIONS = [
  { key: 'till', label: 'Till operator' },
  { key: 'support', label: 'Customer support (chat & WhatsApp)' },
  { key: 'marketing', label: 'Marketing & social media' },
  { key: 'agents', label: 'Agent network manager' },
  { key: 'payments', label: 'Payments & cashier officer' },
  { key: 'trading', label: 'Odds & settlement (sportsbook)' },
  { key: 'fraud', label: 'Risk & anti-fraud' },
  { key: 'it', label: 'IT & website' },
  { key: 'admin', label: 'Office & administration' },
  { key: 'other', label: 'Other' },
] as const;

export const ZIM_PROVINCES = [
  'Harare',
  'Bulawayo',
  'Manicaland',
  'Mashonaland Central',
  'Mashonaland East',
  'Mashonaland West',
  'Masvingo',
  'Matabeleland North',
  'Matabeleland South',
  'Midlands',
  'Outside Zimbabwe',
] as const;

export const SALARY_BANDS = [
  { key: 'u100', label: 'Under $100' },
  { key: '100_200', label: '$100 – $200' },
  { key: '200_300', label: '$200 – $300' },
  { key: '300_500', label: '$300 – $500' },
  { key: '500_800', label: '$500 – $800' },
  { key: '800_1200', label: '$800 – $1,200' },
  { key: 'o1200', label: 'Above $1,200' },
] as const;

export const EXPERIENCE_LEVELS = [
  { key: 'none', label: 'No experience yet' },
  { key: 'lt1', label: 'Less than 1 year' },
  { key: '1_2', label: '1 – 2 years' },
  { key: '3_5', label: '3 – 5 years' },
  { key: 'gt5', label: 'More than 5 years' },
] as const;

export const KNOWS_US = [
  { key: 'player', label: 'Yes, I bet on BetProStar' },
  { key: 'heard', label: 'Yes, I have heard about BetProStar' },
  { key: 'no', label: 'No, this is my first time' },
] as const;

export const JOB_FILE_KINDS = [
  { key: 'cv', label: 'CV', max: 3, required: true },
  { key: 'id', label: 'National ID', max: 2, required: true },
  { key: 'passport', label: 'Passport', max: 2, required: false },
  { key: 'photo', label: 'Pictures of you', max: 3, required: false },
] as const;
export type JobFileKind = (typeof JOB_FILE_KINDS)[number]['key'];
export const JOB_FILE_MAX_BYTES = 5 * 1024 * 1024;

const keys = <T extends readonly { key: string }[]>(list: T) => list.map((x) => x.key) as [T[number]['key'], ...T[number]['key'][]];

export const jobApplicationSchema = z.object({
  position: z.enum(keys(JOB_POSITIONS)),
  fullName: z.string().trim().min(3, 'Enter your full name').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  province: z.enum(ZIM_PROVINCES),
  country: z.string().trim().min(2, 'Enter your country').max(60),
  town: z.string().trim().max(60).optional().default(''),
  salaryBand: z.enum(keys(SALARY_BANDS)),
  experienceLevel: z.enum(keys(EXPERIENCE_LEVELS)),
  experience: z.string().trim().min(20, 'Tell us about your experience (at least 20 characters)').max(2000),
  knowsUs: z.enum(keys(KNOWS_US)),
  whatsappChannels: z.coerce.number().int().min(0).max(10_000),
  whatsappFollowers: z.coerce.number().int().min(0).max(100_000_000).optional(),
  supportPlan: z.string().trim().min(20, 'Tell us how you will support BetProStar (at least 20 characters)').max(2000),
  fileIds: z.array(z.string().regex(/^[a-f0-9]{32}$/)).min(1).max(12),
  confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm that your details and documents are true' }) }),
});
export type JobApplicationInput = z.infer<typeof jobApplicationSchema>;

export const labelOf = (list: readonly { key: string; label: string }[], key: string | null | undefined) => list.find((x) => x.key === key)?.label ?? key ?? '';
