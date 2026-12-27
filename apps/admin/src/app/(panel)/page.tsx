import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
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
import { type Bank } from "@/components/bank-card";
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
  const matchTiles = [
    { label: "Live now", value: stats.events.live, href: "/matches?status=live" },
    { label: "Upcoming matches", value: stats.events.scheduled, href: "/matches?status=scheduled" },
  ];
  const leagueTiles = [
    { label: "Active sports", value: stats.activeSports, href: "/sports" },
    { label: "Active leagues", value: stats.activeCompetitions, href: "/competitions" },
  ];
  const up = h?.status === "ok";
  const nothing = isStaff && !["dash_players", "dash_money", "dash_risk", "dash_matches", "dash_activity"].some(part) && !showTodo && !sync;
  const yest = (v: string) => <span className="block text-xs text-muted">Yesterday {v}</span>;
  const [cash, bank] = await Promise.all([cashP, bankP]);
  const o = ov?.openBets;

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Today at a glance. Details are in each section of the menu." />

      {/* Players first: registered (blue) and new today (green). */}
      {part("dash_players") && (
        <Section title="Players" more={can("players") ? { href: "/users", label: "All players" } : undefined}>
          <Big label="Registered players" value={stats.registeredPlayers.toLocaleString("en-US")} tone="solid-blue" testid="dash-registered" />
          <Big label="New players today" value={stats.newPlayersToday.toLocaleString("en-US")} tone="solid-green" testid="dash-new-today" />
          <Big label="Their balances" value={formatUsd(stats.playersBalanceCents)} testid="dash-balances" />
        </Section>
      )}

      {(!isStaff || can("bets")) && <TicketSearch />}

      {nothing && (
        <Card className="mb-4 p-4 text-sm text-muted" data-testid="dash-empty">
          Nothing has been chosen for your Dashboard yet. Use the menu to open your sections.
        </Card>
      )}

      {/* 1. What is waiting for someone */}
      {showTodo && (
        <Card className={`mb-5 p-4 ${todo.length ? "border-amber-300 bg-amber-50" : ""}`}>
          <h2 className="flex items-center gap-2 font-bold">
            {todo.length ? <AlertTriangle className="size-5 text-amber-600" aria-hidden /> : <CheckCircle2 className="size-5 text-green-600" aria-hidden />} Needs attention
          </h2>
          {todo.length ? (
            <ul className="mt-2 grid gap-1.5 text-sm sm:grid-cols-2" data-testid="dash-todo">
              {todo.map((t) => (
                <li key={t.href}>
                  <Link href={t.href} className="font-semibold text-brand-600 hover:underline">
                    <b className="tabular-nums">{t.n}</b> {t.text}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted">All clear: nothing is waiting.</p>
          )}
        </Card>
      )}

      {/* 2. Today's money */}
      {today && yesterday && (
        <Section title="Today" more={can("analytics") ? { href: "/analytics", label: "Full analytics" } : undefined}>
          <Big label="Money in (deposits)" value={formatUsd(today.money.depositsAfterFeesCents ?? today.money.depositsCents)} testid="kpi-in">
            {yest(formatUsd(yesterday.money.depositsAfterFeesCents ?? yesterday.money.depositsCents))}
          </Big>
          <Big label="Money out (withdrawals sent)" value={formatUsd(today.money.withdrawalsCents)} testid="kpi-out">
            {yest(formatUsd(yesterday.money.withdrawalsCents))}
          </Big>
          <Big label="Staked (sports + casino)" value={formatUsd(today.totalStakesCents ?? today.sportsbook.stakesCents)} testid="kpi-staked">
            {yest(formatUsd(yesterday.totalStakesCents ?? yesterday.sportsbook.stakesCents))}
          </Big>
          <Big label="Profit" value={formatUsd(today.profit.siteProfitCents)} tone={today.profit.siteProfitCents < 0 ? "bad" : "good"} testid="kpi-profit">
            {yest(formatUsd(yesterday.profit.siteProfitCents))}
          </Big>
        </Section>
      )}

      {/* 3. The business's money (owner) */}
      {bank && (
        <Section title="Money" more={{ href: "/finance#bank", label: "Business finance" }}>
          {bank.check && bank.balanceCents !== null ? (
            <>
              <Big label="Money in the business" value={formatUsd(bank.ownCents ?? bank.balanceCents)} tone={(bank.ownCents ?? bank.balanceCents) < 0 ? "bad" : "good"} testid="bank-own">
                <span className="block text-xs text-muted">Players&apos; money taken off</span>
              </Big>
              <Big label="Players' money (not yours)" value={formatUsd(bank.owed?.totalCents ?? 0)} testid="bank-owed" />
              <Big label="Total held (incl. players)" value={formatUsd(bank.balanceCents)} testid="bank-now" />
              {cash && <Big label="Profit after expenses (all time)" value={formatUsd(cash.netProfitCents)} tone={cash.netProfitCents < 0 ? "bad" : "good"} testid="money-profit" />}
            </>
          ) : (
            <Card className="col-span-full p-4 text-sm">
              Type the money in the business once (bank, EcoCash and cash) and the site keeps it up to date.{" "}
              <Link href="/finance#bank" className="font-bold text-brand-600 underline">Set it in Business finance</Link>
            </Card>
          )}
        </Section>
      )}


      {/* 5. Open bets */}
      {o && (
        <Section title="Open bets" more={can("bets") ? { href: "/bets?status=open", label: "See them" } : undefined}>
          <Big label="Open tickets" value={String(o.tickets)} />
          <Big label="Staked on them" value={formatUsd(o.stakesCents)} />
          <Big label="Most we could pay" value={formatUsd(o.liabilityCents)} tone={o.liabilityCents > 0 ? "bad" : undefined} testid="dash-liability" />
        </Section>
      )}

      {/* 6. Matches */}
      {part("dash_matches") && (
        <Section title="Matches" more={can("matches") ? { href: "/matches", label: "All matches" } : undefined}>
          {[...matchTiles.slice(0, 2), ...leagueTiles].map((t) => (
            <Link key={t.label} href={t.href} className="rounded-xl bg-white p-3 ring-1 ring-line hover:ring-brand-500">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t.label}</p>
              <p className="mt-1 text-2xl font-black tabular-nums">{t.value}</p>
            </Link>
          ))}
        </Section>
      )}

      {/* Everything else, closed until opened. */}
      {(ov || sync || part("dash_activity") || cash) && (
        <details className="mt-6 rounded-2xl border border-line bg-white" data-testid="dash-more">
          <summary className="cursor-pointer select-none px-4 py-3 font-bold">More details</summary>
          <div className="space-y-4 border-t border-line p-4">
            {ov && <RiskAndFunds ov={ov} />}
            {cash && <CashCard c={cash} />}
            <div className="grid gap-4 lg:grid-cols-3">
              {sync && <SyncPanel s={sync} writable={isStaff ? staffAllowed(me.permissions, "matches", "manage") : canWrite(me.role)} />}
              {part("dash_activity") && (
                <Card className="p-4">
                  <h2 className="font-bold">System status</h2>
                  <ul className="mt-3 space-y-2 text-sm">
                    <li className="flex justify-between"><span>API</span><span className={up ? "font-semibold text-green-700" : "font-semibold text-red-600"}>{h ? (up ? "Online" : "Degraded") : "Unreachable"}</span></li>
                    <li className="flex justify-between"><span>Database</span><span className={h?.db === "up" ? "font-semibold text-green-700" : "font-semibold text-red-600"}>{h?.db === "up" ? "Online" : "Down"}</span></li>
                    {sync && <li className="flex justify-between"><span>Sports data feed</span><span className={`font-semibold ${sync.configured ? "text-green-700" : "text-amber-700"}`}>{sync.configured ? "Connected" : "Not connected"}</span></li>}
                    <li className="flex justify-between"><span>Active admins</span><span className="font-semibold">{stats.activeAdmins}</span></li>
                  </ul>
                </Card>
              )}
              {part("dash_activity") && (
                <Card className="lg:col-span-2">
                  <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <h2 className="font-bold">Recent activity</h2>
                    {can("audit") && <Link href="/audit" className="text-sm font-semibold text-brand-600">View all</Link>}
                  </div>
                  <ul className="divide-y divide-line text-sm">
                    {audit.data.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5">
                        <span className="font-mono text-xs text-muted"><LocalTime iso={r.createdAt} /></span>
                        <span className="font-semibold">{r.action}</span>
                        {r.entity && <span className="text-muted">{r.entity} #{r.entityId}</span>}
                        <span className="ml-auto text-xs text-muted">{r.adminEmail ?? "unknown"}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          </div>
        </details>
      )}
    </>
  );
}

/** A titled group of big numbers. */
function Section({ title, more, children }: { title: string; more?: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mb-5">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-sm font-black uppercase tracking-wide text-muted">{title}</h2>
        {more && <Link href={more.href} className="text-sm font-semibold text-brand-600">{more.label} →</Link>}
      </div>
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">{children}</div>
    </section>
  );
}

/** One big, plainly labelled number. */
function Big({ label, value, tone, testid, children }: { label: string; value: string; tone?: "good" | "bad" | "brand" | "solid-blue" | "solid-green"; testid?: string; children?: React.ReactNode }) {
  const solid = tone === "solid-blue" ? "bg-brand-600" : tone === "solid-green" ? "bg-green-600" : null;
  const color = solid ? "text-white" : tone === "good" ? "text-green-700" : tone === "bad" ? "text-red-600" : tone === "brand" ? "text-brand-700" : "text-ink";
  return (
    <div className={`rounded-xl p-3 ${solid ? `${solid} shadow-sm` : "bg-white ring-1 ring-line"}`}>
      <p className={`text-xs font-semibold uppercase tracking-wide ${solid ? "text-white/85" : "text-muted"}`}>{label}</p>
      <p className={`mt-1 text-2xl font-black tabular-nums ${color}`} data-testid={testid}>{value}</p>
      {children}
    </div>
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
              data-testid="more-liability"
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
