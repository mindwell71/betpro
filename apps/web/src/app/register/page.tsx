import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getPhoneCountries, getPlayer } from '@/lib/auth';
import { AuthCard, TextLink } from '@/components/auth-ui';
import { RegisterForm } from './register-form';

export const metadata = { title: 'Register – Join BetProStar', description: 'Create your BetProStar account in a minute with your phone number and start betting on football and more.', alternates: { canonical: '/register' }, openGraph: { url: '/register', title: 'Register – Join BetProStar', description: 'Create your BetProStar account in a minute with your phone number and start betting on football and more.' } };

export default async function RegisterPage() {
  if (await getPlayer()) redirect('/account');
  const { countries, defaultCountry } = await getPhoneCountries();
  const ref = (await cookies()).get('bp_ref')?.value;
  const agentCode = ref && /^[A-Z0-9]{3,20}$/.test(ref) ? ref : undefined;
  return (
    <AuthCard title="Create your account" subtitle="Sign up with your phone number." footer={<>Already have an account? <TextLink href="/login">Log in</TextLink></>}>
      <RegisterForm countries={countries} defaultCountry={defaultCountry} agentCode={agentCode} />
    </AuthCard>
  );
}
