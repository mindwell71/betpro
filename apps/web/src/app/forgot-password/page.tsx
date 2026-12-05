import { AuthCard, TextLink } from '@/components/auth-ui';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Forgot password', robots: PRIVATE_PAGE };

/** Passwords are reset by BetProStar staff (Admin → Players), after they check it is really you. */
export default function ForgotPage() {
  return (
    <AuthCard title="Forgot your password?" subtitle="Our team will set a new one for you." footer={<>Remembered it? <TextLink href="/login">Log in</TextLink></>}>
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>Contact BetProStar <TextLink href="/chat/support">support</TextLink> or your agent.</li>
        <li>Give them the phone number and full name on your account.</li>
        <li>Once they have checked it is you, they set a new password for you.</li>
        <li>Log in with the new password.</li>
      </ol>
    </AuthCard>
  );
}
