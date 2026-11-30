import { redirect } from 'next/navigation';
import { getPhoneCountries, getPlayer } from '@/lib/auth';
import { AuthCard, TextLink } from '@/components/auth-ui';
import { RegisterForm } from './register-form';

export const metadata = { title: 'Register' };

export default async function RegisterPage() {
  if (await getPlayer()) redirect('/account');
  const { countries, defaultCountry } = await getPhoneCountries();
  return (
    <AuthCard title="Create your account" subtitle="Sign up with your phone number." footer={<>Already have an account? <TextLink href="/login">Log in</TextLink></>}>
      <RegisterForm countries={countries} defaultCountry={defaultCountry} />
    </AuthCard>
  );
}
