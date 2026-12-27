'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Loader2, ShieldCheck, Store, X, XCircle } from 'lucide-react';
import { formatUsd } from '@betpro/shared/commission';
import { formatZig, mobileMoneyNumber, PAYMENT_METHOD_INFO, zigToUsdCents } from '@betpro/shared/payments';
import { BrandBadge } from './pay-brand';
import { cancelDepositAction, depositStatusAction, myWithdrawalsAction, startDepositAction, withdrawAction, withdrawalCheckAction, type DepositView, type WithdrawalCheck, type WithdrawalView } from './actions';
import type { PaymentMethod } from '@betpro/shared/payments';

/** An unfinished wagering bonus (100% deposit bonus rules). */
export interface ActiveBonus { id: number; source: string; bonusCents: number; winningsCents: number; requiredCents: number; wageredCents: number; expiresAt: string }

export interface CashierOptions {
  depositsAvailable: boolean;
  methods: PaymentMethod[];
  minDepositCents: number;
  maxDepositCents: number;
  withdrawalsEnabled: boolean;
  /** Weekdays players may ask for a withdrawal, e.g. "Monday, Wednesday and Friday". */
  withdrawalDaysText?: string;
  withdrawalOpenToday?: boolean;
  minWithdrawalCents: number;
  maxWithdrawalCents: number;
  /** ZiG deposits: paid in ZiG, added in US dollars at the rate. */
  zig?: { enabled: boolean; zigPerUsd: number; minDepositCents: number; maxDepositCents: number };
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
/** 0771234567 → 077 123 4567 */
const prettyLocal = (local: string) => local.replace(/^(\d{3})(\d{3})(\d+)$/, '$1 $2 $3');

function Steps({ step }: { step: 1 | 2 }) {
  return (
    <div className="mt-4 grid grid-cols-2 gap-2" aria-hidden>
      <span className="h-1.5 rounded-full bg-brand-600" />
      <span className={`h-1.5 rounded-full ${step === 2 ? 'bg-brand-600' : 'bg-brand-100'}`} />
    </div>
  );
}

export function CashierSheet({
  options,
  balanceCents,
  phone,
  fullName,
  initialTab,
  withdrawals: initialWithdrawals,
  activeBonuses = [],
  withdrawalCheck = null,
}: {
  options: CashierOptions | null;
  balanceCents: number;
  phone: string;
  fullName: string | null;
  initialTab: 'deposit' | 'withdraw';
  withdrawals: WithdrawalView[];
  activeBonuses?: ActiveBonus[];
  withdrawalCheck?: WithdrawalCheck | null;
}) {
  const [tab, setTab] = useState<'deposit' | 'withdraw'>(initialTab);
  const [withdrawDone, setWithdrawDone] = useState(false);
  const step: 1 | 2 = tab === 'deposit' ? 1 : withdrawDone ? 2 : 1;

  return (
    <div className="mx-auto max-w-lg px-0 sm:px-4 sm:pt-4">
      <div className="min-h-[calc(100dvh-8rem)] rounded-t-[2rem] bg-brand-50 px-5 pb-6 pt-3 shadow-sm sm:rounded-[2rem]">
        <div className="mx-auto mb-4 h-1.5 w-14 rounded-full bg-brand-100" aria-hidden />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-navy-900">{tab === 'deposit' ? 'Deposit funds' : 'Withdraw funds'}</h1>
            <p className="text-muted">Balance {formatUsd(balanceCents)} USD</p>
          </div>
          <Link href="/" className="grid size-12 place-items-center rounded-2xl border border-line bg-white text-navy-900" aria-label="Close">
            <X className="size-6" />
          </Link>
        </div>
        <Steps step={step} />

        <div role="tablist" aria-label="Deposit or withdraw" className="mt-5 flex gap-7 border-b border-brand-100">
          {(['deposit', 'withdraw'] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`-mb-px border-b-[3px] pb-2.5 text-xl font-bold capitalize ${tab === t ? 'border-brand-600 text-brand-600' : 'border-transparent text-navy-900/75'}`}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === 'deposit' ? (
          <>
            <DepositTab options={options} phone={phone} />
          </>
        ) : (
          <WithdrawTab options={options} balanceCents={balanceCents} phone={phone} fullName={fullName} initial={initialWithdrawals} onDone={setWithdrawDone} activeBonuses={activeBonuses} initialCheck={withdrawalCheck} />
        )}
      </div>
    </div>
  );
}

/* ---------------- deposit ---------------- */

type CardId = 'cash' | 'ecocash' | 'onemoney' | 'innbucks' | 'card' | 'omari' | 'usdt';
type Choice = 'cash' | PaymentMethod;
/** Order of the method cards, left to right. Online ones work when Dischub is set up and the method is switched on. */
const CARDS: { id: CardId; name: string; soon?: boolean }[] = [
  { id: 'cash', name: 'Cash deposit' },
  { id: 'ecocash', name: 'EcoCash' },
  { id: 'innbucks', name: 'InnBucks' },
  { id: 'card', name: 'Visa / Mastercard' },
  { id: 'onemoney', name: 'OneMoney', soon: true },
  { id: 'omari', name: "O'mari", soon: true },
  { id: 'usdt', name: 'USDT (crypto)', soon: true },
];
const ADD_AMOUNTS = [1, 5, 10, 50] as const;
const SPEED: Record<Choice, string> = { cash: 'Via agent', ecocash: 'Instant', innbucks: 'Instant', card: '1–2 min', onemoney: 'Instant' };

function DepositTab({ options, phone }: { options: CashierOptions | null; phone: string }) {
  const available = options?.depositsAvailable ? options.methods : [];
  const [method, setMethod] = useState<Choice>(available.includes('ecocash') ? 'ecocash' : (available[0] ?? 'cash'));
  const [amount, setAmount] = useState(() => String(Math.max(5, Math.ceil((options?.minDepositCents ?? 100) / 100))));
  const [number, setNumber] = useState(() => {
    const own = mobileMoneyNumber(phone, 'ecocash');
    return own ? prettyLocal(own.local) : '';
  });
  const [payment, setPayment] = useState<DepositView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zigOn = options?.zig?.enabled === true;
  const [currency, setCurrency] = useState<'USD' | 'ZWG'>('USD');
  const isZig = zigOn && currency === 'ZWG';
  const [pending, start] = useTransition();
  const router = useRouter();
  const rail = useRef<HTMLDivElement>(null);

  // Keep the chosen card in view (EcoCash, the second card, on first load).
  useEffect(() => {
    rail.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, []);

  // While the player pays, ask for news every 4 seconds (up to 15 minutes).
  const polls = useRef(0);
  useEffect(() => {
    if (!payment || payment.status !== 'pending') return;
    polls.current = 0;
    const t = setInterval(async () => {
      if (++polls.current > 225) return clearInterval(t);
      const r = await depositStatusAction(payment.id);
      if (r.ok && r.data.status !== 'pending') {
        setPayment(r.data);
        if (r.data.status === 'paid') router.refresh();
        clearInterval(t);
      }
    }, 4000);
    return () => clearInterval(t);
  }, [payment, router]);

  const min = isZig ? options!.zig!.minDepositCents : (options?.minDepositCents ?? 100);
  const max = isZig ? options!.zig!.maxDepositCents : (options?.maxDepositCents ?? 100_000);
  const money = (c: number) => (isZig ? formatZig(c) : formatUsd(c));
  const cents = Math.round(Number(amount || 0) * 100);
  const rateMilli = Math.round((options?.zig?.zigPerUsd ?? 0) * 1000);
  /** What reaches the balance (US dollars). */
  const receiveCents = isZig ? zigToUsdCents(cents, rateMilli) : cents;
  const amountProblem = !amount || !Number.isFinite(cents) || cents <= 0 ? 'Enter an amount' : cents < min ? `Minimum ${money(min)}` : cents > max ? `Maximum ${money(max)}` : null;
  const online = method !== 'cash';
  const isEcocash = method === 'ecocash';
  const own = isEcocash ? mobileMoneyNumber(number, 'ecocash') : null;
  const numberOk = !isEcocash || own !== null;
  const whole = (c: number) => money(c).replace(/\.00$/, '');

  const pay = () => {
    if (!online) return;
    setError(null);
    start(async () => {
      const r = await startDepositAction({ method, amountUsd: cents / 100, phone: isEcocash ? number : undefined, currency: isZig ? 'ZWG' : 'USD' });
      if (!r.ok) return setError(r.message);
      setPayment(r.data);
    });
  };
  const restart = () => {
    setPayment(null);
    setError(null);
  };
  const scroll = (dir: 1 | -1) => rail.current?.scrollBy({ left: dir * rail.current.clientWidth * 0.7, behavior: 'smooth' });

  if (payment) return <PaymentStatus payment={payment} onAgain={restart} onUpdate={setPayment} />;

  return (
    <div className="mt-5">
      {/* Payment methods: a row of cards, swipe or use the arrows. */}
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => scroll(-1)} aria-label="Previous payment methods" className="grid size-9 shrink-0 place-items-center rounded-full text-navy-900 hover:bg-white">
          <ChevronLeft className="size-7" aria-hidden />
        </button>
        <div ref={rail} role="radiogroup" aria-label="Payment method" className="no-scrollbar flex min-w-0 flex-1 snap-x gap-2.5 overflow-x-auto scroll-smooth px-1 py-2">
          {CARDS.map((c) => {
            const soon = c.soon || (c.id !== 'cash' && !available.includes(c.id as PaymentMethod));
            if (soon)
              return (
                <div key={c.id} aria-disabled="true" className="relative flex h-24 w-[calc((100%-1.25rem)/3)] min-w-[84px] shrink-0 snap-start flex-col items-center justify-center rounded-2xl bg-[#fff] opacity-55 shadow-sm ring-1 ring-black/5">
                  <span aria-hidden="true" className="contents"><MethodMark id={c.id} /></span>
                  <span className="mt-1.5 rounded-full bg-navy-900/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0b1437]/70">Coming soon</span>
                  <span className="sr-only">{c.name}: coming soon</span>
                </div>
              );
            const on = method === c.id;
            const speed = SPEED[c.id as Choice];
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${c.name}, ${speed}`}
                onClick={() => {
                  setMethod(c.id as Choice);
                  setError(null);
                }}
                className={`relative flex h-24 w-[calc((100%-1.25rem)/3)] min-w-[84px] shrink-0 snap-start flex-col items-center justify-center rounded-2xl bg-[#fff] shadow-sm transition ${on ? 'ring-[3px] ring-brand-600' : 'ring-1 ring-black/5 hover:ring-brand-600/40'}`}
              >
                <span aria-hidden="true" className="contents"><MethodMark id={c.id} /></span>
                <span className="mt-1.5 text-[11px] font-semibold text-[#5b6478]">{speed}</span>
                {on && (
                  <span className="absolute -right-1 -top-1 grid size-5 place-items-center rounded-full bg-navy-900 text-white">
                    <Check className="size-3" strokeWidth={3.5} aria-hidden />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => scroll(1)} aria-label="More payment methods" className="grid size-9 shrink-0 place-items-center rounded-full text-navy-900 hover:bg-white">
          <ChevronRight className="size-7" aria-hidden />
        </button>
      </div>

      {!online ? (
        <>
          {!options?.depositsAvailable && <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Online deposits are not available right now. You can still pay with cash.</p>}
          <CashDeposit phone={phone} />
        </>
      ) : (
        <>
          {zigOn && (
            <div className="mt-6">
              <p className="text-sm font-semibold text-navy-900/80">Pay in</p>
              <div role="radiogroup" aria-label="Pay in" className="mt-1.5 grid grid-cols-2 gap-2 rounded-xl bg-white p-1 ring-1 ring-black/5">
                {(
                  [
                    ['USD', 'US dollars (USD)'],
                    ['ZWG', 'Zimbabwe Gold (ZiG)'],
                  ] as const
                ).map(([c, label]) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={currency === c}
                    onClick={() => {
                      if (c === currency) return;
                      setCurrency(c);
                      setError(null);
                      setAmount('');
                    }}
                    className={`h-11 rounded-lg text-sm font-bold ${currency === c ? 'bg-navy-900 text-white' : 'text-navy-900/80 hover:bg-brand-50'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {isZig && (
                <p className="mt-2 rounded-xl bg-brand-50 px-3 py-2 text-sm text-navy-900">
                  Your balance is in US dollars: ZiG is changed at <b className="tabular-nums">ZiG {options!.zig!.zigPerUsd.toLocaleString('en-US', { maximumFractionDigits: 3 })} = $1</b> when the payment arrives.
                </p>
              )}
            </div>
          )}
          <label htmlFor="amount" className="mt-6 block text-xl font-bold text-navy-900">
            Amount <span className="text-base font-medium text-navy-900/70">(lowest {whole(min)}, highest {whole(max)})</span>
          </label>
          <div className="mt-3 grid grid-cols-4 gap-2.5">
            {ADD_AMOUNTS.map((a) => (
              <button
                key={a}
                type="button"
                aria-label={`Add ${isZig ? 'ZiG ' : '$'}${a * (isZig ? 10 : 1)}`}
                onClick={() => setAmount((v) => String(Math.round((Number(v || 0) + a * (isZig ? 10 : 1)) * 100) / 100))}
                className="h-12 rounded-xl bg-white text-lg font-semibold text-navy-900/80 ring-1 ring-black/5 hover:bg-brand-50 active:scale-95"
              >
                +{a * (isZig ? 10 : 1)}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center rounded-xl border border-black/15 bg-white px-4 focus-within:border-brand-600">
            <span className="text-lg font-semibold text-navy-900/40" aria-hidden>{isZig ? 'ZiG' : 'USD'}</span>
            <input
              id="amount"
              aria-label={isZig ? 'Deposit amount in ZiG' : 'Deposit amount in USD'}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 9))}
              inputMode="decimal"
              className="h-14 min-w-0 flex-1 bg-transparent px-4 text-xl tabular-nums text-navy-900 outline-none"
            />
            {amount && (
              <button type="button" onClick={() => setAmount('')} aria-label="Clear amount" className="text-navy-900/50 hover:text-navy-900">
                <X className="size-6" aria-hidden />
              </button>
            )}
          </div>
          {amountProblem && amount !== '' && <p className="mt-1.5 text-sm font-semibold text-red-700">{amountProblem}</p>}
          {isZig && amountProblem === null && (
            <p data-testid="zig-receive" className="mt-1.5 text-sm font-semibold text-go-700">
              You receive {formatUsd(receiveCents)}
            </p>
          )}

          {isEcocash && (
            <label className="mt-4 block text-sm font-semibold text-navy-900/80">
              EcoCash number
              <input
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                inputMode="tel"
                autoComplete="tel-national"
                placeholder="077 123 4567"
                className="mt-1.5 h-12 w-full rounded-xl border border-black/15 bg-white px-4 text-lg tracking-wide outline-none focus:border-brand-600"
              />
              {!numberOk && number.length > 6 && <span className="mt-1 block text-xs font-normal text-red-700">Enter a valid EcoCash number (077, 078 or 079)</span>}
            </label>
          )}

          {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
          <button
            type="button"
            onClick={pay}
            disabled={pending || amountProblem !== null || !numberOk}
            className="mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-go-600 text-xl font-bold uppercase tracking-[0.15em] text-white shadow-sm hover:bg-go-700 disabled:opacity-50"
          >
            {pending && <Loader2 className="size-5 animate-spin" aria-hidden />}
            Deposit{amountProblem === null ? ` ${money(cents)}` : ''}
          </button>

          <ol className="mt-5 list-decimal space-y-1.5 pl-6 text-[15px] text-navy-900/85" aria-label="How it works">
            {isEcocash ? (
              <>
                <li>Make sure <b className="tabular-nums">{own ? own.e164 : 'your EcoCash number'}</b> has at least {amountProblem === null ? money(cents) : 'the amount'} in it.</li>
                <li>Pick the amount, then tap <b>Deposit</b>.</li>
                <li>A prompt pops up on your phone: type your EcoCash <b>PIN</b> to approve.</li>
              </>
            ) : method === 'innbucks' ? (
              <>
                <li>Pick the amount, then tap <b>Deposit</b>.</li>
                <li>Scan the QR code or enter the code we show you in the InnBucks app.</li>
                <li>Your balance updates as soon as the payment goes through.</li>
              </>
            ) : (
              <>
                <li>Pick the amount, then tap <b>Deposit</b>.</li>
                <li>Enter your card details in the secure card form that opens on this page.</li>
                <li>Your balance updates by itself as soon as the payment goes through.</li>
              </>
            )}
          </ol>
          <SecureNote />
        </>
      )}
    </div>
  );
}

function SecureNote() {
  return (
    <p className="mt-4 flex items-center justify-center gap-2 text-sm text-muted">
      <ShieldCheck className="size-5 text-navy-900/70" aria-hidden /> Payments processed securely by Dischub
    </p>
  );
}

/** EcoCash: seconds left before an unpaid deposit closes by itself (the server closes it after 60 s). */
function useSecondsLeft(active: boolean, total: number) {
  const [left, setLeft] = useState(total);
  useEffect(() => {
    if (!active) return;
    const start = Date.now();
    const t = setInterval(() => setLeft(Math.max(0, total - Math.floor((Date.now() - start) / 1000))), 1000);
    return () => clearInterval(t);
  }, [active, total]);
  return left;
}

function PaymentStatus({ payment, onAgain, onUpdate }: { payment: DepositView; onAgain: () => void; onUpdate: (p: DepositView) => void }) {
  const charged = payment.currency === 'ZWG' ? formatZig(payment.chargedCents) : formatUsd(payment.amountCents);
  const ecocashWaiting = payment.status === 'pending' && payment.method === 'ecocash';
  const left = useSecondsLeft(ecocashWaiting, 60);
  const [cancelling, startCancel] = useTransition();
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancel = () =>
    startCancel(async () => {
      setCancelError(null);
      const r = await cancelDepositAction(payment.id);
      if (r.ok) onUpdate(r.data);
      else setCancelError(r.message);
    });
  const info = PAYMENT_METHOD_INFO[payment.method];
  if (payment.status === 'paid')
    return (
      <div className="mt-8 rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100" role="status">
        <CheckCircle2 className="mx-auto size-16 text-green-600" aria-hidden />
        <p className="mt-3 text-2xl font-black">Deposit received</p>
        <p className="mt-1 text-muted">{payment.currency === 'ZWG' ? `Your ${formatZig(payment.chargedCents)} was changed to ${formatUsd(payment.amountCents)} and` : formatUsd(payment.amountCents)} {payment.currency === 'ZWG' ? 'added' : 'has been added'} to your balance.</p>
        <Link href="/" className="mt-6 block h-14 rounded-full bg-brand-600 pt-3.5 text-lg font-bold text-white">Start betting</Link>
      </div>
    );
  if (payment.status !== 'pending')
    return (
      <div className="mt-8 rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100" role="alert">
        <XCircle className="mx-auto size-16 text-red-600" aria-hidden />
        <p className="mt-3 text-2xl font-black">{payment.status === 'cancelled' ? 'Payment cancelled' : payment.status === 'expired' ? 'Payment expired' : 'Payment failed'}</p>
        <p className="mt-1 text-muted">{payment.error ?? 'No money was taken. You can try again.'}</p>
        <button type="button" onClick={onAgain} className="mt-6 h-14 w-full rounded-full bg-brand-600 text-lg font-bold text-white">Try again</button>
      </div>
    );
  return (
    <div className="mt-8 rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100" role="status" aria-live="polite">
      <Loader2 className="mx-auto size-14 animate-spin text-brand-600" aria-hidden />
      {payment.method === 'innbucks' ? (
        <>
          <p className="mt-3 text-2xl font-black">Pay with InnBucks</p>
          <p className="mt-1 text-muted">Scan this QR code in the InnBucks app, or enter the code, to pay {charged}.</p>
          {payment.qrCode && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`data:image/png;base64,${payment.qrCode}`} alt="InnBucks QR code" className="mx-auto mt-4 size-48 rounded-xl bg-white p-2 ring-1 ring-black/10" />
          )}
          {payment.authCode && <p className="mt-3 text-4xl font-black tracking-[0.2em] text-navy-900">{payment.authCode}</p>}
        </>
      ) : payment.redirectUrl ? (
        <>
          <p className="mt-3 text-2xl font-black">Pay with your card</p>
          <p className="mt-1 text-muted">Enter your card details below to pay {charged}. You stay on BetProStar; this page updates by itself when the payment goes through.</p>
          {/* Dischub's card form shown inside our page (its "non-redirect" payment), so the player is not sent away. */}
          <iframe
            src={payment.redirectUrl}
            title="Card payment"
            className="mt-4 h-[560px] w-full rounded-2xl border border-black/10 bg-white"
            sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-top-navigation-by-user-activation"
            allow="payment"
            referrerPolicy="no-referrer"
          />
          <a href={payment.redirectUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs font-semibold text-brand-600">The card form does not load? Open it here</a>
        </>
      ) : (
        <>
          <p className="mt-3 text-2xl font-black">Check your phone</p>
          <p className="mt-1 text-muted">Approve the {charged} {info.name} payment on your phone with your PIN.</p>
          {payment.currency === 'ZWG' && <p className="mt-1 text-sm font-semibold text-go-700">{formatUsd(payment.amountCents)} will be added to your balance.</p>}
          {ecocashWaiting && (
            <p className="mt-3 text-sm font-semibold text-ink" data-testid="deposit-countdown">
              {left > 0 ? `Closes automatically in ${left} s if no PIN is entered` : 'Closing…'}
            </p>
          )}
        </>
      )}
      <p className="mt-4 text-xs text-muted">Reference {payment.reference}. Your balance updates as soon as the payment is confirmed.</p>
      {cancelError && <p className="mt-3 text-sm font-semibold text-red-600" role="alert">{cancelError}</p>}
      <button type="button" onClick={cancel} disabled={cancelling} className="mt-4 h-12 w-full rounded-full border-2 border-red-500 text-base font-bold text-red-600 disabled:opacity-60">
        {cancelling ? 'Cancelling…' : payment.method === 'ecocash' ? 'No PIN prompt? Cancel deposit' : 'Cancel deposit'}
      </button>
      <button type="button" onClick={onAgain} className="mt-3 text-sm font-semibold text-brand-600">Start a new deposit</button>
    </div>
  );
}

function MethodMark({ id }: { id: CardId }) {
  switch (id) {
    case 'cash':
      return (
        <span className="flex flex-col items-center leading-none">
          <span className="text-[11px] font-black uppercase tracking-wide text-[#0b1437]">Cash deposit</span>
          <Store className="mt-1 size-7 text-red-500" aria-hidden />
        </span>
      );
    case 'ecocash':
      return <span className="text-[17px] font-black tracking-tight text-[#d9121f]">Eco<span className="text-[#1d3f8f]">Cash</span></span>;
    case 'onemoney':
      return <span className="text-[15px] font-black tracking-tight text-[#109a45]">one<span className="text-[#f5a300]">money</span></span>;
    case 'innbucks':
      return (
        <span className="flex items-center gap-1">
          <span className="grid grid-cols-2 gap-0.5" aria-hidden>
            <span className="size-1.5 rounded-full bg-[#f7b500]" /><span className="size-1.5 rounded-full bg-[#7b3fe4]" />
            <span className="size-1.5 rounded-full bg-[#1fae7a]" /><span className="size-1.5 rounded-full bg-[#e5322d]" />
          </span>
          <span className="text-[15px] font-black tracking-tight text-[#0b1437]">InnBucks</span>
        </span>
      );
    case 'card':
      return (
        <span className="flex items-center gap-1.5">
          <span className="text-[19px] font-black italic tracking-tighter text-[#1a1f71]">VISA</span>
          <span className="flex" aria-hidden>
            <span className="size-4 rounded-full bg-[#eb001b]" />
            <span className="-ml-1.5 size-4 rounded-full bg-[#f79e1b]/90" />
          </span>
        </span>
      );
    case 'omari':
      return <span className="text-[19px] font-black tracking-tight text-[#f05a28]">O&apos;mari</span>;
    case 'usdt':
      return (
        <span className="flex items-center gap-1">
          <span className="grid size-5 place-items-center rounded-full bg-[#16a085] text-[11px] font-black text-white" aria-hidden>₮</span>
          <span className="text-[17px] font-black text-[#16a085]">USDT</span>
        </span>
      );
  }
}

/** Cash: no online payment, an agent or our team adds it to the balance. */
function CashDeposit({ phone }: { phone: string }) {
  return (
    <section aria-label="Cash deposit" className="mt-6 rounded-3xl bg-white p-5 ring-1 ring-black/5">
      <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900"><Store className="size-5 text-red-500" aria-hidden /> Pay with cash</h2>
      <ol className="mt-3 list-decimal space-y-1.5 pl-6 text-[15px] text-navy-900/85">
        <li>Go to a BetProStar agent, or message our support team to arrange it.</li>
        <li>Give your account number: <b className="tabular-nums">{phone}</b>.</li>
        <li>Hand over the cash. It is added to your balance and you get a notification.</li>
      </ol>
      <Link href="/chat/support" className="mt-4 flex h-12 items-center justify-center rounded-xl bg-navy-900 font-bold text-white">Message support</Link>
    </section>
  );
}

/* ---------------- withdraw ---------------- */

const W_STATUS: Record<WithdrawalView['status'], { label: string; cls: string }> = {
  pending: { label: 'Waiting for approval', cls: 'bg-amber-100 text-amber-800' },
  paid: { label: 'Sent to EcoCash', cls: 'bg-green-100 text-green-800' },
  rejected: { label: 'Not approved', cls: 'bg-red-100 text-red-700' },
};

function WithdrawTab({ options, balanceCents, phone, fullName, initial, onDone, activeBonuses, initialCheck }: { options: CashierOptions | null; balanceCents: number; phone: string; fullName: string | null; initial: WithdrawalView[]; onDone: (d: boolean) => void; activeBonuses: ActiveBonus[]; initialCheck: WithdrawalCheck | null }) {
  const own = useMemo(() => mobileMoneyNumber(phone, 'ecocash'), [phone]);
  const [name, setName] = useState(fullName ?? '');
  const [ecocash, setEcocash] = useState(own ? prettyLocal(own.local) : '');
  const [amount, setAmount] = useState('');
  const [requestId, setRequestId] = useState(newId);
  const [list, setList] = useState(initial);
  const [sent, setSent] = useState<WithdrawalView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // 100% deposit bonus rules: withdrawing before wagering is complete cancels the bonus and its winnings.
  const [bonusOpen, setBonusOpen] = useState(activeBonuses);
  const [acceptCancel, setAcceptCancel] = useState(false);
  const bonusCents = bonusOpen.reduce((a, b) => a + b.bonusCents, 0);
  const winningsCents = bonusOpen.reduce((a, b) => a + b.winningsCents, 0);
  const leftCents = bonusOpen.reduce((a, b) => a + Math.max(0, b.requiredCents - b.wageredCents), 0);
  // Withdrawal fee (too little bet since the last withdrawal) and free bets that are lost.
  const [check, setCheck] = useState(initialCheck);
  const [acceptTerms, setAcceptTerms] = useState(false);

  // Waiting requests: refresh their status every 20 seconds.
  useEffect(() => {
    if (!list.some((w) => w.status === 'pending')) return;
    const t = setInterval(async () => setList(await myWithdrawalsAction()), 20_000);
    return () => clearInterval(t);
  }, [list]);

  if (!options?.withdrawalsEnabled) {
    return (
      <div className="mt-8 rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100">
        <p className="text-lg font-bold">Withdrawals are paused right now</p>
        <p className="mt-1 text-sm text-muted">Please try again later.</p>
      </div>
    );
  }
  if (options.withdrawalOpenToday === false) {
    return (
      <div className="mt-8 space-y-4">
        <div className="rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100" role="status" data-testid="withdraw-closed-today">
          <p className="text-lg font-bold">Withdrawals are closed today</p>
          <p className="mt-1 text-sm text-muted">
            You can ask for a withdrawal on <b className="text-ink">{options.withdrawalDaysText}</b>. Your balance is safe until then.
          </p>
        </div>
        {list.length > 0 && <MyWithdrawals list={list} />}
      </div>
    );
  }
  const cents = Math.round(Number(amount || 0) * 100);
  const feeCents = check && check.feePercent > 0 ? Math.round((cents * check.feePercent) / 100) : 0;
  const availableCents = check ? Math.min(balanceCents, check.availableCents) : balanceCents;
  const termsApply = !!check && (check.feePercent > 0 || check.freeBets > 0 || check.freeBetWinningsCents > 0);
  const problem =
    name.trim().length < 3
      ? 'Enter your full name'
      : !mobileMoneyNumber(ecocash, 'ecocash')
        ? 'Enter a valid EcoCash number (077…, 078… or 079…)'
        : !amount || cents <= 0
          ? 'Enter an amount'
          : cents < options.minWithdrawalCents
            ? `The minimum withdrawal is ${formatUsd(options.minWithdrawalCents)}`
            : cents > options.maxWithdrawalCents
              ? `The maximum withdrawal is ${formatUsd(options.maxWithdrawalCents)}`
              : cents > balanceCents
                ? 'This is more than your balance'
                : cents > availableCents
                  ? `Free-bet winnings are taken back when you withdraw: you can withdraw up to ${formatUsd(availableCents)}`
                  : bonusOpen.length > 0 && !acceptCancel
                    ? 'Tick the box to confirm your bonus will be cancelled'
                    : termsApply && !acceptTerms
                      ? 'Tick the box to accept the withdrawal conditions'
                      : null;

  const submit = () => {
    setError(null);
    start(async () => {
      const r = await withdrawAction({ fullName: name, ecocash, amountUsd: cents / 100, clientRequestId: requestId, cancelBonus: bonusOpen.length > 0 && acceptCancel, acceptTerms: termsApply && acceptTerms });
      if (!r.ok) return setError(r.message);
      setSent(r.data);
      setList((l) => [r.data, ...l.filter((w) => w.id !== r.data.id)]);
      setAmount('');
      setRequestId(newId());
      setBonusOpen([]);
      setAcceptCancel(false);
      setAcceptTerms(false);
      setCheck(await withdrawalCheckAction());
      onDone(true);
    });
  };

  const inputCls = 'mt-1.5 w-full rounded-2xl border-2 border-brand-100 bg-white px-4 py-3.5 text-lg outline-none focus:border-brand-600';
  return (
    <div className="mt-6 space-y-4">
      {sent ? (
        <div className="rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100" role="status">
          <Clock className="mx-auto size-14 text-amber-500" aria-hidden />
          <p className="mt-3 text-2xl font-black">Waiting for approval</p>
          <p className="mt-1 text-muted">
            Your request to withdraw {formatUsd(sent.amountCents)} to EcoCash {sent.ecocashNumber.replace(/^\+263/, '0')} has been sent.
          </p>
          {sent.feeCents > 0 && <p className="mt-1 text-sm text-muted">Withdrawal fee: {formatUsd(sent.feeCents)}</p>}
          <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">Withdrawals take 2 to 5 minutes once approved.</p>
          <button
            type="button"
            onClick={() => {
              setSent(null);
              onDone(false);
            }}
            className="mt-5 text-sm font-semibold text-brand-600"
          >
            New withdrawal
          </button>
        </div>
      ) : (
        <form
          className="space-y-4 rounded-3xl bg-white p-5 ring-1 ring-brand-100"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) submit();
          }}
        >
          <div className="flex items-center gap-3">
            <BrandBadge id="ecocash" />
            <p className="text-sm text-muted">Withdraw to your EcoCash wallet. Available: <b className="text-navy-900">{formatUsd(balanceCents)}</b></p>
          </div>
          <label className="block text-sm font-semibold text-navy-900/80">
            Full name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="As registered on EcoCash" className={inputCls} />
          </label>
          <label className="block text-sm font-semibold text-navy-900/80">
            EcoCash number
            <input value={ecocash} onChange={(e) => setEcocash(e.target.value)} inputMode="tel" autoComplete="tel-national" placeholder="077 123 4567" className={inputCls} />
          </label>
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="withdraw-amount" className="text-sm font-semibold text-navy-900/80">Amount (USD)</label>
              <button type="button" onClick={() => setAmount(String(Math.min(availableCents, options.maxWithdrawalCents) / 100))} className="text-xs font-bold text-brand-600">
                Max
              </button>
            </div>
            <input id="withdraw-amount" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 9))} inputMode="decimal" placeholder="0.00" className={`${inputCls} text-2xl font-bold tabular-nums`} />
          </div>
          {bonusOpen.length > 0 && (
            <div role="alert" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
              <p className="font-bold">You have an active bonus</p>
              <p className="mt-1">
                Your bonus wagering is not complete ({formatUsd(leftCents)} left to bet). Withdrawing now cancels your {formatUsd(bonusCents)} bonus
                {winningsCents > 0 ? ` and ${formatUsd(winningsCents)} bonus winnings` : ''}. Your own money is not affected.
              </p>
              <label className="mt-2 flex items-start gap-2 font-semibold">
                <input type="checkbox" checked={acceptCancel} onChange={(e) => setAcceptCancel(e.target.checked)} className="mt-0.5 size-4" />
                I understand my bonus will be cancelled
              </label>
            </div>
          )}
          {termsApply && check && (
            <div role="alert" data-testid="withdraw-terms" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
              <p className="font-bold">Before you withdraw</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {check.feePercent > 0 && (
                  <li>
                    You received free bets and have bet <b>{formatUsd(check.stakedCents)}</b> of the <b>{formatUsd(check.neededCents)}</b> needed ({check.turnoverPercent}% of your deposits). Withdrawing now has a{' '}
                    <b>{check.feePercent}% fee</b>
                    {cents > 0 && (
                      <>
                        {' '}
                        of <b>{formatUsd(feeCents)}</b>: you receive <b>{formatUsd(cents - feeCents)}</b>
                      </>
                    )}
                    . Bet <b>{formatUsd(check.leftToBetCents)}</b> more to withdraw with no fee.
                  </li>
                )}
                {check.freeBets > 0 && (
                  <li>
                    Your <b>{check.freeBets} unused free bet{check.freeBets === 1 ? '' : 's'}</b> ({formatUsd(check.freeBetsCents)}) will be cancelled.
                  </li>
                )}
                {check.freeBetWinningsCents > 0 && (
                  <li>
                    <b>{formatUsd(check.freeBetWinningsCents)}</b> won with free bets will be taken back.
                  </li>
                )}
              </ul>
              <label className="mt-2 flex items-start gap-2 font-semibold">
                <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} className="mt-0.5 size-4" />
                I understand and want to withdraw
              </label>
            </div>
          )}
          {problem && (name || ecocash || amount) && <p className="text-sm font-semibold text-red-700">{problem}</p>}
          {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
          <button type="submit" disabled={pending || problem !== null} className="flex h-16 w-full items-center justify-center gap-2 rounded-full bg-brand-600 text-xl font-bold text-white disabled:bg-brand-600/40">
            {pending && <Loader2 className="size-5 animate-spin" aria-hidden />} Submit
          </button>
          <p className="text-center text-sm text-muted">Requests are approved by BetProStar. Withdrawals take 2 to 5 minutes.</p>
        </form>
      )}

      {list.length > 0 && <MyWithdrawals list={list} />}
    </div>
  );
}

function MyWithdrawals({ list }: { list: WithdrawalView[] }) {
  return (
    <section aria-label="My withdrawals">
      <h2 className="mb-2 text-sm font-bold text-navy-900/80">My withdrawals</h2>
      <ul className="divide-y divide-brand-100 overflow-hidden rounded-3xl bg-white ring-1 ring-brand-100">
        {list.map((w) => (
          <li key={w.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="font-bold tabular-nums">
                {w.status === 'paid' && w.sentCents != null && w.sentCents < w.amountCents ? (
                  <>
                    {formatUsd(w.sentCents)} sent <span className="text-xs font-semibold text-muted">· {formatUsd(w.amountCents - w.sentCents)} back in balance</span>
                  </>
                ) : (
                  formatUsd(w.amountCents)
                )}
              </p>
              <p className="truncate text-xs text-muted">
                EcoCash {w.ecocashNumber.replace(/^\+263/, '0')} · {new Date(w.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </p>
              {w.note && <p className="text-xs text-red-700">{w.note}</p>}
            </div>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${W_STATUS[w.status].cls}`}>{W_STATUS[w.status].label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
