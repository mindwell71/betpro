'use client';

import { useActionState, useState, useTransition } from 'react';
import { saveOwnAviatorAction, setOwnAviatorVisibleAction, type SimpleState } from '../../actions';

export interface AviatorSettings {
  enabled: boolean;
  display_name: string;
  house_edge_percent: string;
  min_bet: string;
  max_bet: string;
  max_win: string;
  max_multiplier: string;
  round_stake_limit: string;
  betting_seconds: number;
  chat_enabled: boolean;
  updated_at: string | null;
}

const input = 'mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm';

export function AviatorSettingsForm({ initial }: { initial: AviatorSettings }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveOwnAviatorAction, {});
  const rtp = (100 - Number(initial.house_edge_percent)).toFixed(2);
  return (
    <form action={action} className="space-y-4 rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Aviator settings">
      <div className="flex flex-wrap gap-6">
        <label className="flex items-center gap-2 font-bold">
          <input type="checkbox" name="enabled" defaultChecked={initial.enabled} className="size-5" /> Game open for players
        </label>
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" name="chat_enabled" defaultChecked={initial.chat_enabled} className="size-5" /> Chat in the game
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-semibold">
          House edge (%)
          <input name="house_edge_percent" type="number" min={0} max={50} step="0.01" required defaultValue={initial.house_edge_percent} className={input} />
          <span className="text-xs font-normal text-muted">
            Now {initial.house_edge_percent}%: players get back {rtp}% of stakes on average. Applies from the next round; each round shows the edge it used.
          </span>
        </label>
        <label className="text-sm font-semibold">
          Name players see
          <input name="display_name" maxLength={40} required defaultValue={initial.display_name} className={input} />
        </label>
        <label className="text-sm font-semibold">
          Minimum bet ($)
          <input name="min_bet" type="number" min={0.01} step="0.01" required defaultValue={initial.min_bet} className={input} />
        </label>
        <label className="text-sm font-semibold">
          Maximum bet ($)
          <input name="max_bet" type="number" min={0.01} step="0.01" required defaultValue={initial.max_bet} className={input} />
        </label>
        <label className="text-sm font-semibold">
          Most one bet can win ($)
          <input name="max_win" type="number" min={0.01} step="0.01" required defaultValue={initial.max_win} className={input} />
          <span className="text-xs font-normal text-muted">A bet that reaches it is cashed out there.</span>
        </label>
        <label className="text-sm font-semibold">
          Highest multiplier (×)
          <input name="max_multiplier" type="number" min={2} step="0.01" required defaultValue={initial.max_multiplier} className={input} />
        </label>
        <label className="text-sm font-semibold">
          Total stakes one round takes ($)
          <input name="round_stake_limit" type="number" min={0.01} step="0.01" required defaultValue={initial.round_stake_limit} className={input} />
        </label>
        <label className="text-sm font-semibold">
          Betting time before take-off (seconds)
          <input name="betting_seconds" type="number" min={3} max={30} step={1} required defaultValue={initial.betting_seconds} className={input} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {pending ? 'Saving…' : 'Save settings'}
        </button>
        {state.ok && (
          <span role="status" className="text-sm font-semibold text-green-700">
            {state.ok}
          </span>
        )}
        {state.error && (
          <span role="alert" className="text-sm text-red-600">
            {state.error}
          </span>
        )}
      </div>
    </form>
  );
}

/** The big switch: show or hide the game on the website (Casino and the Aviator page). */
export function VisibleSwitch({ visible }: { visible: boolean }) {
  const [on, setOn] = useState(visible);
  const [msg, setMsg] = useState<SimpleState>({});
  const [pending, start] = useTransition();
  const flip = () =>
    start(async () => {
      const r = await setOwnAviatorVisibleAction(!on);
      setMsg(r);
      if (r.ok) setOn(!on);
    });
  return (
    <div className={`mb-5 flex flex-wrap items-center gap-4 rounded-2xl p-4 ring-2 ${on ? 'bg-green-50 ring-green-400' : 'bg-red-50 ring-red-300'}`} data-testid="aviator-visible">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Show the game on the website"
        onClick={flip}
        disabled={pending}
        className={`relative h-10 w-20 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-green-600' : 'bg-gray-400'}`}
      >
        <span className={`absolute top-1 size-8 rounded-full bg-white shadow transition-all ${on ? 'left-11' : 'left-1'}`} />
      </button>
      <div>
        <p className="text-lg font-black">{on ? 'ON: shown on the website' : 'OFF: hidden from the website'}</p>
        <p className="text-sm text-muted">{on ? 'Players see it in Casino → Crash & flying games and on the Aviator page.' : 'Players cannot see or open it. Bets already riding still settle.'}</p>
      </div>
      {msg.ok && <span role="status" className="text-sm font-semibold text-green-700">{msg.ok}</span>}
      {msg.error && <span role="alert" className="text-sm text-red-600">{msg.error}</span>}
    </div>
  );
}
