import { Logo } from '@/components/logo';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { expired } = await searchParams;
  return (
    <main className="grid min-h-dvh place-items-center bg-navy-900 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
        <Logo />
        <h1 className="mt-5 text-xl font-bold">Sign in to the back office</h1>
        <p className="mt-1 text-sm text-muted">Authorised staff only. Every action is logged.</p>
        <div className="mt-5">
          <LoginForm expired={expired === '1'} />
        </div>
      </div>
    </main>
  );
}
