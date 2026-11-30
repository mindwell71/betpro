import Link from 'next/link';

/**
 * Account forms. Accounts are delivered in the next phase (secure auth with hashed
 * passwords, sessions and rate limiting), so the fields are shown but disabled for now.
 */
export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const isLogin = mode === 'login';
  const input = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-3 outline-none disabled:cursor-not-allowed';
  return (
    <div className="px-4 pt-6 lg:px-0 lg:pt-0">
      <div className="mx-auto max-w-md rounded-3xl border border-line bg-white p-6">
        <h1 className="text-2xl font-bold">{isLogin ? 'Log in' : 'Create your account'}</h1>
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
          {isLogin ? 'Log in' : 'Registration'} opens soon — accounts are being set up.
        </p>
        <form className="mt-4 space-y-4" aria-disabled>
          <fieldset disabled className="space-y-4">
            <label className="block">
              <span className="text-sm font-semibold">Phone or email</span>
              <input className={input} autoComplete="username" />
            </label>
            {!isLogin && (
              <label className="block">
                <span className="text-sm font-semibold">Country</span>
                <input className={input} autoComplete="country-name" />
              </label>
            )}
            <label className="block">
              <span className="text-sm font-semibold">Password</span>
              <input type="password" className={input} autoComplete={isLogin ? 'current-password' : 'new-password'} />
            </label>
            {!isLogin && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" /> I am 18 or older and accept the Terms.
              </label>
            )}
            <button className="w-full rounded-xl bg-go-600 py-3 font-bold text-white disabled:opacity-50">
              {isLogin ? 'Log in' : 'Register'}
            </button>
          </fieldset>
        </form>
        <p className="mt-4 text-center text-sm text-muted">
          {isLogin ? "Don't have an account? " : 'Already have an account? '}
          <Link href={isLogin ? '/register' : '/login'} className="font-semibold text-brand-600">
            {isLogin ? 'Register' : 'Log in'}
          </Link>
        </p>
      </div>
    </div>
  );
}
