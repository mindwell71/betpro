import Link from 'next/link';

export interface LegalSection {
  id: string;
  title: string;
  body: React.ReactNode;
}

/** Long legal text (terms, privacy): a short intro, a list of contents, then numbered sections. */
export function LegalPage({ title, effective, intro, sections, related }: { title: string; effective: string; intro: React.ReactNode; sections: LegalSection[]; related?: { href: string; label: string }[] }) {
  return (
    <article className="px-4 pb-6 pt-4 lg:px-0 lg:pt-0">
      <div className="rounded-3xl border border-line bg-white p-5 sm:p-8">
        <h1 className="text-2xl font-black sm:text-3xl">{title}</h1>
        <p className="mt-1 text-sm text-muted">Effective {effective}</p>
        <div className="mt-4 space-y-2 text-[15px] leading-relaxed text-ink/90">{intro}</div>
        <nav aria-label="Contents" className="mt-5 rounded-2xl bg-surface p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">Contents</p>
          <ol className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
            {sections.map((s, i) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-brand-600 hover:underline">
                  {i + 1}. {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="mt-6 space-y-6">
          {sections.map((s, i) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-24">
              <h2 id={`${s.id}-h`} className="text-lg font-bold">
                {i + 1}. {s.title}
              </h2>
              <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink/90 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1">{s.body}</div>
            </section>
          ))}
        </div>
        {related && related.length > 0 && (
          <p className="mt-8 border-t border-line pt-4 text-sm text-muted">
            See also:{' '}
            {related.map((r, i) => (
              <span key={r.href}>
                {i > 0 && ' · '}
                <Link href={r.href} className="font-semibold text-brand-600 hover:underline">
                  {r.label}
                </Link>
              </span>
            ))}
          </p>
        )}
      </div>
    </article>
  );
}
