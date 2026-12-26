'use client';

import { useActionState, useState } from 'react';
import { EXPERIENCE_LEVELS, JOB_FILE_KINDS, JOB_POSITIONS, KNOWS_US, SALARY_BANDS, ZIM_PROVINCES } from '@betpro/shared';
import { FileText, ImageIcon, Loader2, Upload, X } from 'lucide-react';
import { shrinkImage } from '@/lib/shrink-image';
import { applyForWorkAction, type CareerFormState } from './actions';

const input = 'w-full rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink outline-none focus:border-brand-600 dark:bg-white/5';

type Uploaded = { id: string; kind: string; name: string; mime: string };

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const HINTS: Record<string, string> = {
  cv: 'A PDF, or clear pictures of each page (up to 3).',
  id: 'Front and back of your national ID (up to 2 pictures).',
  passport: 'Optional: the photo page of your passport.',
  photo: 'Optional: up to 3 clear pictures of yourself.',
};

/** One document group: pick files, each is sent at once, then shown with a remove button. */
function Documents({ kind, label, max, required, files, onAdd, onRemove }: { kind: string; label: string; max: number; required: boolean; files: Uploaded[]; onAdd: (f: Uploaded) => void; onRemove: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mine = files.filter((f) => f.kind === kind);
  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setError('');
    setBusy(true);
    for (const original of Array.from(list).slice(0, max - mine.length)) {
      // Phone photos are often 3-10 MB (or HEIC on iPhone): make them a normal-size JPEG first.
      const file = await shrinkImage(original);
      if (file.size > 5 * 1024 * 1024) {
        setError(`${original.name} is larger than 5 MB. Send a smaller PDF, or a photo instead.`);
        continue;
      }
      const res = await fetch(`/careers/upload?kind=${kind}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file }).catch(() => null);
      const data = res ? await res.json().catch(() => ({})) : {};
      if (!res) setError('No connection. Check your internet and try again.');
      else if (res.status === 413) setError(`${original.name} is too large. Send a smaller file.`);
      else if (!res.ok) setError(data.message ?? 'Could not send that file. Try again.');
      else onAdd({ id: data.id, kind, name: original.name, mime: data.mime });
    }
    setBusy(false);
  };
  return (
    <fieldset className="rounded-xl border border-line p-3" aria-label={label}>
      <legend className="px-1 text-sm font-bold">
        {label} {required ? <span className="text-red-600">*</span> : <span className="font-normal text-muted">(optional)</span>}
      </legend>
      <p className="text-xs text-muted">{HINTS[kind]}</p>
      {mine.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {mine.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-sm dark:bg-white/5">
              {f.mime === 'application/pdf' ? <FileText className="size-4 text-brand-600" aria-hidden /> : <ImageIcon className="size-4 text-go-600" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs font-bold text-go-600">Sent ✓</span>
              <button type="button" onClick={() => onRemove(f.id)} aria-label={`Remove ${f.name}`} className="grid size-7 place-items-center rounded-full hover:bg-white dark:hover:bg-white/10">
                <X className="size-4" aria-hidden />
              </button>
              <input type="hidden" name="fileId" value={f.id} />
            </li>
          ))}
        </ul>
      )}
      {mine.length < max && (
        <label className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-brand-500 px-3 py-3 text-sm font-bold text-brand-600 hover:bg-brand-50 dark:hover:bg-white/5">
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
          {busy ? 'Sending…' : `Add ${label}`}
          <input
            type="file"
            className="sr-only"
            multiple={max > 1}
            accept={kind === 'photo' ? 'image/*' : 'application/pdf,image/*'}
            onChange={(e) => {
              void pick(e.target.files);
              e.target.value = '';
            }}
            disabled={busy}
            aria-label={`Upload ${label}`}
          />
        </label>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
    </fieldset>
  );
}

export function CareerForm({ name }: { name?: string }) {
  const [state, action, pending] = useActionState<CareerFormState, FormData>(applyForWorkAction, {});
  const [files, setFiles] = useState<Uploaded[]>([]);
  const v = state.values ?? {};
  if (state.ok)
    return (
      <div role="status" className="rounded-xl border border-go-600 bg-go-50 p-5 text-ink dark:bg-white/5">
        <p className="text-lg font-bold">Thank you, your application is sent ✓</p>
        <p className="mt-1 text-sm">Our team will review it. You will get a notification here when there is news, and we may call you on your phone number.</p>
      </div>
    );
  const missing = JOB_FILE_KINDS.filter((k) => k.required && !files.some((f) => f.kind === k.key));
  return (
    <form action={action} className="space-y-4" aria-label="Job application">
      <Field label="Job you are applying for" hint="Till operator and Marketing: once we approve your documents you get your own link and monthly targets with pay levels on your Worker dashboard.">
        <select name="position" required defaultValue={v.position ?? 'support'} className={input}>
          {JOB_POSITIONS.map((p) => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name">
          <input name="fullName" required minLength={3} maxLength={120} defaultValue={v.fullName ?? name} className={input} autoComplete="name" />
        </Field>
        <Field label="Email" hint="Your staff login will use this email if you are hired.">
          <input name="email" type="email" required maxLength={254} defaultValue={v.email} className={input} autoComplete="email" />
        </Field>
        <Field label="Province">
          <select name="province" required defaultValue={v.province ?? 'Harare'} className={input}>
            {ZIM_PROVINCES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Country">
          <input name="country" required minLength={2} maxLength={60} defaultValue={v.country ?? 'Zimbabwe'} className={input} autoComplete="country-name" />
        </Field>
        <Field label="Town or city">
          <input name="town" maxLength={60} defaultValue={v.town} className={input} autoComplete="address-level2" />
        </Field>
        <Field label="Expected monthly salary">
          <select name="salaryBand" required defaultValue={v.salaryBand ?? ''} className={input}>
            <option value="" disabled>Choose…</option>
            {SALARY_BANDS.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Years of experience">
          <select name="experienceLevel" required defaultValue={v.experienceLevel ?? ''} className={input}>
            <option value="" disabled>Choose…</option>
            {EXPERIENCE_LEVELS.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Do you know about BetProStar?">
          <select name="knowsUs" required defaultValue={v.knowsUs ?? ''} className={input}>
            <option value="" disabled>Choose…</option>
            {KNOWS_US.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
        </Field>
        <Field label="How many WhatsApp channels or groups do you run?">
          <input name="whatsappChannels" type="number" required min={0} max={10000} inputMode="numeric" defaultValue={v.whatsappChannels ?? '0'} className={input} />
        </Field>
        <Field label="Followers on them, in total" hint="Optional: an estimate is fine.">
          <input name="whatsappFollowers" type="number" min={0} max={100000000} inputMode="numeric" defaultValue={v.whatsappFollowers} className={input} />
        </Field>
      </div>
      <Field label="Tell us about your experience">
        <textarea name="experience" required minLength={20} maxLength={2000} rows={4} defaultValue={v.experience} className={input} placeholder="Where you have worked, what you did, and your skills." />
      </Field>
      <Field label="How are you going to support BetProStar?">
        <textarea name="supportPlan" required minLength={20} maxLength={2000} rows={4} defaultValue={v.supportPlan} className={input} placeholder="For example: helping customers, bringing new players through your WhatsApp channels, recruiting agents in your area…" />
      </Field>

      <section aria-labelledby="docs-title" className="space-y-3">
        <h2 id="docs-title" className="text-lg font-black">Your documents</h2>
        <p className="text-sm text-muted">PDF, JPG, PNG or WebP, up to 5 MB each. Only the BetProStar owner can see them.</p>
        {JOB_FILE_KINDS.map((k) => (
          <Documents key={k.key} kind={k.key} label={k.label} max={k.max} required={k.required} files={files} onAdd={(f) => setFiles((x) => [...x, f])} onRemove={(id) => setFiles((x) => x.filter((f) => f.id !== id))} />
        ))}
      </section>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" required className="mt-1 size-4" />
        <span>My details and documents are true, and I agree that BetProStar may check them and contact me about this job.</span>
      </label>
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{state.error}</p>}
      {missing.length > 0 && <p className="text-sm text-muted">Still needed: {missing.map((m) => m.label).join(', ')}.</p>}
      <button disabled={pending || missing.length > 0} className="w-full rounded-xl bg-go-600 px-4 py-3.5 text-base font-black text-white hover:bg-go-700 disabled:opacity-60">
        {pending ? 'Sending…' : 'Send my application'}
      </button>
    </form>
  );
}
