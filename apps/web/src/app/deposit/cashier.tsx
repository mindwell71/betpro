'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, CheckCircle2, Clock, Loader2, ShieldCheck, Smartphone, X, XCircle, Zap } from 'lucide-react';
import { formatUsd, mobileMoneyNumber, PAYMENT_METHOD_INFO, QUICK_AMOUNTS_USD, type PaymentMethod } from '@betpro/shared';
import { BRAND, BrandBadge, BrandMark } from './pay-brand';
import { depositStatusAction, myWithdrawalsAction, startDepositAction, withdrawAction, type DepositView, type WithdrawalView } from './actions';

/** An unfinished wagering bonus (100% deposit bonus rules). */
export interface ActiveBonus { id: number; source: string; bonusCents: number; winningsCents: number; requiredCents: number; wageredCents: number; expiresAt: string }

export interface CashierOptions {
  depositsAvailable: boolean;
  methods: PaymentMethod[];
  minDepositCents: number;
  maxDepositCents: number;
  withdrawalsEnabled: boolean;
  minWithdrawalCents: number;
  maxWithdrawalCents: number;
}

const ALL: PaymentMethod[] = ['ecocash', 'onemoney', 'innbucks', 'card'];
/** Shown so players know they are coming; they can't be chosen yet. */
const SOON = [
  { id: 'omari', name: "O'mari" },
  { id: 'usdt', name: 'USDT (crypto)' },
] as const;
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
  returnedPayment,
  withdrawals: initialWithdrawals,
  activeBonuses = [],
}: {
  options: CashierOptions | null;
  balanceCents: number;
  phone: string;
  fullName: string | null;
  initialTab: 'deposit' | 'withdraw';
  returnedPayment: number | null;
  withdrawals: WithdrawalView[];
  activeBonuses?: ActiveBonus[];
}) {
  const [tab, setTab] = useState<'deposit' | 'withdraw'>(initialTab);
  const [depositStep, setDepositStep] = useState<1 | 2>(returnedPayment ? 2 : 1);
  const [withdrawDone, setWithdrawDone] = useState(false);
  const step: 1 | 2 = tab === 'deposit' ? depositStep : withdrawDone ? 2 : 1;

  return (
    <div className="mx-auto max-w-lg px-0 sm:px-4 sm:pt-4">
      <div className="min-h-[calc(100dvh-8rem)] rounded-t-[2rem] bg-[#f3f5fe] px-5 pb-6 pt-3 shadow-sm sm:rounded-[2rem]">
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
          <DepositTab options={options} phone={phone} step={depositStep} setStep={setDepositStep} returnedPayment={returnedPayment} />
        ) : (
          <WithdrawTab options={options} balanceCents={balanceCents} phone={phone} fullName={fullName} initial={initialWithdrawals} onDone={setWithdrawDone} activeBonuses={activeBonuses} />
        )}
      </div>
    </div>
  );
}

/* ---------------- deposit ---------------- */

function DepositTab({ options, phone, step, setStep, returnedPayment }: { options: CashierOptions | null; phone: string; step: 1 | 2; setStep: (s: 1 | 2) => void; returnedPayment: number | null }) {
  const available = options?.depositsAvailable ? options.methods : [];
  const [method, setMethod] = useState<PaymentMethod | null>(available[0] ?? null);
  const [amount, setAmount] = useState('50');
  const [number, setNumber] = useState('');
  const [payment, setPayment] = useState<DepositView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  // Default the number to the player's own phone when it fits the network.
  useEffect(() => {
    if (!method || !PAYMENT_METHOD_INFO[method].mobile) return;
    const own = mobileMoneyNumber(phone, method);
    setNumber(own ? prettyLocal(own.local) : '');
  }, [method, phone]);

  // Back from the Paynow card page (or reopened): follow that deposit.
  useEffect(() => {
    if (!returnedPayment) return;
    void depositStatusAction(returnedPayment).then((r) => (r.ok ? setPayment(r.data) : setError(r.message)));
  }, [returnedPayment]);

  // While the player approves on the phone, ask for news every 3 seconds (up to 10 minutes).
  const polls = useRef(0);
  useEffect(() => {
    if (!payment || payment.status !== 'pending' || payment.redirectUrl) return;
    polls.current = 0;
    const t = setInterval(async () => {
      if (++polls.current > 200) return clearInterval(t);
      const r = await depositStatusAction(payment.id);
      if (r.ok && r.data.status !== 'pending') {
        setPayment(r.data);
        if (r.data.status === 'paid') router.refresh();
        clearInterval(t);
      }
    }, 3000);
    return () => clearInterval(t);
  }, [payment, router]);

  const cents = Math.round(Number(amount || 0) * 100);
  const amountProblem = !options
    ? null
    : !amount || !Number.isFinite(cents) || cents <= 0
      ? 'Enter an amount'
      : cents < options.minDepositCents
        ? `Minimum ${formatUsd(options.minDepositCents)}`
        : cents > options.maxDepositCents
          ? `Maximum ${formatUsd(options.maxDepositCents)}`
          : null;
  const mobile = method ? PAYMENT_METHOD_INFO[method].mobile : false;
  const numberOk = !mobile || (method !== null && mobileMoneyNumber(number, method) !== null);

  const pay = () => {
    if (!method) return;
    setError(null);
    start(async () => {
      const r = await startDepositAction({ method, amountUsd: cents / 100, phone: mobile ? number : undefined });
      if (!r.ok) return setError(r.message);
      if (r.data.redirectUrl && r.data.redirectUrl.startsWith('https://')) {
        window.location.assign(r.data.redirectUrl); // Paynow's secure card page
        return;
      }
      setPayment(r.data);
    });
  };
  const restart = () => {
    setPayment(null);
    setError(null);
    setStep(1);
    router.replace('/deposit');
  };

  if (!options?.depositsAvailable) {
    return (
      <div className="mt-8 rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100">
        <p className="text-lg font-bold">Online deposits are not available right now</p>
        <p className="mt-1 text-sm text-muted">Please try again later, or contact support to deposit with an agent.</p>
      </div>
    );
  }

  if (payment) return <PaymentStatus payment={payment} onAgain={restart} />;

  if (step === 2 && method) {
    const info = PAYMENT_METHOD_INFO[method];
    return (
      <div className="mt-6 space-y-4">
        <button type="button" onClick={() => setStep(1)} className="flex items-center gap-1 text-sm font-semibold text-brand-600">
          <ArrowLeft className="size-4" aria-hidden /> Change
        </button>
        <div className="rounded-3xl bg-white p-5 ring-1 ring-brand-100">
          <div className="flex items-center gap-3">
            <BrandBadge id={method} />
            <div>
              <p className="text-sm text-muted">Deposit with {info.name}</p>
              <p className="text-3xl font-black tabular-nums text-navy-900">{formatUsd(cents)}</p>
            </div>
          </div>
          {mobile ? (
            <label className="mt-5 block text-sm font-semibold text-navy-900/80">
              {info.name} number
              <input
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                inputMode="tel"
                autoComplete="tel-national"
                placeholder={method === 'onemoney' ? '071 234 5678' : '077 123 4567'}
                className="mt-1.5 w-full rounded-2xl border-2 border-brand-100 bg-[#f3f5fe] px-4 py-3.5 text-xl tracking-wide outline-none focus:border-brand-600"
              />
              {!numberOk && number.length > 6 && <span className="mt-1 block text-xs font-normal text-red-700">Enter a valid {info.name} number</span>}
            </label>
          ) : (
            <p className="mt-4 text-sm text-muted">You will continue on Paynow&apos;s secure page to enter your card details, then come back here.</p>
          )}
          {mobile && <p className="mt-3 flex items-start gap-2 text-sm text-muted"><Smartphone className="mt-0.5 size-4 shrink-0" aria-hidden /> After you tap Pay, approve the payment on your phone with your PIN.</p>}
        </div>
        {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
        <button type="button" onClick={pay} disabled={pending || !numberOk} className="flex h-16 w-full items-center justify-center gap-2 rounded-full bg-brand-600 text-xl font-bold text-white disabled:opacity-50">
          {pending && <Loader2 className="size-5 animate-spin" aria-hidden />} Pay {formatUsd(cents)}
        </button>
        <SecureNote />
      </div>
    );
  }

  return (
    <div className="mt-6">
      <p className="mb-2.5 text-sm font-bold uppercase tracking-wider text-navy-900/60">Choose how to pay</p>
      <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {ALL.filter((m) => available.includes(m)).map((m) => {
          const info = PAYMENT_METHOD_INFO[m];
          const on = method === m;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${info.name}, ${info.speed}`}
              onClick={() => setMethod(m)}
              className={`group relative h-[104px] overflow-hidden rounded-[22px] bg-gradient-to-br p-3.5 text-left shadow-[0_8px_24px_-10px_rgba(10,20,60,0.55)] transition duration-200 active:scale-[0.97] ${BRAND[m].bg} ${on ? `ring-4 ring-offset-2 ring-offset-[#f3f5fe] ${BRAND[m].ring} -translate-y-0.5` : 'hover:-translate-y-0.5'}`}
            >
              <span className={`pointer-events-none absolute -right-6 -top-8 size-24 rounded-full opacity-45 blur-2xl ${BRAND[m].glow}`} aria-hidden />
              <span className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.14)_1px,transparent_0)] [background-size:12px_12px]" aria-hidden />
              <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent" aria-hidden />
              <span className="relative flex h-full flex-col justify-between">
                <BrandMark id={m} />
                <span className="flex items-center justify-between gap-1">
                  <span className="sr-only">{info.name}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/25 px-2 py-0.5 text-[11px] font-bold text-white backdrop-blur-sm">
                    <Zap className="size-3 fill-current" aria-hidden /> {info.speed}
                  </span>
                  <span className={`grid size-6 place-items-center rounded-full border-2 transition ${on ? 'border-white bg-white text-navy-900' : 'border-white/60 bg-white/10'}`}>
                    {on && <Check className="size-3.5" strokeWidth={3.5} aria-hidden />}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
        {SOON.map((s) => (
          <div key={s.id} aria-disabled="true" className={`relative h-[104px] overflow-hidden rounded-[22px] bg-gradient-to-br p-3.5 opacity-60 grayscale-[35%] ${BRAND[s.id].bg}`}>
            <span className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.12)_1px,transparent_0)] [background-size:12px_12px]" aria-hidden />
            <span className="relative flex h-full flex-col justify-between">
              <BrandMark id={s.id} />
              <span className="self-start rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-black uppercase tracking-wide text-navy-900">Coming soon</span>
            </span>
            <span className="sr-only">{s.name}: coming soon</span>
          </div>
        ))}
      </div>

      <label htmlFor="amount" className="mt-7 block text-lg font-semibold text-navy-900/80">Enter amount (USD)</label>
      <div className="mt-2 flex items-center justify-center gap-6 rounded-3xl border-[3px] border-brand-600 bg-brand-50/60 px-5 py-6">
        <span className="text-5xl font-black text-navy-900/60" aria-hidden>$</span>
        <input
          id="amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 9))}
          inputMode="decimal"
          className="w-40 bg-transparent text-center text-6xl font-black tabular-nums text-navy-900 outline-none"
        />
      </div>
      {amountProblem && amount !== '' && <p className="mt-1.5 text-sm font-semibold text-red-700">{amountProblem}</p>}
      <div className="mt-3 grid grid-cols-3 gap-3">
        {QUICK_AMOUNTS_USD.filter((q) => q * 100 <= options.maxDepositCents).map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => setAmount(String(q))}
            aria-pressed={cents === q * 100}
            className={`h-14 rounded-2xl text-xl font-bold ${cents === q * 100 ? 'bg-brand-600 text-white' : 'bg-brand-50 text-navy-900/80 ring-1 ring-brand-100'}`}
          >
            ${q}
          </button>
        ))}
      </div>

      <div className="sticky bottom-[92px] mt-6 lg:bottom-4">
        <button
          type="button"
          onClick={() => setStep(2)}
          disabled={!method || amountProblem !== null}
          className="h-16 w-full rounded-full bg-brand-600 text-xl font-bold text-white shadow-lg disabled:bg-brand-600/40 disabled:shadow-none"
        >
          Review deposit
        </button>
      </div>
      <SecureNote />
    </div>
  );
}

function SecureNote() {
  return (
    <p className="mt-4 flex items-center justify-center gap-2 text-sm text-muted">
      <ShieldCheck className="size-5 text-navy-900/70" aria-hidden /> Payments processed securely by Paynow
    </p>
  );
}

function PaymentStatus({ payment, onAgain }: { payment: DepositView; onAgain: () => void }) {
  const info = PAYMENT_METHOD_INFO[payment.method];
  if (payment.status === 'paid')
    return (
      <div className="mt-8 rounded-3xl bg-white p-6 text-center ring-1 ring-brand-100" role="status">
        <CheckCircle2 className="mx-auto size-16 text-green-600" aria-hidden />
        <p className="mt-3 text-2xl font-black">Deposit received</p>
        <p className="mt-1 text-muted">{formatUsd(payment.amountCents)} has been added to your balance.</p>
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
      <p className="mt-3 text-2xl font-black">{payment.redirectUrl ? 'Waiting for Paynow' : 'Check your phone'}</p>
      {payment.method === 'innbucks' && payment.authCode ? (
        <>
          <p className="mt-1 text-muted">Open InnBucks and pay {formatUsd(payment.amountCents)} with this code:</p>
          <p className="mt-3 text-4xl font-black tracking-[0.2em] text-navy-900">{payment.authCode}</p>
          <a href={`schinn.wbpycode://innbucks.co.zw?pymInnCode=${encodeURIComponent(payment.authCode)}`} className="mt-4 inline-block rounded-full bg-violet-700 px-6 py-3 font-bold text-white">Open InnBucks</a>
        </>
      ) : payment.redirectUrl ? (
        <p className="mt-1 text-muted">We are waiting for Paynow to confirm your {formatUsd(payment.amountCents)} card payment. This page updates by itself.</p>
      ) : (
        <p className="mt-1 text-muted">Approve the {formatUsd(payment.amountCents)} {info.name} payment on your phone with your PIN.</p>
      )}
      {payment.instructions && <p className="mt-3 rounded-2xl bg-[#f3f5fe] px-4 py-3 text-sm text-navy-900/80">{payment.instructions}</p>}
      <p className="mt-4 text-xs text-muted">Reference {payment.reference}. Your balance updates as soon as Paynow confirms the payment.</p>
      <button type="button" onClick={onAgain} className="mt-4 text-sm font-semibold text-brand-600">Start a new deposit</button>
    </div>
  );
}

/* ---------------- withdraw ---------------- */

const W_STATUS: Record<WithdrawalView['status'], { label: string; cls: string }> = {
  pending: { label: 'Waiting for approval', cls: 'bg-amber-100 text-amber-800' },
  paid: { label: 'Sent to EcoCash', cls: 'bg-green-100 text-green-800' },
  rejected: { label: 'Not approved', cls: 'bg-red-100 text-red-700' },
};

function WithdrawTab({ options, balanceCents, phone, fullName, initial, onDone, activeBonuses }: { options: CashierOptions | null; balanceCents: number; phone: string; fullName: string | null; initial: WithdrawalView[]; onDone: (d: boolean) => void; activeBonuses: ActiveBonus[] }) {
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
  const cents = Math.round(Number(amount || 0) * 100);
  const problem =
    name.trim().length < 3
      ? 'Enter your full name'
      : !mobileMoneyNumber(ecocash, 'ecocash')
        ? 'Enter a valid EcoCash number (077… or 078…)'
        : !amount || cents <= 0
          ? 'Enter an amount'
          : cents < options.minWithdrawalCents
            ? `The minimum withdrawal is ${formatUsd(options.minWithdrawalCents)}`
            : cents > options.maxWithdrawalCents
              ? `The maximum withdrawal is ${formatUsd(options.maxWithdrawalCents)}`
              : cents > balanceCents
                ? 'This is more than your balance'
                : bonusOpen.length > 0 && !acceptCancel
                  ? 'Tick the box to confirm your bonus will be cancelled'
                  : null;

  const submit = () => {
    setError(null);
    start(async () => {
      const r = await withdrawAction({ fullName: name, ecocash, amountUsd: cents / 100, clientRequestId: requestId, cancelBonus: bonusOpen.length > 0 && acceptCancel });
      if (!r.ok) return setError(r.message);
      setSent(r.data);
      setList((l) => [r.data, ...l.filter((w) => w.id !== r.data.id)]);
      setAmount('');
      setRequestId(newId());
      setBonusOpen([]);
      setAcceptCancel(false);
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
              <button type="button" onClick={() => setAmount(String(Math.min(balanceCents, options.maxWithdrawalCents) / 100))} className="text-xs font-bold text-brand-600">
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
          {problem && (name || ecocash || amount) && <p className="text-sm font-semibold text-red-700">{problem}</p>}
          {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
          <button type="submit" disabled={pending || problem !== null} className="flex h-16 w-full items-center justify-center gap-2 rounded-full bg-brand-600 text-xl font-bold text-white disabled:bg-brand-600/40">
            {pending && <Loader2 className="size-5 animate-spin" aria-hidden />} Submit
          </button>
          <p className="text-center text-sm text-muted">Requests are approved by BetProStar. Withdrawals take 2 to 5 minutes.</p>
        </form>
      )}

      {list.length > 0 && (
        <section aria-label="My withdrawals">
          <h2 className="mb-2 text-sm font-bold text-navy-900/80">My withdrawals</h2>
          <ul className="divide-y divide-brand-100 overflow-hidden rounded-3xl bg-white ring-1 ring-brand-100">
            {list.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-bold tabular-nums">{formatUsd(w.amountCents)}</p>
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
      )}
    </div>
  );
}
