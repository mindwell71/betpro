import { redirect } from 'next/navigation';
import { getPending } from '@/lib/auth';
import { AuthCard, TextLink } from '@/components/auth-ui';
import { VerifyForm } from './verify-form';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Verify your phone', robots: PRIVATE_PAGE };

export default async function VerifyPage() {
  const pending = await getPending('verify_phone');
  if (!pending) redirect('/register');
  return (
    <AuthCard
      title="Enter the code"
      subtitle={<>We sent a 6-digit code by SMS to <span className="font-semibold text-ink">{pending.maskedPhone}</span>. It expires in 10 minutes.</>}
      footer={<>Wrong number? <TextLink href="/register">Start again</TextLink></>}
    >
      <VerifyForm resendAt={pending.resendAt} />
    </AuthCard>
  );
}
