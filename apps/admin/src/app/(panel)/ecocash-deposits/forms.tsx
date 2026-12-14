'use client';

import { useActionState, useState } from 'react';
import { decideManualDepositAction, saveManualDepositSettingsAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

export interface ManualSettings {
  enabled: boolean;
  number: string;
  accountName: string;
  numbers: { number: string; accountName: string }[];
  minCents: number;
  maxCents: number;
  instantCredit: boolean;
  instantMaxCents: number;
  maxPendingCents: number;
  maxPendingCount: number;
  noInstantAfterRejections: number;
}

/** Approve after finding the payment on the EcoCash statement; reject when it is not there. */
export function Decide({ id, reverseCents }: { id: number; reverseCents: string }) {
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [approveState, approve, approving] = useActionState<SimpleState, FormData>(decideManualDepositAction.bind(null, id, 'approve'), {});
  const [rejectState, reject, rejecting] = useActionState<SimpleState, FormData>(decideManualDepositAction.bind(null, id, 'reject'), {});
  const state = mode === 'reject' ? rejectState : approveState;
  if (!mode)
    return (
      <div className="flex gap-2">
        <button onClick={() => setMode('approve')} className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white">Approve</button>
        <button onClick={() => setMode('reject')} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-red-600 ring-1 ring-red-200">Reject</button>
      </div>
    );
  return (
    <form action={mode === 'approve' ? approve : reject} className="flex w-64 flex-col gap-1.5">
      <FormMessages state={state} />
      {mode === 'approve' ? (
        <input name="note" maxLength={300} placeholder="Note (optional)" aria-label={`Note for deposit ${id}`} className="rounded border border-line px-2 py-1 text-xs" />
      ) : (
        <>
          <input name="note" required minLength={3} maxLength={300} placeholder="Reason (the player sees this)" aria-label={`Reason for rejecting deposit ${id}`} className="rounded border border-line px-2 py-1 text-xs" />
          <p className="text-xs text-red-700">Takes back {reverseCents} from the player.</p>
        </>
      )}
      <div className="flex gap-1.5">
        <button disabled={approving || rejecting} className={`flex-1 rounded px-2 py-1 text-xs font-bold text-white disabled:opacity-50 ${mode === 'approve' ? 'bg-green-600' : 'bg-red-600'}`}>
          {mode === 'approve' ? 'Found on statement: approve' : 'Reject & take back'}
        </button>
        <button type="button" onClick={() => setMode(null)} className="rounded px-2 py-1 text-xs text-muted ring-1 ring-line">Back</button>
      </div>
    </form>
  );
}

export function SettingsForm({ s, disabled }: { s: ManualSettings; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveManualDepositSettingsAction, {});
  const usd = (c: number) => c / 100;
  const n = 'mt-1 block w-full rounded-md border border-line bg-white px-2 py-1.5 text-sm tabular-nums';
  return (
    <form action={action} aria-label="EcoCash deposit settings" className="space-y-3">
      <FormMessages state={state} />
      <div className="flex flex-wrap gap-4 text-sm font-semibold">
        <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={s.enabled} disabled={disabled} className="size-4" /> Players can deposit by sending EcoCash and pasting the SMS</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="instantCredit" defaultChecked={s.instantCredit} disabled={disabled} className="size-4" /> Credit at once (locked until checked)</label>
      </div>
      <Numbers initial={s.numbers} active={s.number} disabled={disabled} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-semibold">Minimum ($)<input name="minUsd" type="number" min={0.01} step={0.01} defaultValue={usd(s.minCents)} disabled={disabled} className={n} /></label>
        <label className="text-sm font-semibold">Maximum ($)<input name="maxUsd" type="number" min={0.01} step={0.01} defaultValue={usd(s.maxCents)} disabled={disabled} className={n} /></label>
        <label className="text-sm font-semibold">Biggest deposit credited at once ($)<input name="instantMaxUsd" type="number" min={0} step={0.01} defaultValue={usd(s.instantMaxCents)} disabled={disabled} className={n} /></label>
        <label className="text-sm font-semibold">Most unchecked money per player ($)<input name="maxPendingUsd" type="number" min={0} step={0.01} defaultValue={usd(s.maxPendingCents)} disabled={disabled} className={n} /></label>
        <label className="text-sm font-semibold">Most deposits waiting per player<input name="maxPendingCount" type="number" min={1} max={20} step={1} defaultValue={s.maxPendingCount} disabled={disabled} className={n} /></label>
        <label className="text-sm font-semibold">No early credit after this many rejections (0 = never)<input name="noInstantAfterRejections" type="number" min={0} max={100} step={1} defaultValue={s.noInstantAfterRejections} disabled={disabled} className={n} /></label>
      </div>
      <p className="text-xs text-muted">
        A deposit is only credited at once when its SMS contains the reference, it is not above the limits, and the player has not had too many deposits rejected. Otherwise it waits for your approval before it is added.
      </p>
      <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save settings'}</button>
    </form>
  );
}

/** The EcoCash numbers staff have saved; one is picked as the number players pay to now. */
function Numbers({ initial, active, disabled }: { initial: { number: string; accountName: string }[]; active: string; disabled: boolean }) {
  const [list, setList] = useState(initial);
  const [inUse, setInUse] = useState(active || initial[0]?.number || '');
  const [num, setNum] = useState('');
  const [name, setName] = useState('');
  const add = () => {
    const n = num.replace(/\s+/g, '');
    if (!n || list.some((x) => x.number === n)) return;
    setList((l) => [...l, { number: n, accountName: name.trim() }]);
    if (!inUse) setInUse(n);
    setNum('');
    setName('');
  };
  return (
    <fieldset className="rounded-lg border border-line p-3" aria-label="EcoCash numbers">
      <legend className="px-1 text-sm font-semibold">EcoCash numbers</legend>
      <input type="hidden" name="numbersJson" value={JSON.stringify(list)} />
      <input type="hidden" name="number" value={list.some((x) => x.number === inUse) ? inUse : ''} />
      {list.length === 0 ? (
        <p className="text-sm text-muted">No numbers saved yet. Add one below.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {list.map((x) => (
            <li key={x.number} className="flex flex-wrap items-center gap-3 py-2" data-testid={`number-${x.number}`}>
              <label className="flex flex-1 items-center gap-2">
                <input type="radio" name="inUse" checked={inUse === x.number} onChange={() => setInUse(x.number)} disabled={disabled} className="size-4" aria-label={`Use ${x.number}`} />
                <span className="font-mono font-semibold tabular-nums">{x.number}</span>
                <span className="text-muted">{x.accountName || 'no name'}</span>
                {inUse === x.number && <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">In use</span>}
              </label>
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  setList((l) => l.filter((y) => y.number !== x.number));
                  if (inUse === x.number) setInUse(list.find((y) => y.number !== x.number)?.number ?? '');
                }}
                className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50"
              >
                Remove {x.number}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">New EcoCash number<input value={num} onChange={(e) => setNum(e.target.value)} placeholder="077…" disabled={disabled} className={inputCls} /></label>
        <label className="text-sm font-semibold">Registered name on it<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} disabled={disabled} className={inputCls} /></label>
        <button type="button" onClick={add} disabled={disabled || num.trim().length < 9} className="rounded-lg bg-navy-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Add number</button>
      </div>
      <p className="mt-2 text-xs text-muted">Tick the number players should pay to now, then press Save settings. Players only ever see the one in use. SMS showing any of your saved numbers pass the receiver check.</p>
    </fieldset>
  );
}
