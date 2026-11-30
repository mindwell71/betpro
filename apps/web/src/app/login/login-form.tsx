'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { loginAction, type FormState } from '../auth/actions';
import { Messages, PasswordField, PhoneField, SubmitButton, type CountryOption } from '@/components/auth-ui';

export function LoginForm({ countries, defaultCountry, next }: { countries: CountryOption[]; defaultCountry: string; next: string }) {
  const [state, action] = useActionState<FormState, FormData>(loginAction, {});
  return (
    <form action={action} className="space-y-4">
      <Messages state={state} />
      <input type="hidden" name="next" value={next} />
      <PhoneField countries={countries} defaultCountry={defaultCountry} values={state.values} />
      <PasswordField />
      <div className="text-right text-sm">
        <Link href="/forgot-password" className="font-semibold text-brand-600">Forgot password?</Link>
      </div>
      <SubmitButton>Log in</SubmitButton>
    </form>
  );
}
