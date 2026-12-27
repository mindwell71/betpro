import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Radio,
  Star,
  Trophy,
  Store,
  ShieldCheck,
  Users,
  UserPlus,
} from "lucide-react";
import { staffAllowed } from "@betpro/shared";
import { formatUsd } from "@/lib/money";
import {
  apiRequest,
  canWrite,
  type AuditRow,
  type Me,
  type Paged,
  type Stats,
} from "@/lib/api";
import { SyncPanel, type SyncStatus } from "./sync-panel";
import { TicketSearch } from "./ticket-search";
import { BankCard, type Bank } from "@/components/bank-card";
import { Card, PageHeader } from "@/components/ui";
import { LocalTime } from "@/components/local-time";

export const metadata = { title: "Dashboard" };

async function health(): Promise<{ status: string; db: string } | null> {
  try {
    const res = await fetch(
      `${(process.env.API_INTERNAL_URL ?? "http://localhost:4000").replace(/\/$/, "")}/api/health`,
      { cache: "no-store", signal: AbortSignal.timeout(3000) },
    );
    return (await res.json()) as { status: string; db: string };
  } catch {
    return null;
  }
}

interface DayReport {
  money: {
    depositsCents: number;
    depositsAfterFeesCents?: number;
    withdrawalsCents: number;
    netDepositsCents: number;
  };
  sportsbook: { stakesCents: number; marginBp: number };
  casino?: { stakesCents: number };
  totalStakesCents?: number;
  profit: { sportsbookProfitCents: number; siteProfitCents: number };
  tickets: { placed: number; bettors: number };
  players: { newPlayers: number; firstDepositors: number };
}
interface Overview {
  openBets: {
    tickets: number;
    stakesCents: number;
    liabilityCents: number;
    biggestCents: number;
    zoomBets: number;
    zoomStakesCents: number;
    zoomLiabilityCents: number;
  };
  topTickets: {
    id: number;
    userId: number;
    name: string | null;
    phone: string;
    stakeCents: number;
    odds: number;
    potentialCents: number;
    legs: number;
    freeBet: boolean;
    bonus: boolean;
  }[];
  topMatches: {
    eventId: number;
    name: string;
    status: string;
    startsAt: string;
    tickets: number;
    stakesCents: number;
    liabilityCents: number;
  }[];
  funds: {
    mainCents: number;
    fundedWallets: number;
    bonusCents: number;
    pendingWithdrawalsCents: number;
    agentsLockedCents: number;
    freeBetsCents: number;
  };
  bigWins: {
    id: number;
    userId: number;
    name: string | null;
    phone: string;
    stakeCents: number;
    odds: number;
    payoutCents: number;
    freeBet: boolean;
  }[];
  last7Days: { day: string; stakesCents: number; profitCents: number }[];
}

const pct = (bp: number) => `${(bp / 100).toFixed(1)}%`;
const who = (r: { name: string | null; phone: string }) => r.name ?? r.phone;

export default async function Dashboard() {
  const none =
    <T,>(v: T) =>
    () =>
      v;
  const me = await apiRequest<Me>("/me");
  // Owners and admins see everything. Staff see only the parts and sections the owner gave them.
  const isStaff = me.role === "staff";
  // The business's cash and partners' money: only the owner sees these.
  const cashP: Promise<Cash | null> = me.role === "owner" ? apiRequest<Cash>("/finance/cash").catch(() => null) : Promise.resolve(null);
  const bankP: Promise<Bank | null> = me.role === "owner" ? apiRequest<Bank>("/finance/bank").catch(() => null) : Promise.resolve(null);
  const part = (k: string) =>
    !isStaff || staffAllowed(me.permissions, k, "view");
  const can = part;
  const when = <T,>(ok: boolean, fallback: T, load: () => Promise<T>) =>
    ok ? load().catch(none(fallback)) : Promise.resolve(fallback);
  type Today = { today: DayReport; yesterday: DayReport };
  const [stats, audit, h, sync, days, ov, withdrawals, fraud, staff, chat] =
    await Promise.all([
      apiRequest<Stats>("/stats"),
      when(part("dash_activity"), { data: [] as AuditRow[] }, () =>
        isStaff
          ? apiRequest<{ data: AuditRow[] }>("/dash-activity")
          : apiRequest<Paged<AuditRow>>("/audit?pageSize=6"),
      ),
      part("dash_activity") ? health() : Promise.resolve(null),
      when(can("matches"), null as SyncStatus | null, () =>
        apiRequest<SyncStatus>("/sync"),
      ),
      when(part("dash_money"), null as Today | null, async () =>
        isStaff
          ? apiRequest<Today>("/dash-today")
          : {
              today: await apiRequest<DayReport>("/analytics?period=today"),
              yesterday: await apiRequest<DayReport>(
                "/analytics?period=yesterday",
              ),
            },
      ),
      when(part("dash_risk"), null as Overview | null, () =>
        apiRequest<Overview>(
          isStaff ? "/dash-overview" : "/analytics/dashboard",
        ),
      ),
      when(
        can("payments"),
        null as { pending: { count: number; amountCents: number } } | null,
        () => apiRequest("/payments/withdrawals?status=pending&pageSize=1"),
      ),
      when(can("fraud"), { open: 0 }, () =>
        apiRequest<{ open: number }>("/fraud/alerts?status=open&pageSize=1"),
      ),
      when(can("bets"), { data: [] as unknown[] }, () =>
        apiRequest<{ data: unknown[] }>("/tickets/staff-markets?limit=200"),
      ),
      when(can("support"), { support: 0, reports: 0 }, () =>
        apiRequest<{ support: number; reports: number }>("/chat/unread"),
      ),
    ]);
  const today = days?.today ?? null;
  const yesterday = days?.yesterday ?? null;
  const todo = [
    {
      n: withdrawals?.pending.count ?? 0,
      section: "payments",
      text: `withdrawal${withdrawals?.pending.count === 1 ? "" : "s"} waiting${withdrawals ? ` (${formatUsd(withdrawals.pending.amountCents)})` : ""}`,
      href: "/payments",
    },
    {
      n: staff.data.length,
      section: "bets",
      text: "market(s) to settle by hand",
      href: "/settle-markets",
    },
    {
      n: fraud.open,
      section: "fraud",
      text: "fraud alert(s) to check",
      href: "/fraud",
    },
    {
      n: chat.support,
      section: "support",
      text: "support chat(s) waiting for a reply",
      href: "/support",
    },
    {
      n: chat.reports,
      section: "support",
      text: "reported chat message(s)",
      href: "/chat-moderation",
    },
  ].filter((t) => t.n > 0 && can(t.section));
  const showTodo = ["payments", "bets", "fraud", "support"].some(can);
  const kpis =
    today && yesterday
      ? [
          {
            label: "Stakes today (sports + casino)",
            v: formatUsd(today.totalStakesCents ?? today.sportsbook.stakesCents),
            y: formatUsd(yesterday.totalStakesCents ?? yesterday.sportsbook.stakesCents),
          },
          {
            label: "Casino stakes",
            v: formatUsd(today.casino?.stakesCents ?? 0),
            y: formatUsd(yesterday.casino?.stakesCents ?? 0),
          },
          {
            label: "Sportsbook profit (GGR)",
            v: formatUsd(today.profit.sportsbookProfitCents),
            y: formatUsd(yesterday.profit.sportsbookProfitCents),
            bad: today.profit.sportsbookProfitCents < 0,
          },
          {
            label: "Margin (hold)",
            v: pct(today.sportsbook.marginBp),
            y: pct(yesterday.sportsbook.marginBp),
            bad: today.sportsbook.marginBp < 0,
          },
          {
            label: "Site profit (after bonuses, agents)",
            v: formatUsd(today.profit.siteProfitCents),
            y: formatUsd(yesterday.profit.siteProfitCents),
            bad: today.profit.siteProfitCents < 0,
          },
          {
            label: "Deposits (after gateway fee)",
            v: formatUsd(today.money.depositsAfterFeesCents ?? today.money.depositsCents),
            y: formatUsd(yesterday.money.depositsAfterFeesCents ?? yesterday.money.depositsCents),
          },
          {
            label: "Withdrawals paid",
            v: formatUsd(today.money.withdrawalsCents),
            y: formatUsd(yesterday.money.withdrawalsCents),
          },
          {
            label: "Net deposits",
            v: formatUsd(today.money.netDepositsCents),
            y: formatUsd(yesterday.money.netDepositsCents),
            bad: today.money.netDepositsCents < 0,
          },
          {
            label: "Tickets / bettors",
            v: `${today.tickets.placed} / ${today.tickets.bettors}`,
            y: `${yesterday.tickets.placed} / ${yesterday.tickets.bettors}`,
          },
          {
            label: "New players / first deposits",
            v: `${today.players.newPlayers} / ${today.players.firstDepositors}`,
            y: `${yesterday.players.newPlayers} / ${yesterday.players.firstDepositors}`,
          },
        ]
      : [];
  const matchTiles = [
    {
      label: "Live now",
      value: stats.events.live,
      icon: Radio,
      tone: "text-red-600 bg-red-50",
      href: "/matches?status=live",
    },
    {
      label: "Upcoming matches",
      value: stats.events.scheduled,
      icon: CalendarClock,
      tone: "text-blue-600 bg-blue-50",
      href: "/matches?status=scheduled",
    },
    {
      label: "Top matches",
      value: stats.featuredEvents,
      icon: Star,
      tone: "text-amber-600 bg-amber-50",
      href: "/matches",
    },
    {
      label: "Open markets",
      value: stats.openMarkets,
      icon: Store,
      tone: "text-green-700 bg-green-50",
      href: "/matches",
    },
  ];
  const playerTiles = [
    {
      label: "Players",
      value: stats.players,
      icon: Users,
      tone: "text-indigo-600 bg-indigo-50",
      href: "/users",
    },
    {
      label: "New players (24h)",
      value: stats.newPlayers24h,
      icon: UserPlus,
      tone: "text-pink-600 bg-pink-50",
      href: "/users",
    },
  ];
  const leagueTiles = [
    {
      label: "Active sports",
      value: stats.activeSports,
      icon: Trophy,
      tone: "text-violet-600 bg-violet-50",
      href: "/sports",
    },
    {
      label: "Active leagues",
      value: stats.activeCompetitions,
      icon: Activity,
      tone: "text-cyan-700 bg-cyan-50",
      href: "/competitions",
    },
  ];
  const tiles = [
    ...(part("dash_matches") ? matchTiles : []),
    ...(part("dash_players") ? playerTiles : []),
    ...(part("dash_matches") ? leagueTiles : []),
  ];
  const up = h?.status === "ok";
  const nothing =
    isStaff &&
    ![
      "dash_players",
      "dash_money",
      "dash_risk",
      "dash_matches",
      "dash_activity",
    ].some(part) &&
    !showTodo &&
    !sync;

  const [cash, bank] = await Promise.all([cashP, bankP]);
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Overview of the sportsbook" />

      {(!isStaff || can("bets")) && <TicketSearch />}
      {bank && <BankCard bank={bank} showLink />}
      {cash && <CashCard c={cash} />}

      {nothing && (
        <Card className="mb-4 p-4 text-sm text-muted" data-testid="dash-empty">
          Nothing has been chosen for your Dashboard yet. Use the menu to open
          your sections.
        </Card>
      )}

      {part("dash_players") && (
        <section aria-label="Players" className="mb-4 grid grid-cols-3 gap-2.5">
          <Link
            href="/users"
            className="rounded-xl bg-brand-600 p-3 text-white shadow-sm hover:bg-brand-700"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-white/80">
              Registered players
            </p>
            <p
              className="mt-1 text-2xl font-black tabular-nums"
              data-testid="dash-registered"
            >
              {stats.registeredPlayers.toLocaleString("en-US")}
            </p>
          </Link>
          <Link
            href="/users"
            className="rounded-xl bg-green-600 p-3 text-white shadow-sm hover:bg-green-700"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-white/80">
              New today
            </p>
            <p
              className="mt-1 text-2xl font-black tabular-nums"
              data-testid="dash-new-today"
            >
              {stats.newPlayersToday.toLocaleString("en-US")}
            </p>
          </Link>
          <Link
            href="/users"
            className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-line hover:ring-brand-600"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              Players&apos; balances
            </p>
            <p
              className="mt-1 text-2xl font-black tabular-nums text-green-700"
              data-testid="dash-balances"
            >
              {formatUsd(stats.playersBalanceCents)}
            </p>
          </Link>
        </section>
      )}

      {showTodo && (
        <Card
          className={`mb-4 p-4 ${todo.length ? "border-amber-300 bg-amber-50" : ""}`}
        >
          <h2 className="flex items-center gap-2 font-bold">
            {todo.length ? (
              <AlertTriangle className="size-5 text-amber-600" aria-hidden />
            ) : (
              <CheckCircle2 className="size-5 text-green-600" aria-hidden />
            )}{" "}
            Needs attention
          </h2>
          {todo.length ? (
            <ul
              className="mt-2 grid gap-1.5 text-sm sm:grid-cols-2"
              data-testid="dash-todo"
            >
              {todo.map((t) => (
                <li key={t.href}>
                  <Link
                    href={t.href}
                    className="font-semibold text-brand-600 hover:underline"
                  >
                    <b className="tabular-nums">{t.n}</b> {t.text}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted">
              All clear: nothing is waiting for you.
            </p>
          )}
        </Card>
      )}

      {kpis.length > 0 && (
        <section aria-label="Today" className="mb-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="font-bold">Today</h2>
            {can("analytics") && (
              <Link
                href="/analytics"
                className="text-sm font-semibold text-brand-600"
              >
                Full analytics
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {kpis.map((k) => (
              <Card key={k.label} className="p-3">
                <span className="block text-xs text-muted">{k.label}</span>
                <span
                  className={`block text-xl font-bold tabular-nums ${k.bad ? "text-red-600" : ""}`}
                  data-testid={`kpi-${k.label}`}
                >
                  {k.v}
                </span>
                <span className="block text-xs text-muted">
                  Yesterday {k.y}
                </span>
              </Card>
            ))}
          </div>
        </section>
      )}

      {ov && <RiskAndFunds ov={ov} />}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href}>
            <Card className="flex items-center gap-3 p-4 hover:border-brand-500">
              <span
                className={`grid size-10 place-items-center rounded-lg ${t.tone}`}
              >
                <t.icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block text-2xl font-bold tabular-nums">
                  {t.value}
                </span>
                <span className="block text-xs text-muted">{t.label}</span>
              </span>
            </Card>
          </Link>
        ))}
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        {sync && (
          <SyncPanel
            s={sync}
            writable={
              isStaff
                ? staffAllowed(me.permissions, "matches", "manage")
                : canWrite(me.role)
            }
          />
        )}
        {part("dash_activity") && (
          <Card className="p-4">
            <h2 className="font-bold">System status</h2>
            <ul className="mt-3 space-y-2 text-sm">
              <li className="flex justify-between">
                <span>API</span>
                <span
                  className={
                    up
                      ? "font-semibold text-green-700"
                      : "font-semibold text-red-600"
                  }
                >
                  {h ? (up ? "Online" : "Degraded") : "Unreachable"}
                </span>
              </li>
              <li className="flex justify-between">
                <span>Database</span>
                <span
                  className={
                    h?.db === "up"
                      ? "font-semibold text-green-700"
                      : "font-semibold text-red-600"
                  }
                >
                  {h?.db === "up" ? "Online" : "Down"}
                </span>
              </li>
              {sync && (
                <li className="flex justify-between">
                  <span>Sports data feed</span>
                  <span
                    className={`font-semibold ${sync.configured ? "text-green-700" : "text-amber-700"}`}
                  >
                    {sync.configured ? "Connected" : "Not connected"}
                  </span>
                </li>
              )}
              <li className="flex justify-between">
                <span>Active admins</span>
                <span className="font-semibold">{stats.activeAdmins}</span>
              </li>
            </ul>
            <p className="mt-3 flex items-start gap-1.5 text-xs text-muted">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />{" "}
              Fixtures, odds and results are imported automatically by the
              worker.
            </p>
          </Card>
        )}

        {part("dash_activity") && (
          <Card className="lg:col-span-2">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="font-bold">Recent activity</h2>
              {can("audit") && (
                <Link
                  href="/audit"
                  className="text-sm font-semibold text-brand-600"
                >
                  View all
                </Link>
              )}
            </div>
            <ul className="divide-y divide-line text-sm">
              {audit.data.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5"
                >
                  <span className="font-mono text-xs text-muted">
                    <LocalTime iso={r.createdAt} />
                  </span>
                  <span className="font-semibold">{r.action}</span>
                  {r.entity && (
                    <span className="text-muted">
                      {r.entity} #{r.entityId}
                    </span>
                  )}
                  <span className="ml-auto text-xs text-muted">
                    {r.adminEmail ?? "unknown"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

/** Open bets (what the company could have to pay), money held for players, big wins, last 7 days. */
function RiskAndFunds({ ov }: { ov: Overview }) {
  const o = ov.openBets;
  const f = ov.funds;
  const owed = f.mainCents + f.pendingWithdrawalsCents + f.agentsLockedCents;
  const max = Math.max(1, ...ov.last7Days.map((d) => Math.abs(d.profitCents)));
  return (
    <div className="mb-5 grid gap-4 lg:grid-cols-3">
      <Card className="p-4">
        <h2 className="font-bold">Open bets (risk)</h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li className="flex justify-between">
            <span>Open tickets</span>
            <b className="tabular-nums">{o.tickets}</b>
          </li>
          <li className="flex justify-between">
            <span>Real money staked</span>
            <b className="tabular-nums">{formatUsd(o.stakesCents)}</b>
          </li>
          <li className="flex justify-between">
            <span>Most we could pay (if all win)</span>
            <b
              className={`tabular-nums ${o.liabilityCents > 0 ? "text-red-600" : ""}`}
              data-testid="dash-liability"
            >
              {formatUsd(o.liabilityCents)}
            </b>
          </li>
          <li className="flex justify-between">
            <span>Biggest single ticket</span>
            <b className="tabular-nums">{formatUsd(o.biggestCents)}</b>
          </li>
          <li className="flex justify-between">
            <span>Zoom / Virtual open bets</span>
            <b className="tabular-nums">
              {o.zoomBets} · {formatUsd(o.zoomLiabilityCents)}
            </b>
          </li>
        </ul>
        <p className="mt-3 text-xs text-muted">
          The &ldquo;most we could pay&rdquo; figure assumes every open ticket
          wins; the real cost is usually far lower.
        </p>
      </Card>

      <Card className="p-4">
        <h2 className="font-bold">Money held for players</h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li className="flex justify-between">
            <span>Player balances ({f.fundedWallets} wallets)</span>
            <b className="tabular-nums">{formatUsd(f.mainCents)}</b>
          </li>
          <li className="flex justify-between">
            <span>Withdrawals waiting</span>
            <b className="tabular-nums">
              {formatUsd(f.pendingWithdrawalsCents)}
            </b>
          </li>
          <li className="flex justify-between">
            <span>Agents&apos; locked commission</span>
            <b className="tabular-nums">{formatUsd(f.agentsLockedCents)}</b>
          </li>
          <li className="flex justify-between border-t border-line pt-2">
            <span className="font-semibold">
              Keep at least this much in the bank
            </span>
            <b className="tabular-nums" data-testid="dash-owed">
              {formatUsd(owed)}
            </b>
          </li>
          <li className="flex justify-between text-muted">
            <span>Bonus money (not withdrawable)</span>
            <span className="tabular-nums">{formatUsd(f.bonusCents)}</span>
          </li>
          <li className="flex justify-between text-muted">
            <span>Unused free bets</span>
            <span className="tabular-nums">{formatUsd(f.freeBetsCents)}</span>
          </li>
        </ul>
      </Card>

      <Card className="p-4">
        <h2 className="font-bold">Sportsbook profit, last 7 days</h2>
        <div
          className="mt-4 flex h-32 items-end gap-1.5"
          role="img"
          aria-label={`Sportsbook profit per day: ${ov.last7Days.map((d) => `${d.day} ${formatUsd(d.profitCents)}`).join(", ")}`}
        >
          {ov.last7Days.map((d) => (
            <div
              key={d.day}
              className="flex h-full flex-1 flex-col justify-end"
              title={`${d.day}: profit ${formatUsd(d.profitCents)}, stakes ${formatUsd(d.stakesCents)}`}
            >
              <div
                className={`rounded-t ${d.profitCents < 0 ? "bg-red-500" : "bg-brand-500"}`}
                style={{
                  height: `${Math.max(2, (Math.abs(d.profitCents) / max) * 100)}%`,
                }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-1.5 text-center text-[10px] text-muted">
          {ov.last7Days.map((d) => (
            <span key={d.day} className="flex-1">
              {new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", {
                weekday: "short",
                timeZone: "UTC",
              })}
              <span
                className={`block font-semibold tabular-nums ${d.profitCents < 0 ? "text-red-600" : "text-ink"}`}
              >
                {formatUsd(d.profitCents)}
              </span>
            </span>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">
          Red bars are losing days (players won more than they staked).
        </p>
      </Card>

      <Card className="lg:col-span-2">
        <h2 className="border-b border-line px-4 py-3 font-bold">
          Matches with the most money at risk
        </h2>
        {ov.topMatches.length ? (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Match</th>
                <th className="px-2 py-2 font-medium">Tickets</th>
                <th className="px-2 py-2 font-medium">Staked</th>
                <th className="px-4 py-2 font-medium">Could pay</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {ov.topMatches.map((m) => (
                <tr key={m.eventId}>
                  <td className="px-4 py-2">
                    <Link
                      href={`/matches/${m.eventId}`}
                      className="font-semibold text-brand-600 hover:underline"
                    >
                      {m.name}
                    </Link>
                    {m.status === "live" && (
                      <span className="ml-2 rounded bg-red-600 px-1.5 text-[10px] font-bold text-white">
                        LIVE
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2 tabular-nums">{m.tickets}</td>
                  <td className="px-2 py-2 tabular-nums">
                    {formatUsd(m.stakesCents)}
                  </td>
                  <td className="px-4 py-2 font-semibold tabular-nums">
                    {formatUsd(m.liabilityCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-4 py-3 text-sm text-muted">No open tickets.</p>
        )}
      </Card>

      <Card>
        <h2 className="border-b border-line px-4 py-3 font-bold">
          Biggest open tickets
        </h2>
        <TicketList
          rows={ov.topTickets.map((t) => ({
            id: t.id,
            who: who(t),
            userId: t.userId,
            line: `${formatUsd(t.stakeCents)} × ${t.odds.toFixed(2)} · ${t.legs} match${t.legs === 1 ? "" : "es"}${t.freeBet ? " · free bet" : t.bonus ? " · bonus" : ""}`,
            amount: formatUsd(t.potentialCents),
          }))}
          empty="No open tickets."
        />
      </Card>

      <Card className="lg:col-span-3">
        <h2 className="border-b border-line px-4 py-3 font-bold">
          Big wins (last 24 hours)
        </h2>
        <TicketList
          rows={ov.bigWins.map((t) => ({
            id: t.id,
            who: who(t),
            userId: t.userId,
            line: `${formatUsd(t.stakeCents)} × ${t.odds.toFixed(2)}${t.freeBet ? " · free bet" : ""}`,
            amount: formatUsd(t.payoutCents),
          }))}
          empty="No winning tickets in the last 24 hours."
        />
      </Card>
    </div>
  );
}

function TicketList({
  rows,
  empty,
}: {
  rows: {
    id: number;
    who: string;
    userId: number;
    line: string;
    amount: string;
  }[];
  empty: string;
}) {
  if (!rows.length)
    return <p className="px-4 py-3 text-sm text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line text-sm">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-3 px-4 py-2">
          <span className="min-w-0">
            <Link
              href={`/bets/${r.id}`}
              className="font-semibold text-brand-600 hover:underline"
            >
              #{r.id}
            </Link>{" "}
            <Link href={`/users/${r.userId}`} className="hover:underline">
              {r.who}
            </Link>
            <span className="block text-xs text-muted">{r.line}</span>
          </span>
          <b className="ml-auto tabular-nums">{r.amount}</b>
        </li>
      ))}
    </ul>
  );
}

type Cash = {
  partnersInvestedCents: number;
  ownerInvestedCents: number;
  depositsCents: number;
  cashInCents: number;
  withdrawalsCents: number;
  pendingWithdrawalsCents: number;
  expensesCents: number;
  gatewayFeesCents: number;
  gatewayFeeBp: number;
  paidToPartnersCents: number;
  cashOutCents: number;
  cashCents: number;
  siteProfitTodayCents: number;
  siteProfitAllTimeCents: number;
  netProfitCents: number;
};

/** Owner only: money in, money out (taken off automatically), the cash left, and site profit. */
function CashCard({ c }: { c: Cash }) {
  const line = (label: string, cents: number, opts: { minus?: boolean; testid?: string; strong?: boolean } = {}) => (
    <li className={`flex justify-between gap-3 ${opts.strong ? "border-t border-line pt-2 font-bold" : ""}`}>
      <span className={opts.strong ? "" : "text-muted"}>{label}</span>
      <b className={`tabular-nums ${opts.minus ? "text-red-600" : ""}`} data-testid={opts.testid}>
        {opts.minus ? "− " : ""}
        {formatUsd(cents)}
      </b>
    </li>
  );
  const tone = (cents: number) => (cents < 0 ? "text-red-600" : "text-green-700");
  return (
    <section aria-label="Business cash" className="mb-4 grid gap-3 lg:grid-cols-3">
      <Card className="p-4 lg:col-span-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-bold">Business cash (all time)</h2>
          <Link href="/finance" className="text-sm font-semibold text-brand-600">Business finance</Link>
        </div>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <ul className="space-y-1.5 text-sm">
            <li className="text-xs font-bold uppercase tracking-wide text-green-700">Cash in</li>
            {line("Invested by partners", c.partnersInvestedCents, { testid: "cash-partners" })}
            {line("Invested by you (owner)", c.ownerInvestedCents)}
            {line("Players' deposits", c.depositsCents)}
            {line("Total cash in", c.cashInCents, { strong: true, testid: "cash-in" })}
          </ul>
          <ul className="space-y-1.5 text-sm">
            <li className="text-xs font-bold uppercase tracking-wide text-red-600">Taken off automatically</li>
            {line("Withdrawals paid to players", c.withdrawalsCents, { minus: true })}
            {line("Business expenses", c.expensesCents - c.gatewayFeesCents, { minus: true })}
            {line(`Payment gateway fees (${c.gatewayFeeBp / 100}% of deposits)`, c.gatewayFeesCents, { minus: true, testid: "cash-gateway" })}
            {line("Paid to partners", c.paidToPartnersCents, { minus: true })}
            {line("Total cash out", c.cashOutCents, { strong: true, minus: true, testid: "cash-out" })}
          </ul>
        </div>
        <p className="mt-4 flex items-baseline justify-between rounded-xl bg-surface px-4 py-3">
          <span className="font-bold">Cash the business should have now</span>
          <span className={`text-2xl font-black tabular-nums ${tone(c.cashCents)}`} data-testid="cash-now">{formatUsd(c.cashCents)}</span>
        </p>
        <p className="mt-2 text-xs text-muted">
          Cash in minus withdrawals, expenses and partner payments.
          {c.pendingWithdrawalsCents > 0 && <> {formatUsd(c.pendingWithdrawalsCents)} of withdrawals are waiting for approval and come off once sent.</>}
        </p>
      </Card>
      <Card className="p-4">
        <h2 className="font-bold">Site profit</h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li className="flex justify-between"><span className="text-muted">Today</span><b className={`tabular-nums ${tone(c.siteProfitTodayCents)}`}>{formatUsd(c.siteProfitTodayCents)}</b></li>
          <li className="flex justify-between"><span className="text-muted">All time</span><b className={`tabular-nums ${tone(c.siteProfitAllTimeCents)}`} data-testid="profit-all">{formatUsd(c.siteProfitAllTimeCents)}</b></li>
          <li className="flex justify-between text-muted"><span>Expenses (incl. gateway fees)</span><b className="tabular-nums text-red-600">− {formatUsd(c.expensesCents)}</b></li>
          <li className="flex justify-between border-t border-line pt-2 font-bold"><span>Profit after expenses</span><b className={`tabular-nums ${tone(c.netProfitCents)}`} data-testid="profit-net">{formatUsd(c.netProfitCents)}</b></li>
        </ul>
        <p className="mt-2 text-xs text-muted">Sportsbook and casino profit after bonuses and agent commission.</p>
      </Card>
    </section>
  );
}
