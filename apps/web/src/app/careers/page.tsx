import Link from 'next/link';
import { JOB_POSITIONS, labelOf } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { CareerForm } from './career-form';

export const metadata = {
  title: 'Work at BetProStar – Jobs',
  description: 'Apply for work at BetProStar: customer support, marketing, agent managers, payments and more. Send your CV and documents online.',
  alternates: { canonical: '/careers' },
};

interface Mine {
  application: { id: number; position: string; status: 'new' | 'shortlisted' | 'approved' | 'rejected'; reason: string | null; createdAt: string; decidedAt: string | null } | null;
  canApply: boolean;
  reapplyAt: string | null;
}

const STATUS: Record<string, { title: string; text: string; tone: string }> = {
  new: { title: 'Application received', text: 'Our team is reviewing your application. You will get a notification when there is news.', tone: 'border-brand-600 bg-brand-50' },
  shortlisted: { title: 'You are shortlisted', text: 'Good news: you are on our shortlist. We will contact you on your phone or email.', tone: 'border-go-600 bg-go-50' },
  approved: { title: 'Welcome to the team', text: 'Your application is approved. We will give you your staff login and explain your duties.', tone: 'border-go-600 bg-go-50' },
  rejected: { title: 'Not successful this time', text: 'Thank you for applying.', tone: 'border-red-500 bg-red-50' },
};

export default async function CareersPage() {
  const [player, token] = await Promise.all([getPlayer(), getToken()]);
  const mine = player && token ? await apiCall<Mine>('/jobs/me', { token }) : null;
  const state = mine?.ok ? mine.data : null;
  const app = state?.application;
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 lg:px-0">
      <h1 className="text-2xl font-black sm:text-3xl">Apply for work at BetProStar</h1>
      <p className="mt-2 text-muted">Join a growing Zimbabwean sports betting company. Fill in the form, send your CV and documents, and our team will contact you.</p>

      <section aria-labelledby="jobs-title" className="mt-6">
        <h2 id="jobs-title" className="mb-2 text-lg font-black">Jobs you can apply for</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {JOB_POSITIONS.filter((p) => p.key !== 'other').map((p) => (
            <li key={p.key} className="rounded-xl border border-line bg-card px-3 py-2.5 text-sm font-bold">💼 {p.label}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="apply-title" className="mt-8 rounded-2xl border border-line bg-card p-4 sm:p-6">
        <h2 id="apply-title" className="mb-4 text-xl font-black">Your application</h2>
        {!player ? (
          <div className="space-y-3">
            <p className="text-sm">Log in or create a free account to apply. We use your account&rsquo;s phone number to contact you.</p>
            <div className="flex gap-3">
              <Link href="/register?next=/careers" className="flex-1 rounded-xl bg-go-600 px-4 py-3 text-center font-black text-white hover:bg-go-700">Join</Link>
              <Link href="/login?next=/careers" className="flex-1 rounded-xl border-2 border-brand-600 px-4 py-3 text-center font-black text-brand-600">Log in</Link>
            </div>
          </div>
        ) : (
          <>
            {app && (
              <div role="status" data-testid="application-status" className={`mb-5 rounded-xl border p-4 text-ink dark:bg-white/5 ${STATUS[app.status]!.tone}`}>
                <p className="text-lg font-bold">{STATUS[app.status]!.title}</p>
                <p className="mt-1 text-sm">{labelOf(JOB_POSITIONS, app.position)} · sent {new Date(app.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                <p className="mt-1 text-sm">
                  {app.status === 'approved' && (app.position === 'till' || app.position === 'marketing')
                    ? 'Your application is approved. Your link and your monthly targets are on your Worker dashboard.'
                    : STATUS[app.status]!.text}
                </p>
                {app.status === 'rejected' && app.reason && <p className="mt-1 text-sm">Reason: {app.reason}</p>}
                {app.status === 'approved' && (app.position === 'till' || app.position === 'marketing') && (
                  <Link href="/worker" className="mt-2 inline-block rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-black text-white">Open your Worker dashboard</Link>
                )}
                {state?.reapplyAt && <p className="mt-1 text-sm">You can apply again from {new Date(state.reapplyAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.</p>}
              </div>
            )}
            {state?.canApply ? <CareerForm name={player.fullName ?? undefined} /> : !state && <p className="text-sm text-red-600">Could not load your application. Refresh the page.</p>}
          </>
        )}
      </section>
      <p className="mt-6 text-xs text-muted">BetProStar never asks for money to apply for a job. Report anyone who does to our support team.</p>
    </div>
  );
}
