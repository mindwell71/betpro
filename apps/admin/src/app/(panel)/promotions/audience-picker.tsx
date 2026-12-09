'use client';

import { useState, useTransition } from 'react';
import { Users } from 'lucide-react';
import { AUDIENCE_KINDS, AUDIENCE_LABELS, type AudienceCondition, type AudienceKind } from '@betpro/shared/promotions';
import { audienceSizeAction } from '../../actions';
import { inputCls } from '@/components/form-bits';

type Values = { days: string; amount: string; count: string; codes: string };
const EMPTY: Values = { days: '', amount: '', count: '', codes: '' };
const DEFAULTS: Partial<Record<AudienceKind, Partial<Values>>> = {
  registered_within: { days: '7' },
  registered_before: { days: '90' },
  deposited: { amount: '10', days: '30' },
  tickets: { count: '5', days: '30' },
  stakes: { amount: '20', days: '30' },
  net_loss: { amount: '10', days: '7' },
  inactive: { days: '14' },
  country: { codes: 'ZW' },
};
/** Which inputs each condition needs; `optionalDays` means the days box may be left empty ("ever"). */
const NEEDS: Record<AudienceKind, { days?: 'required' | 'optional'; amount?: boolean; count?: boolean; codes?: boolean }> = {
  registered_within: { days: 'required' },
  registered_before: { days: 'required' },
  deposited: { amount: true, days: 'optional' },
  no_deposit: {},
  tickets: { count: true, days: 'optional' },
  stakes: { amount: true, days: 'optional' },
  net_loss: { amount: true, days: 'required' },
  inactive: { days: 'required' },
  agent_customer: {},
  no_agent: {},
  country: { codes: true },
};

const toCents = (v: string) => Math.round(Number(v) * 100);
const int = (v: string) => Math.round(Number(v));

/** Turns the ticked boxes into the rules the API expects (skips half-filled ones). */
export function buildAudience(picked: Partial<Record<AudienceKind, Values>>): AudienceCondition[] {
  const out: AudienceCondition[] = [];
  for (const kind of AUDIENCE_KINDS) {
    const v = picked[kind];
    if (!v) continue;
    const days = v.days.trim() ? int(v.days) : undefined;
    switch (kind) {
      case 'registered_within':
      case 'registered_before':
      case 'inactive':
        out.push({ kind, days: days ?? 0 });
        break;
      case 'net_loss':
        out.push({ kind, minCents: toCents(v.amount), days: days ?? 0 });
        break;
      case 'deposited':
      case 'stakes':
        out.push({ kind, minCents: toCents(v.amount), ...(days ? { days } : {}) });
        break;
      case 'tickets':
        out.push({ kind, min: int(v.count), ...(days ? { days } : {}) });
        break;
      case 'country':
        out.push({ kind, codes: v.codes.toUpperCase().split(/[^A-Z]+/).filter((c) => c.length === 2) });
        break;
      default:
        out.push({ kind } as AudienceCondition);
    }
  }
  return out;
}

/** The other way round: saved conditions → ticked boxes (for editing). */
function fromAudience(a: AudienceCondition[] | undefined): Partial<Record<AudienceKind, Values>> {
  const out: Partial<Record<AudienceKind, Values>> = {};
  for (const c of a ?? []) {
    const v: Values = { ...EMPTY };
    if ('days' in c && c.days) v.days = String(c.days);
    if ('minCents' in c) v.amount = String(c.minCents / 100);
    if ('min' in c) v.count = String(c.min);
    if ('codes' in c) v.codes = c.codes.join(', ');
    out[c.kind] = v;
  }
  return out;
}

/**
 * "Who can get it": tick any conditions (players must meet all of them). Nothing ticked = all
 * customers. The choice is sent with the form as JSON in the hidden `audience` field.
 */
export function AudiencePicker({ label = 'Who can get it', initial }: { label?: string; initial?: AudienceCondition[] }) {
  const [picked, setPicked] = useState<Partial<Record<AudienceKind, Values>>>(() => fromAudience(initial));
  const [count, setCount] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const audience = buildAudience(picked);

  const toggle = (kind: AudienceKind, on: boolean) => {
    setCount(null);
    setPicked((p) => {
      const next = { ...p };
      if (on) {
        next[kind] = { ...EMPTY, ...DEFAULTS[kind] };
        // Opposites can't both be ticked.
        if (kind === 'no_deposit') delete next.deposited;
        if (kind === 'deposited') delete next.no_deposit;
        if (kind === 'agent_customer') delete next.no_agent;
        if (kind === 'no_agent') delete next.agent_customer;
      } else delete next[kind];
      return next;
    });
  };
  const set = (kind: AudienceKind, key: keyof Values, value: string) => {
    setCount(null);
    setPicked((p) => ({ ...p, [kind]: { ...(p[kind] ?? EMPTY), [key]: value } }));
  };

  return (
    <fieldset className="rounded-xl border border-line p-3 sm:col-span-2 lg:col-span-4">
      <legend className="px-1 text-sm font-bold">{label}</legend>
      <input type="hidden" name="audience" value={JSON.stringify(audience)} />
      <p className="mb-2 text-xs text-muted">Tick the conditions players must meet (all of them). Nothing ticked = all customers. Periods count back from the moment the reward is given or claimed.</p>
      <div className="grid gap-2 lg:grid-cols-2">
        {AUDIENCE_KINDS.map((kind) => {
          const v = picked[kind];
          const need = NEEDS[kind];
          return (
            <div key={kind} className={`rounded-lg px-2 py-1.5 ${v ? 'bg-brand-50' : ''}`}>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={Boolean(v)} onChange={(e) => toggle(kind, e.target.checked)} />
                {AUDIENCE_LABELS[kind]}
              </label>
              {v && (need.amount || need.count || need.days || need.codes) && (
                <div className="mt-1 flex flex-wrap gap-2 pl-6">
                  {need.amount && (
                    <label className="text-xs font-semibold">
                      At least $
                      <input type="number" min={0.01} step={0.01} required value={v.amount} onChange={(e) => set(kind, 'amount', e.target.value)} className={`${inputCls} w-24`} />
                    </label>
                  )}
                  {need.count && (
                    <label className="text-xs font-semibold">
                      At least (tickets)
                      <input type="number" min={1} step={1} required value={v.count} onChange={(e) => set(kind, 'count', e.target.value)} className={`${inputCls} w-24`} />
                    </label>
                  )}
                  {need.days && (
                    <label className="text-xs font-semibold">
                      {need.days === 'optional' ? 'Last N days (empty = ever)' : 'Days'}
                      <input type="number" min={1} step={1} required={need.days === 'required'} value={v.days} onChange={(e) => set(kind, 'days', e.target.value)} className={`${inputCls} w-24`} />
                    </label>
                  )}
                  {need.codes && (
                    <label className="text-xs font-semibold">
                      Country codes (e.g. ZW, ZA)
                      <input required value={v.codes} onChange={(e) => set(kind, 'codes', e.target.value)} className={`${inputCls} w-40 uppercase`} />
                    </label>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => setCount(await audienceSizeAction(JSON.stringify(audience))))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-surface disabled:opacity-50"
        >
          <Users className="size-4" aria-hidden /> {pending ? 'Counting…' : 'How many players match now?'}
        </button>
        {count && <span role="status" className="text-sm">{count}</span>}
      </div>
    </fieldset>
  );
}
