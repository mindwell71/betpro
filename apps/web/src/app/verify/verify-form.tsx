'use client';

import { useActionState, useState } from 'react';
import { resendAction, verifyAction, type FormState } from '../auth/actions';
import { CodeField, Messages, ResendButton, SubmitButton } from '@/components/auth-ui';

export function VerifyForm({ resendAt }: { resendAt: number }) {
  const [state, action] = useActionState<FormState, FormData>(verifyAction, {});
  const [resendState, setResendState] = useState<FormState>({});
  return (
    <form action={action} className="space-y-4">
      <Messages state={state.error ? state : resendState} />
      <CodeField />
      <SubmitButton>Verify</SubmitButton>
      <p className="text-center text-sm text-muted">
        Didn&apos;t get it? <ResendButton resendAt={resendAt} action={resendAction.bind(null, 'verify_phone')} onResult={setResendState} />
      </p>
    </form>
  );
}
