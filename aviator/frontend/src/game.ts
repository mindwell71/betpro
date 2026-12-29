import { useCallback, useEffect, useRef, useState } from 'react';
import { api, loggedIn, notifyHost, sessionReady, setHostOrigins } from './api';

export interface GameSettings {
  enabled: boolean;
  display_name: string;
  currency: string;
  rtp_percent: string;
  min_bet: string;
  max_bet: string;
  max_win: string;
  max_multiplier: string;
  betting_seconds: number;
  rate: number;
  chat_enabled: boolean;
  host_origins: string[];
}

export interface Round {
  id: number;
  status: 'betting' | 'flying' | 'crashed';
  seed_hash: string;
  betting_ends_at: string;
  started_at: string | null;
  crashed_at: string | null;
  crash_point: string | null;
  server_seed: string | null;
  house_edge_percent: string;
  max_multiplier: string;
}

export interface Bet {
  id: number;
  round: number;
  player: string;
  slot: number;
  stake: string;
  status: 'active' | 'cashed' | 'lost' | 'refunded';
  cashout_multiplier: string | null;
  payout: string;
  auto_cashout?: string | null;
}

export interface ChatMessage { id: number; kind: 'chat' | 'win'; name: string; body: string; at: string }

interface GameState {
  settings: GameSettings;
  round: Round | null;
  server_time: string;
  history: { id: number; crash_point: string }[];
  bets: Bet[];
  my_bets: Bet[];
}

let currency = 'USD';
export const money = (v: number | string) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(v)); }
  catch { return `${Number(v).toFixed(2)} ${currency}`; }
};

/** Multiplier after `seconds` of flight, the same curve the server pays on. */
export function multiplierAt(seconds: number, rate: number): number {
  return seconds <= 0 ? 1 : Math.floor(Math.exp(rate * seconds) * 100) / 100;
}

export function fmtX(v: number | string | null | undefined): string {
  return `${Number(v ?? 0).toFixed(2)}x`;
}

export function crashTone(x: number): string {
  if (x >= 10) return 'text-[#c017b4] bg-black/50';
  if (x >= 2) return 'text-[#913ef8] bg-black/50';
  return 'text-[#34b4ff] bg-black/50';
}

/** Re-derive a finished round's crash point from its revealed seed, as the server
 * does. Needs HTTPS (or localhost): browsers offer no crypto elsewhere. */
export async function verifyRound(r: Round): Promise<{ hashOk: boolean; crash: number }> {
  const enc = new TextEncoder();
  const seed = enc.encode(r.server_seed ?? '');
  const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.importKey('raw', seed, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`jet:${r.id}`)));
  const u = parseInt(digest.slice(0, 13), 16) / 2 ** 52;
  const raw = Math.floor((100 * (1 - Number(r.house_edge_percent) / 100)) / (1 - u)) / 100;
  return {
    hashOk: hex(await crypto.subtle.digest('SHA-256', seed)) === r.seed_hash,
    crash: Math.max(1, Math.min(raw, Number(r.max_multiplier))),
  };
}

interface Frame {
  type: 'round' | 'crash' | 'bet' | 'cashout' | 'cancel' | 'paused' | 'tick' | 'chat' | 'chat_hide';
  round?: Round | number;
  bet?: Bet | number;
  server_time?: string;
  message?: ChatMessage;
  id?: number;
}

/** One WebSocket with keepalive and reconnect. `onOpen` runs on every (re)connect. */
function connect(onFrame: (f: Frame) => void, onOpen: () => void): () => void {
  let ws: WebSocket;
  let ping: number | undefined;
  let retry: number | undefined;
  let delay = 1000;
  let closed = false;
  const open = () => {
    ws = new WebSocket(`${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`);
    ws.onopen = () => {
      delay = 1000;
      ping = window.setInterval(() => ws.send('ping'), 25000);
      onOpen();
    };
    ws.onmessage = (e) => { if (!closed) onFrame(JSON.parse(String(e.data)) as Frame); };
    ws.onclose = () => {
      window.clearInterval(ping);
      if (closed) return;
      // Spread out, so a restart doesn't bring every player back in the same instant.
      retry = window.setTimeout(open, delay * (0.5 + Math.random()));
      delay = Math.min(delay * 2, 30000);
    };
  };
  open();
  return () => { closed = true; window.clearTimeout(retry); window.clearInterval(ping); ws.close(); };
}

const byStake = (a: Bet, b: Bet) => Number(b.stake) - Number(a.stake);
const merge = (list: Bet[], bet: Bet) => list.map((b) => (b.id === bet.id ? { ...b, ...bet } : b));
const upsert = (list: Bet[], bet: Bet) => (list.some((b) => b.id === bet.id) ? merge(list, bet) : [...list, bet].sort(byStake));

function apply(prev: GameState, f: Frame): GameState {
  if ((f.type === 'round' || f.type === 'crash') && typeof f.round === 'object') {
    const round = f.round;
    const fresh = round.id !== prev.round?.id;
    const settle = (list: Bet[]) => (fresh ? [] : f.type === 'round' ? list
      : list.map((b) => (b.status === 'active' ? { ...b, status: 'lost' as const } : b)));
    return {
      ...prev, round, bets: settle(prev.bets), my_bets: settle(prev.my_bets),
      settings: { ...prev.settings, enabled: true },
      history: f.type === 'crash'
        ? [{ id: round.id, crash_point: round.crash_point ?? '1.00' }, ...prev.history.filter((h) => h.id !== round.id)].slice(0, 40)
        : prev.history,
    };
  }
  if ((f.type === 'bet' || f.type === 'cashout') && typeof f.bet === 'object' && f.bet.round === prev.round?.id) {
    return { ...prev, bets: upsert(prev.bets, f.bet), my_bets: merge(prev.my_bets, f.bet) };
  }
  if (f.type === 'cancel') return { ...prev, bets: prev.bets.filter((b) => b.id !== f.bet) };
  if (f.type === 'paused') return { ...prev, settings: { ...prev.settings, enabled: false } };
  return prev;
}

/**
 * Live game state: a snapshot on every (re)connect, then realtime frames. The
 * service sends a frame at least every few seconds, so polling starts only when
 * the socket goes quiet. `now()` is the server clock.
 */
export function useGame() {
  const [state, setState] = useState<GameState | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [player, setPlayer] = useState(false);
  const offset = useRef(0);       // server time - local time, ms
  const heard = useRef(0);        // when the last frame or poll was
  const mine = useRef<Set<number>>(new Set());

  const now = useCallback(() => Date.now() + offset.current, []);

  const load = useCallback(async () => {
    heard.current = Date.now();
    await sessionReady;
    const res = await api<GameState>('/state/');
    setPlayer(loggedIn());
    if (!res.data) { setError(res.error ?? null); return; }
    const data = res.data;
    currency = data.settings.currency;
    setHostOrigins(data.settings.host_origins);
    offset.current = Date.parse(data.server_time) - Date.now();
    for (const b of data.my_bets) mine.current.add(b.id);
    setState(data);
    setError(null);
  }, []);

  const refreshBalance = useCallback(async () => {
    await sessionReady;
    if (!loggedIn()) return;
    const res = await api<{ balance: string | null }>('/balance/');
    if (res.data?.balance) setBalance(res.data.balance);
  }, []);

  const loadChat = useCallback(async () => {
    const res = await api<{ messages: ChatMessage[] }>('/chat/');
    if (res.data) setMessages(res.data.messages);
  }, []);

  useEffect(() => connect((f) => {
    heard.current = Date.now();
    if (f.server_time) offset.current = Date.parse(f.server_time) - Date.now();
    if (f.type === 'chat' && f.message) {
      const m = f.message;
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m].slice(-100)));
      return;
    }
    if (f.type === 'chat_hide') { setMessages((prev) => prev.filter((x) => x.id !== f.id)); return; }
    if (f.type === 'tick') return;
    setState((prev) => (prev ? apply(prev, f) : prev));
    // An auto cash-out of this player's: the host is paid a moment later.
    if (f.type === 'cashout' && typeof f.bet === 'object' && mine.current.has(f.bet.id)) {
      window.setTimeout(() => { void refreshBalance(); notifyHost('balance-changed'); }, 1500);
    }
  }, () => { void load(); void loadChat(); }), [load, loadChat, refreshBalance]);

  useEffect(() => {
    void load(); void refreshBalance();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - heard.current > 6000) void load();
    }, 1000);
    const money = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshBalance(); }, 30000);
    // A hidden tab's timers and socket may have slept: catch up on return.
    const back = () => { if (document.visibilityState === 'visible') { void load(); void refreshBalance(); } };
    document.addEventListener('visibilitychange', back);
    return () => { window.clearInterval(poll); window.clearInterval(money); document.removeEventListener('visibilitychange', back); };
  }, [load, refreshBalance]);

  const act = useCallback(async (path: string, body: unknown = {}): Promise<{ error?: string }> => {
    const res = await api<{ bet: Bet; balance: string | null }>(path, body);
    setPlayer(loggedIn());
    if (!res.data) { void load(); return { error: res.error }; }     // the answer may have been lost, not the bet
    const { bet, balance: after } = res.data;
    mine.current.add(bet.id);
    if (after) setBalance(after);
    else window.setTimeout(() => void refreshBalance(), 3000);
    setState((prev) => {
      if (!prev || bet.round !== prev.round?.id) return prev;
      const put = (list: Bet[]) => (bet.status === 'refunded' ? list.filter((b) => b.id !== bet.id) : upsert(list, bet));
      return { ...prev, bets: put(prev.bets), my_bets: put(prev.my_bets) };
    });
    notifyHost('balance-changed');
    return {};
  }, [load, refreshBalance]);

  return {
    state, balance, messages, error, now, player,
    placeBet: (slot: number, stake: string, auto: string | null) => act('/bets/', { slot, stake, auto_cashout: auto }),
    cancelBet: (id: number) => act(`/bets/${id}/cancel/`),
    cashOut: (id: number) => act(`/bets/${id}/cashout/`),
    // The message comes back to everyone, its sender included, as a frame.
    sendChat: async (body: string) => {
      const res = await api<{ message: ChatMessage }>('/chat/', { body });
      return { error: res.error };
    },
  };
}
