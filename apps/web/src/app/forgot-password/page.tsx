import { getPhoneCountries } from '@/lib/auth';
import { AuthCard, TextLink } from '@/components/auth-ui';
import { ForgotForm } from './forgot-form';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Forgot password', robots: PRIVATE_PAGE };

export default async function ForgotPage() {
  const { countries, defaultCountry } = await getPhoneCountries();
  return (
    <AuthCard title="Reset your password" subtitle="Enter your phone number and we'll text you a reset code." footer={<>Remembered it? <TextLink href="/login">Log in</TextLink></>}>
      <ForgotForm countries={countries} defaultCountry={defaultCountry} />
    </AuthCard>
  );
}
