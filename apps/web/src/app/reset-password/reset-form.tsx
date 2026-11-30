'use client';

import { useActionState, useState } from 'react';
import { resendAction, resetAction, type FormState } from '../auth/actions';
import { CodeField, Messages, PasswordField, ResendButton, SubmitButton } from '@/components/auth-ui';

export function ResetForm({ resendAt }: { resendAt: number }) {
  const [state, action] = useActionState<FormState, FormData>(resetAction, {});
  const [resendState, setResendState] = useState<FormState>({});
  return (
    <form action={action} className="space-y-4">
      <Messages state={state.error ? state : resendState} />
      <CodeField />
      <PasswordField label="New password" autoComplete="new-password" hint="At least 8 characters, with letters and numbers." />
      <PasswordField name="confirm" label="Repeat new password" autoComplete="new-password" />
      <SubmitButton>Set new password</SubmitButton>
      <p className="text-center text-sm text-muted">
        Didn&apos;t get it? <ResendButton resendAt={resendAt} action={resendAction.bind(null, 'reset_password')} onResult={setResendState} />
      </p>
    </form>
  );
}
