'use client';

import { useState, useTransition } from 'react';
import { CheckCircle2, CircleAlert, KeyRound } from 'lucide-react';
import type { IntegrationKey, IntegrationsResponse } from '@/lib/api';
import { generatePushKeysAction, saveKeysAction, testIntegrationAction, type TestResult } from '../../actions';

const inputCls = 'mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-brand-500 disabled:bg-surface';

const GROUPS: { id: IntegrationKey['group']; title: string; intro: string }[] = [
  { id: 'sports', title: 'Sports data: API-Football', intro: 'Matches, odds, live scores and results. Without a key no matches are imported (tickets still settle).' },
  { id: 'push', title: 'Push notifications', intro: 'Lets players get notifications on their phone or computer (wins, messages, your announcements).' },
  {
    id: 'payments',
    title: 'Payments: Paynow',
    intro: 'Deposits with EcoCash, OneMoney, InnBucks and Visa/Mastercard. In Paynow: Settings → 3rd Party Integrations → create a USD integration, then paste its ID and key here. Deposits are added to the balance only after Paynow confirms them as paid.',
  },
  {
    id: 'ai',
    title: 'AI support assistant: Google Gemini',
    intro: 'Gemini answers players in the support chat as “BetProStar Assistant (AI)”, using your site’s rules and a short summary of the player’s account (balances, latest tickets, waiting withdrawals; never their name or phone). It hands the chat to your team when it cannot help or the player asks for a person, and stays quiet in a chat once someone from the team replies. Use a Gemini API key from aistudio.google.com (starts with AIza) or a Vertex AI express key from Google Cloud (starts with AQ.).',
  },
];

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${ok ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
      {ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
      {label}
    </span>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-xs font-semibold text-muted">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md bg-white px-2 py-1.5 text-xs ring-1 ring-line">{value}</code>
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
          className="shrink-0 rounded-md border border-line bg-white px-2 py-1 text-xs font-semibold hover:bg-surface"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

function Message({ r }: { r: { error?: string; ok?: string } | TestResult | null }) {
  if (!r) return null;
  const isError = 'error' in r ? Boolean(r.error) : 'ok' in r && typeof r.ok === 'boolean' ? !r.ok : false;
  const text = 'message' in r ? r.message : (r.error ?? r.ok);
  if (!text) return null;
  return <p role={isError ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${isError ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-800'}`}>{text}</p>;
}

export function IntegrationsForm({ initial, owner }: { initial: IntegrationsResponse; owner: boolean }) {
  const [data, setData] = useState(initial);
  // Only fields the owner typed in are sent; secret fields start empty.
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [results, setResults] = useState<Record<string, { error?: string; ok?: string } | TestResult | null>>({});
  const [phone, setPhone] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();

  const valueOf = (k: IntegrationKey) => (k.name in draft ? (draft[k.name] ?? '') : k.secret ? '' : (k.value ?? ''));
  const current = (name: string) => {
    const k = data.keys.find((x) => x.name === name);
    return k ? (name in draft ? draft[name] : k.value) : null;
  };
  const visible = (k: IntegrationKey) => !k.showWhen || k.showWhen.values.includes(current(k.showWhen.name) ?? '');
  const setResult = (group: string, r: { error?: string; ok?: string } | TestResult | null) => setResults((x) => ({ ...x, [group]: r }));

  const save = (group: IntegrationKey['group']) => {
    const names = new Set(data.keys.filter((k) => k.group === group).map((k) => k.name));
    const values = Object.fromEntries(Object.entries(draft).filter(([k]) => names.has(k)));
    if (Object.keys(values).length === 0) return setResult(group, { error: 'Nothing changed' });
    start(async () => {
      const r = await saveKeysAction(values);
      setResult(group, r);
      if (r.data) {
        setData(r.data);
        setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !names.has(k))));
      }
    });
  };

  const test = (group: IntegrationKey['group']) =>
    start(async () => setResult(group, await testIntegrationAction(group, phone[group])));

  const generate = (replace: boolean) => {
    if (replace && !window.confirm('Create new push keys? Notifications stop on every device until players turn them on again.')) return;
    start(async () => {
      const r = await generatePushKeysAction(String(current('VAPID_SUBJECT') ?? ''), replace);
      setResult('push', r);
      if (r.data) setData(r.data);
    });
  };

  const statusFor = (g: IntegrationKey['group']) =>
    g === 'sports' ? data.status.sports.ready : g === 'payments' ? Boolean(data.status.payments?.ready) : g === 'ai' ? Boolean(data.status.ai?.ready) : data.status.push.ready;

  return (
    <div className="space-y-4">
      {GROUPS.map((g) => {
        const keys = data.keys.filter((k) => k.group === g.id && visible(k) && !(g.id === 'push' && k.name !== 'VAPID_SUBJECT'));
        const pushKeys = data.keys.filter((k) => k.group === 'push' && k.name !== 'VAPID_SUBJECT');
        return (
          <section key={g.id} className="rounded-xl border border-line bg-white p-4" aria-labelledby={`g-${g.id}`}>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 id={`g-${g.id}`} className="font-bold">{g.title}</h2>
              <Status ok={statusFor(g.id)} label={statusFor(g.id) ? 'Working' : 'Not set up'} />
            </div>
            <p className="mb-3 text-sm text-muted">{g.intro}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {keys.map((k) => (
                <label key={k.name} className="text-sm font-semibold">
                  {k.label}
                  {k.options ? (
                    <select value={valueOf(k)} disabled={!owner} onChange={(e) => setDraft((d) => ({ ...d, [k.name]: e.target.value }))} className={inputCls}>
                      <option value="">Not set</option>
                      {k.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : (
                    <input
                      type={k.secret ? 'password' : 'text'}
                      autoComplete="off"
                      spellCheck={false}
                      value={valueOf(k)}
                      disabled={!owner}
                      placeholder={k.secret && k.set ? `Saved (${k.hint}). Type to replace` : (k.help ?? '')}
                      onChange={(e) => setDraft((d) => ({ ...d, [k.name]: e.target.value }))}
                      className={`${inputCls} font-mono`}
                    />
                  )}
                  <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-normal text-muted">
                    {k.unreadable ? <span className="text-red-600">Saved key can’t be read (AUTH_SECRET changed). Enter it again.</span> : k.source === 'env' ? 'From the server settings file' : k.source === 'panel' ? 'Set here' : 'Not set'}
                    {k.help && k.secret && <span>· {k.help}</span>}
                    {owner && k.source === 'panel' && (
                      <button type="button" onClick={() => setDraft((d) => ({ ...d, [k.name]: null }))} className="font-semibold text-red-600 hover:underline">
                        {draft[k.name] === null ? 'Will be removed on save' : 'Remove'}
                      </button>
                    )}
                  </span>
                </label>
              ))}
              {g.id === 'payments' && (
                <div className="space-y-2 rounded-lg bg-surface p-3 text-sm sm:col-span-2">
                  <p className="font-semibold">Paynow links</p>
                  {data.status.payments?.resultUrl ? (
                    <>
                      <p className="text-muted">BetProStar sends these to Paynow with every payment. If Paynow asks for them in the integration settings, paste them there.</p>
                      <CopyRow label="Result URL (Paynow tells us a payment is paid)" value={data.status.payments.resultUrl} />
                      <CopyRow label="Return URL (where the player comes back after paying)" value={data.status.payments.returnUrl ?? ''} />
                    </>
                  ) : (
                    <p className="text-red-700">PUBLIC_SITE_URL is not set on the server, so Paynow cannot be used. Run the installer again or add PUBLIC_SITE_URL=https://betprostar.com to .env.production.</p>
                  )}
                </div>
              )}
              {g.id === 'push' && (
                <div className="text-sm">
                  <p className="font-semibold">Keys</p>
                  {pushKeys.every((k) => k.set) ? (
                    <p className="mt-1 flex items-center gap-1.5 text-muted"><KeyRound className="size-4" aria-hidden /> Created ({pushKeys.find((k) => k.secret)?.hint})</p>
                  ) : (
                    <p className="mt-1 text-muted">Not created yet.</p>
                  )}
                  {owner && (
                    <button type="button" disabled={pending} onClick={() => generate(pushKeys.every((k) => k.set))} className="mt-2 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-surface disabled:opacity-50">
                      {pushKeys.every((k) => k.set) ? 'Replace keys' : 'Generate keys'}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
              {owner && (
                <button type="button" disabled={pending} onClick={() => save(g.id)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                  Save
                </button>
              )}
              {g.id === 'push' && (
                <label className="text-xs font-semibold text-muted">
                  Send a test notification to player
                  <input value={phone[g.id] ?? ''} onChange={(e) => setPhone((p) => ({ ...p, [g.id]: e.target.value }))} placeholder="+263 77 123 4567" className="mt-1 block w-48 rounded-lg border border-line px-2 py-1.5 text-sm" />
                </label>
              )}
              <button type="button" disabled={pending || (g.id === 'push' && !phone[g.id])} onClick={() => test(g.id)} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:bg-surface disabled:opacity-50">
                {g.id === 'push' ? 'Send test' : 'Test connection'}
              </button>
            </div>
            <div className="mt-2"><Message r={results[g.id] ?? null} /></div>
          </section>
        );
      })}
    </div>
  );
}
