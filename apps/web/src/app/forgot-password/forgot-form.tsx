'use client';

import { useActionState } from 'react';
import { forgotAction, type FormState } from '../auth/actions';
import { Messages, PhoneField, SubmitButton, type CountryOption } from '@/components/auth-ui';

export function ForgotForm({ countries, defaultCountry }: { countries: CountryOption[]; defaultCountry: string }) {
  const [state, action] = useActionState<FormState, FormData>(forgotAction, {});
  return (
    <form action={action} className="space-y-4">
      <Messages state={state} />
      <PhoneField countries={countries} defaultCountry={defaultCountry} values={state.values} />
      <SubmitButton>Send reset code</SubmitButton>
    </form>
  );
}
