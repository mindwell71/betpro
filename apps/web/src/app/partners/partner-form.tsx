'use client';

import { useActionState } from 'react';
import { submitPartnerEnquiryAction, type PartnerFormState } from './actions';

const KINDS = [
  { value: 'investor', label: 'I want to invest in the business' },
  { value: 'business', label: 'Business partnership' },
  { value: 'advertising', label: 'Advertising & sponsorship' },
  { value: 'agents', label: 'Agent network / retail shops' },
  { value: 'other', label: 'Something else' },
];

const input = 'w-full rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink outline-none focus:border-brand-600 dark:bg-white/5';

export function PartnerForm({ name, phone, pkg }: { name?: string; phone?: string; pkg?: { id: number; name: string } }) {
  const [state, action, pending] = useActionState<PartnerFormState, FormData>(submitPartnerEnquiryAction, {});
  const v = state.values ?? {};
  if (state.ok)
    return (
      <div role="status" className="rounded-xl border border-brand-600 bg-brand-50 p-5 text-ink dark:bg-white/5">
        <p className="text-lg font-bold">Thank you, we have your request ✓</p>
        <p className="mt-1 text-sm">Our team will contact you on the phone number you gave. Never send money before you have met the owner and signed a written agreement.</p>
      </div>
    );
  return (
    <form key={JSON.stringify(v)} action={action} className="space-y-4">
      {pkg && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-800 dark:bg-white/10 dark:text-white" data-testid="chosen-package">
          Package: {pkg.name}
          <input type="hidden" name="packageId" value={pkg.id} />
        </p>
      )}
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">Full name</span>
        <input name="fullName" required minLength={2} maxLength={100} defaultValue={v.fullName ?? name} className={input} autoComplete="name" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">Phone number</span>
        <input name="phone" required inputMode="tel" maxLength={20} defaultValue={v.phone ?? phone} placeholder="0771 234 567" className={input} autoComplete="tel" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">Email <span className="font-normal text-muted">(optional)</span></span>
        <input name="email" type="email" maxLength={200} defaultValue={v.email} className={input} autoComplete="email" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">What are you interested in?</span>
        <select name="kind" required defaultValue={v.kind ?? 'investor'} className={input}>
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>{k.label}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">Tell us about yourself and your idea</span>
        <textarea name="message" required minLength={10} maxLength={2000} rows={5} defaultValue={v.message} className={input} placeholder="Who you are, what you would like to do with us, and roughly what size of partnership you have in mind." />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" required className="mt-1 size-4" />
        <span>I understand this is only a request to talk. BetProStar does not take money through this form and does not promise any profit or return.</span>
      </label>
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{state.error}</p>}
      <button disabled={pending} className="w-full rounded-xl bg-brand-600 py-3 text-base font-bold text-white hover:bg-brand-700 disabled:opacity-60">
        {pending ? 'Sending…' : 'Send my request'}
      </button>
    </form>
  );
}
