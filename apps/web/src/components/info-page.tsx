import Link from 'next/link';

export function InfoPage({ icon, title, children, cta }: { icon: string; title: string; children: React.ReactNode; cta?: { href: string; label: string } }) {
  return (
    <div className="px-4 pt-6 lg:px-0 lg:pt-0">
      <div className="rounded-3xl border border-line bg-white p-6 text-center sm:p-10">
        <div className="text-5xl" aria-hidden>{icon}</div>
        <h1 className="mt-3 text-2xl font-bold">{title}</h1>
        <div className="mx-auto mt-2 max-w-md space-y-2 text-muted">{children}</div>
        {cta && (
          <Link href={cta.href} className="mt-5 inline-block rounded-xl bg-brand-600 px-5 py-3 font-bold text-white hover:bg-brand-700">
            {cta.label}
          </Link>
        )}
      </div>
    </div>
  );
}
