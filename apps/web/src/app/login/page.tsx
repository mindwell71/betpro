import { redirect } from 'next/navigation';
import { getPhoneCountries, getPlayer } from '@/lib/auth';
import { AuthCard, TextLink } from '@/components/auth-ui';
import { LoginForm } from './login-form';

export const metadata = { title: 'Log in', description: 'Log in to your BetProStar account.', alternates: { canonical: '/login' }, openGraph: { url: '/login', title: 'Log in', description: 'Log in to your BetProStar account.' } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (await getPlayer()) redirect('/account');
  const { next } = await searchParams;
  const { countries, defaultCountry } = await getPhoneCountries();
  return (
    <AuthCard title="Log in" subtitle="Use your phone number and password." footer={<>New to BetProStar? <TextLink href="/register">Create an account</TextLink></>}>
      <LoginForm countries={countries} defaultCountry={defaultCountry} next={next ?? '/'} />
    </AuthCard>
  );
}
