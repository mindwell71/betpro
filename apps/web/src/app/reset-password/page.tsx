import { redirect } from 'next/navigation';
import { getPending } from '@/lib/auth';
import { AuthCard, TextLink } from '@/components/auth-ui';
import { ResetForm } from './reset-form';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Set a new password', robots: PRIVATE_PAGE };

export default async function ResetPage() {
  const pending = await getPending('reset_password');
  if (!pending) redirect('/forgot-password');
  return (
    <AuthCard
      title="Set a new password"
      subtitle={<>If <span className="font-semibold text-ink">{pending.maskedPhone}</span> has a BetProStar account, we sent it a 6-digit code.</>}
      footer={<>Wrong number? <TextLink href="/forgot-password">Start again</TextLink></>}
    >
      <ResetForm resendAt={pending.resendAt} />
    </AuthCard>
  );
}
