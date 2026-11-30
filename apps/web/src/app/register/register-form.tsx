'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { registerAction, type FormState } from '../auth/actions';
import { Messages, PasswordField, PhoneField, SubmitButton, type CountryOption } from '@/components/auth-ui';

export function RegisterForm({ countries, defaultCountry }: { countries: CountryOption[]; defaultCountry: string }) {
  const [state, action] = useActionState<FormState, FormData>(registerAction, {});
  return (
    <form action={action} className="space-y-4">
      <Messages state={state} />
      <label className="block">
        <span className="text-sm font-semibold">Full name</span>
        <input
          name="fullName"
          required
          minLength={2}
          maxLength={80}
          autoComplete="name"
          defaultValue={state.values?.fullName}
          placeholder="e.g. Tendai Moyo"
          className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-3 text-base outline-none focus:border-brand-500"
        />
        <span className="mt-1 block text-xs text-muted">Use your real name. It appears on your account and can&apos;t be changed later.</span>
      </label>
      <PhoneField countries={countries} defaultCountry={defaultCountry} values={state.values} />
      <PasswordField autoComplete="new-password" hint="At least 8 characters, with letters and numbers." />
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" name="acceptTerms" required className="mt-0.5 size-4 accent-green-600" />
        <span>
          I am 18 or older and I accept the <Link href="/terms" className="font-semibold text-brand-600">Terms</Link> and{' '}
          <Link href="/privacy" className="font-semibold text-brand-600">Privacy policy</Link>.
        </span>
      </label>
      <SubmitButton>Register</SubmitButton>
      <p className="text-center text-xs text-muted">We will text you a 6-digit code to confirm your number.</p>
    </form>
  );
}
