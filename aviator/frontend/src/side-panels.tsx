import { useEffect, useState } from 'react';
import { BsCheckCircleFill, BsShieldCheck, BsXCircleFill, BsXLg } from 'react-icons/bs';
import { api } from './api';
import { crashTone, fmtX, money, verifyRound, type Bet, type Round } from './game';

// Rows drawn at once; the header still counts every bet.
const LIST_LIMIT = 150;

/** The round's bets or the player's own history. */
type ListBet = Bet & { created_at?: string; crash_point?: string | null };

function BetRows({ bets, empty }: { bets: ListBet[]; empty: string }) {
  return (
    <>
      <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 px-4 pb-1 text-[10.5px] font-bold uppercase text-white/40">
        <span>Player</span><span className="text-right">Bet</span><span className="text-right">X</span><span className="text-right">Win</span>
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {bets.length === 0 && <li className="px-2 py-6 text-center text-xs text-white/40">{empty}</li>}
        {bets.slice(0, LIST_LIMIT).map((b) => (
          <li key={b.id} className={`grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-3 rounded-lg px-2 py-1.5 text-xs ${
            b.status === 'cashed' ? 'bg-[#123405] ring-1 ring-[#427f00]' : 'bg-[#101011]'
          }`}>
            <span className="flex min-w-0 items-center gap-1.5">
              <Avatar name={b.player} />
              <span className="truncate font-semibold">{b.player}</span>
            </span>
            <span className="text-right tabular-nums">{money(b.stake)}</span>
            <span className={`text-right font-bold tabular-nums ${b.cashout_multiplier ? 'text-[#913ef8]' : 'text-white/30'}`}>
              {b.cashout_multiplier ? fmtX(b.cashout_multiplier) : '—'}
            </span>
            <span className="text-right font-bold tabular-nums">{b.status === 'cashed' ? money(b.payout) : '—'}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A small round badge with the player's initial, in a colour picked from the name. */
export function Avatar({ name, size = 'sm' }: { name: string; size?: 'sm' | 'md' }) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-black text-white ring-2 ring-[#1b1c1d] ${size === 'md' ? 'size-7 text-xs' : 'size-5 text-[10px]'}`}
      style={{ background: `hsl(${h} 65% 42%)` }}>
      {(name.replace(/[^A-Za-z0-9]/g, '')[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** The round's bets, the previous round, the biggest wins, or the player's own history. */
export function BetsList({ bets, loggedIn }: { bets: Bet[]; loggedIn: boolean }) {
  const [tab, setTab] = useState<'all' | 'previous' | 'top' | 'mine'>('all');
  const [mine, setMine] = useState<(Bet & { created_at: string; crash_point: string | null })[] | null>(null);
  const [previous, setPrevious] = useState<{ round: { id: number; crash_point: string } | null; bets: Bet[] } | null>(null);
  const [period, setPeriod] = useState<'day' | 'month' | 'year'>('day');
  const [top, setTop] = useState<ListBet[] | null>(null);
  useEffect(() => {
    let live = true;
    if (tab === 'mine' && loggedIn) void api<{ results: NonNullable<typeof mine> }>('/my-bets/').then((r) => { if (live && r.data) setMine(r.data.results); });
    if (tab === 'previous') void api<NonNullable<typeof previous>>('/rounds/previous/').then((r) => { if (live && r.data) setPrevious(r.data); });
    if (tab === 'top') void api<{ results: ListBet[] }>(`/top/?period=${period}`).then((r) => { if (live && r.data) setTop(r.data.results); });
    return () => { live = false; };
  }, [tab, loggedIn, period]);
  const total = bets.reduce((s, b) => s + Number(b.stake), 0);
  return (
    <section className="flex h-full min-h-0 flex-col rounded-2xl border border-[#2c2d30] bg-[#1b1c1d] text-white">
      <div className="m-2 flex rounded-full border border-[#2c2d30] bg-[#141516] p-0.5 text-xs font-bold">
        {([['all', 'All bets'], ['previous', 'Previous'], ['top', 'Top'], ['mine', 'My bets']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`flex-1 rounded-full py-1.5 ${tab === id ? 'bg-[#2c2d30]' : 'text-white/60'}`}>{label}</button>
        ))}
      </div>
      {tab === 'all' && (
        <>
          <div className="flex justify-between px-4 pb-2 text-[11px] font-semibold text-white/50">
            <span>{bets.length} bet{bets.length === 1 ? '' : 's'} this round</span>
            <span>{money(total)} staked</span>
          </div>
          <BetRows bets={bets} empty="No bets yet this round." />
        </>
      )}
      {tab === 'previous' && (
        <>
          <div className="flex justify-between px-4 pb-2 text-[11px] font-semibold text-white/50">
            <span>Last round</span>
            {previous?.round && <span className={`rounded-full px-2 font-extrabold ${crashTone(Number(previous.round.crash_point))}`}>{fmtX(previous.round.crash_point)}</span>}
          </div>
          <BetRows bets={previous?.bets ?? []} empty={previous ? 'Nobody bet on the last round.' : 'Loading…'} />
        </>
      )}
      {tab === 'top' && (
        <>
          <div className="mx-auto mb-2 flex w-fit gap-1 text-[11px] font-bold">
            {([['day', 'Day'], ['month', 'Month'], ['year', 'Year']] as const).map(([id, label]) => (
              <button key={id} onClick={() => setPeriod(id)} className={`rounded-full px-3 py-0.5 ${period === id ? 'bg-[#2c2d30] text-white' : 'text-white/50'}`}>{label}</button>
            ))}
          </div>
          <BetRows bets={top ?? []} empty={top ? 'No wins yet.' : 'Loading…'} />
        </>
      )}
      {tab === 'mine' && (
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2 pb-2">
          {!loggedIn && <li className="px-2 py-6 text-center text-xs text-white/40">Open the game from your account to see your bets.</li>}
          {loggedIn && (mine ?? []).length === 0 && <li className="px-2 py-6 text-center text-xs text-white/40">No bets yet.</li>}
          {(mine ?? []).map((b) => (
            <li key={b.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 rounded-lg bg-[#101011] px-2 py-1.5 text-xs">
              <span className="text-white/50">{new Date(b.created_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
              <span>{money(b.stake)}{b.cashout_multiplier ? ` · ${fmtX(b.cashout_multiplier)}` : ''}</span>
              <span className={`font-bold ${b.status === 'cashed' ? 'text-[#22c55e]' : b.status === 'lost' ? 'text-white/40' : 'text-white/70'}`}>
                {b.status === 'cashed' ? money(b.payout) : b.status === 'lost' ? `Lost${b.crash_point ? ` @ ${fmtX(b.crash_point)}` : ''}` : b.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Players in this round, shown on the flight screen. */
export function PlayersBadge({ bets }: { bets: Bet[] }) {
  const names = [...new Set(bets.map((b) => b.player))];
  if (names.length === 0) return null;
  return (
    <div className="pointer-events-none absolute bottom-3 right-3 flex items-center gap-2 rounded-full bg-black/55 py-1 pl-1 pr-3 text-sm font-bold text-white backdrop-blur" data-testid="players-badge">
      <span className="flex -space-x-2">{names.slice(0, 3).map((n) => <Avatar key={n} name={n} size="md" />)}</span>
      <span className="tabular-nums">{names.length.toLocaleString()}</span>
    </div>
  );
}

/** Recent crash points; tapping one opens its fairness check. */
export function HistoryStrip({ history }: { history: { id: number; crash_point: string }[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  return (
    <>
      <div className="relative">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pr-12">
          {history.map((h) => (
            <button key={h.id} onClick={() => setOpen(h.id)}
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${crashTone(Number(h.crash_point))}`}>
              {fmtX(h.crash_point)}
            </button>
          ))}
        </div>
        <button onClick={() => setAll((v) => !v)} aria-label="All recent results" aria-expanded={all}
          className="absolute right-0 top-1/2 -translate-y-1/2 rounded-full bg-[#2c2d30] px-3 py-0.5 text-sm font-black leading-5 text-white shadow-[-8px_0_12px_#0e0e0f]">
          {all ? '×' : '•••'}
        </button>
      </div>
      {all && (
        <div className="mt-2 rounded-2xl border border-[#2c2d30] bg-[#1b1c1d] p-3">
          <p className="mb-2 text-xs font-bold uppercase text-white/50">Round history</p>
          <div className="flex flex-wrap gap-1.5">
            {history.map((h) => (
              <button key={h.id} onClick={() => setOpen(h.id)}
                className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${crashTone(Number(h.crash_point))}`}>
                {fmtX(h.crash_point)}
              </button>
            ))}
          </div>
        </div>
      )}
      {open !== null && <FairnessModal roundId={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function FairnessModal({ roundId, onClose }: { roundId: number; onClose: () => void }) {
  const [round, setRound] = useState<Round | null>(null);
  const [check, setCheck] = useState<{ hash: boolean; crash: number } | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data } = await api<Round>(`/rounds/${roundId}/`);
      if (!live || !data) return;
      setRound(data);
      if (!window.isSecureContext) return;
      const result = await verifyRound(data);
      if (live) setCheck({ hash: result.hashOk, crash: result.crash });
    })();
    return () => { live = false; };
  }, [roundId]);

  const matches = check && round && check.hash && Math.abs(check.crash - Number(round.crash_point)) < 0.005;
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-t-2xl border border-[#2c2d30] bg-[#1b1c1d] p-5 text-white sm:rounded-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Fairness check">
        <div className="mb-4 flex items-center gap-2">
          <BsShieldCheck className="text-[#22c55e]" size={18} />
          <h2 className="flex-1 font-extrabold">Round {roundId} — fairness check</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-white/60 hover:bg-white/10"><BsXLg size={13} /></button>
        </div>
        {!round ? <p className="text-sm text-white/60">Loading…</p> : (
          <div className="space-y-3 text-sm">
            <Row label="Crash point" value={fmtX(round.crash_point)} />
            <Row label="Seed hash (published before betting)" value={round.seed_hash} mono />
            <Row label="Server seed (revealed after the crash)" value={round.server_seed ?? ''} mono />
            <Row label="House edge" value={`${Number(round.house_edge_percent).toFixed(2)}% (RTP ${(100 - Number(round.house_edge_percent)).toFixed(2)}%)`} />
            <div className={`flex items-center gap-2 rounded-xl px-3 py-2.5 font-bold ${matches ? 'bg-[#22c55e]/15 text-[#22c55e]' : 'bg-white/5 text-white/70'}`}>
              {check ? (matches ? <BsCheckCircleFill /> : <BsXCircleFill />) : null}
              {!window.isSecureContext ? 'Open the game over HTTPS to check in your browser.'
                : !check ? 'Checking in your browser…'
                : matches ? 'Verified: the seed matches its hash and gives this exact crash point.'
                : 'This round doesn’t verify — please contact support.'}
            </div>
            <p className="text-xs leading-relaxed text-white/50">
              How it works: crash = floor(100 × (1 − edge) ÷ (1 − r)) ÷ 100, where r is the first 52 bits of
              HMAC-SHA256(server seed, “jet:{roundId}”) ÷ 2⁵². The seed’s hash is shown before any bet, so the
              result can’t be changed after bets come in.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-wide text-white/40">{label}</p>
      <p className={`break-all ${mono ? 'font-mono text-xs' : 'font-bold'}`}>{value}</p>
    </div>
  );
}
