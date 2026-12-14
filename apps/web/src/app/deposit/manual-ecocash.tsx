'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Clock, Copy, Lock, XCircle } from 'lucide-react';
import { formatUsd } from '@betpro/shared';
import { submitManualDepositAction, type ManualDepositInfo, type ManualDepositView } from './actions';

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));
const field = 'mt-1 block w-full rounded-xl border border-black/15 bg-white px-3 py-3 text-base text-navy-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20';
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const STATUS = {
  pending: { label: 'Being checked', cls: 'bg-amber-100 text-amber-800', Icon: Clock },
  approved: { label: 'Confirmed', cls: 'bg-green-100 text-green-800', Icon: CheckCircle2 },
  rejected: { label: 'Not confirmed', cls: 'bg-red-100 text-red-700', Icon: XCircle },
} as const;

/** Send money to our EcoCash number yourself, then report it with the SMS. */
export function ManualEcocash({ info, phone }: { info: ManualDepositInfo; phone: string }) {
  const [amount, setAmount] = useState('');
  const [sender, setSender] = useState(phone.replace(/^\+263/, '0'));
  const [reference, setReference] = useState('');
  const [sms, setSms] = useState('');
  const [requestId, setRequestId] = useState(newId);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ManualDepositView | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!info.enabled || !info.number) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await submitManualDepositAction({ amountUsd: Number(amount), senderPhone: sender, reference, smsText: sms, clientRequestId: requestId });
      if (!r.ok) {
        setError(r.message);
        if (r.needsLogin) router.push('/login?next=/deposit');
        return;
      }
      setDone(r.data);
      setAmount('');
      setReference('');
      setSms('');
      setRequestId(newId());
      router.refresh();
    });
  };

  return (
    <section aria-label="Send by EcoCash" className="mt-6 rounded-3xl bg-white p-5 ring-1 ring-black/5">
      <h2 className="text-lg font-bold text-navy-900">Send by EcoCash and paste the SMS</h2>
      <ol className="mt-3 list-decimal space-y-1.5 pl-6 text-[15px] text-navy-900/85">
        <li>
          On your phone, send the money with EcoCash to{' '}
          <b className="tabular-nums" data-testid="manual-number">{info.number}</b>
          {info.accountName ? <> ({info.accountName})</> : null}.{' '}
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(info.number!).then(() => setCopied(true));
            }}
            className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"
          >
            <Copy className="size-4" aria-hidden /> {copied ? 'Copied' : 'Copy'}
          </button>
        </li>
        <li>Fill in the amount, your EcoCash number and the reference from the SMS.</li>
        <li>Paste the whole confirmation SMS and press Submit.</li>
      </ol>
      <p className="mt-3 rounded-xl bg-brand-50 px-3 py-2 text-sm text-navy-900">
        It is added to your balance straight away so you can bet on sports, Zoom Football and Virtual Soccer. Casino games and withdrawals are open for it once we have checked it with EcoCash. Fake or reused SMS are taken back, with anything won from them.
      </p>

      {done && (
        <p role="status" className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-sm font-semibold text-green-800">
          {done.creditedEarly ? `${formatUsd(done.amountCents)} added to your balance. You can bet now; we are checking it.` : `Received. ${formatUsd(done.amountCents)} will be added as soon as we have checked it.`}
        </p>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}

      <form onSubmit={submit} className="mt-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-navy-900">
            Amount sent (USD)
            <input inputMode="decimal" type="number" min={info.minCents / 100} max={info.maxCents / 100} step={0.01} required value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
          </label>
          <label className="block text-sm font-semibold text-navy-900">
            Your EcoCash number
            <input inputMode="tel" required value={sender} onChange={(e) => setSender(e.target.value)} placeholder="077… or 078…" className={field} />
          </label>
        </div>
        <label className="block text-sm font-semibold text-navy-900">
          Transaction reference
          <input required minLength={6} maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. MP241214.1530.A12345" autoCapitalize="characters" className={`${field} font-mono`} />
        </label>
        <label className="block text-sm font-semibold text-navy-900">
          EcoCash confirmation SMS
          <textarea required minLength={20} maxLength={1000} rows={4} value={sms} onChange={(e) => setSms(e.target.value)} placeholder="Paste the whole SMS here" className={field} />
        </label>
        <button disabled={pending} className="flex h-12 w-full items-center justify-center rounded-xl bg-brand-600 font-bold text-white disabled:opacity-60">
          {pending ? 'Submitting…' : 'Submit deposit'}
        </button>
        <p className="text-xs text-muted">Minimum {formatUsd(info.minCents)}, maximum {formatUsd(info.maxCents)}. Each EcoCash transaction can only be used once.</p>
      </form>

      {info.lockedCents > 0 && (
        <p className="mt-4 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <Lock className="size-4 shrink-0" aria-hidden /> {formatUsd(info.lockedCents)} of your balance is being checked: it cannot be withdrawn or used on casino games yet.
        </p>
      )}

      {info.deposits.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-bold text-muted">Your EcoCash deposits</h3>
          <ul className="mt-2 divide-y divide-black/5 text-sm" data-testid="manual-history">
            {info.deposits.map((d) => {
              const s = STATUS[d.status];
              return (
                <li key={d.id} className="flex items-start justify-between gap-3 py-2.5">
                  <span>
                    <b className="tabular-nums">{formatUsd(d.amountCents)}</b> · <span className="font-mono">{d.reference}</span>
                    <span className="block text-xs text-muted">{when(d.createdAt)}{d.status === 'rejected' && d.note ? ` · ${d.note}` : ''}{d.reversedCents > 0 ? ` · ${formatUsd(d.reversedCents)} taken back` : ''}</span>
                  </span>
                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${s.cls}`}>
                    <s.Icon className="size-3.5" aria-hidden /> {s.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
