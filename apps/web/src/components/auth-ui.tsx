'use client';

import Link from 'next/link';
import { useEffect, useId, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import { ChevronDown, Eye, EyeOff } from 'lucide-react';
import type { FormState } from '@/app/auth/actions';

export interface CountryOption { code: string; name: string; dial: string; flag: string }

export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="px-4 pt-5 lg:px-0 lg:pt-0">
      <div className="mx-auto max-w-md rounded-3xl border border-line bg-white p-5 sm:p-6">
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        <div className="mt-5">{children}</div>
        {footer && <div className="mt-5 text-center text-sm text-muted">{footer}</div>}
      </div>
    </div>
  );
}

export function Messages({ state }: { state: FormState }) {
  return (
    <>
      {state.error && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{state.error}</p>}
      {state.info && <p role="status" className="mb-4 rounded-xl bg-green-50 px-3 py-2.5 text-sm text-green-800">{state.info}</p>}
    </>
  );
}

const inputCls = 'w-full rounded-xl border border-line bg-white px-3 py-3 text-base outline-none focus:border-brand-500';

export function PhoneField({ countries, defaultCountry, values }: { countries: CountryOption[]; defaultCountry: string; values?: Record<string, string> }) {
  const [country, setCountry] = useState(values?.country || defaultCountry);
  const selected = countries.find((c) => c.code === country);
  const dial = selected?.dial ?? '';
  return (
    <div>
      <span className="text-sm font-semibold">Phone number</span>
      <div className="mt-1 flex gap-2">
        {/* Closed: flag + dialling code. Open: the native list with full country names. */}
        <span className="relative flex w-28 shrink-0 items-center justify-between rounded-xl border border-line bg-white px-3 text-base focus-within:border-brand-500">
          <span aria-hidden>{selected ? `${selected.flag} ${selected.dial}` : 'Country'}</span>
          <ChevronDown className="size-4 text-muted" aria-hidden />
          {/* The submitted value lives in a hidden input so React's post-submit form reset can't
              silently switch the country back to the default. */}
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            aria-label="Country"
            className="absolute inset-0 cursor-pointer opacity-0"
          >
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.name} ({c.dial})
              </option>
            ))}
          </select>
        </span>
        <input type="hidden" name="country" value={country} />
        <input
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          required
          defaultValue={values?.phone}
          placeholder={dial ? `${dial} or local number` : 'Mobile number'}
          aria-label="Phone number"
          className={inputCls}
        />
      </div>
    </div>
  );
}

export function PasswordField({ name = 'password', label = 'Password', autoComplete = 'current-password', hint }: { name?: string; label?: string; autoComplete?: string; hint?: string }) {
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      <div className="relative mt-1">
        <input id={id} name={name} type={show ? 'text' : 'password'} required autoComplete={autoComplete} maxLength={128} className={`${inputCls} pr-12`} />
        <button type="button" onClick={() => setShow((s) => !s)} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted" aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function CodeField() {
  return (
    <label className="block">
      <span className="text-sm font-semibold">6-digit code</span>
      <input
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        placeholder="••••••"
        aria-label="6-digit code"
        className={`${inputCls} mt-1 text-center font-mono text-2xl tracking-[0.5em]`}
      />
    </label>
  );
}

export function SubmitButton({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className="w-full rounded-xl bg-go-600 py-3 text-base font-bold text-white hover:bg-go-700 disabled:opacity-60">
      {pending ? 'Please wait…' : children}
    </button>
  );
}

/** "Resend code" with a countdown until the server allows another SMS. */
export function ResendButton({ resendAt, action, onResult }: { resendAt: number; action: () => Promise<FormState>; onResult: (s: FormState) => void }) {
  const [until, setUntil] = useState(resendAt);
  const [now, setNow] = useState(() => Date.now());
  const [pending, start] = useTransition();
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <button
      type="button"
      disabled={left > 0 || pending}
      onClick={() =>
        start(async () => {
          const r = await action();
          onResult(r);
          if (!r.error) setUntil(Date.now() + 60_000);
        })
      }
      className="font-semibold text-brand-600 disabled:text-muted"
    >
      {pending ? 'Sending…' : left > 0 ? `Resend code in ${left}s` : 'Resend code'}
    </button>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="font-semibold text-brand-600">{children}</Link>;
}
