import Link from 'next/link';

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-line bg-white ${className}`}>{children}</div>;
}

const STATUS: Record<string, string> = {
  live: 'bg-red-100 text-red-700',
  scheduled: 'bg-blue-100 text-blue-700',
  finished: 'bg-gray-100 text-gray-700',
  postponed: 'bg-amber-100 text-amber-800',
  cancelled: 'bg-gray-100 text-gray-500 line-through',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS[status] ?? 'bg-gray-100'}`}>{status}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-10 text-center text-sm text-muted">{children}</p>;
}

export function Pagination({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const btn = 'rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-medium';
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-muted">
      <span>Page {page} of {pages} · {total} total</span>
      <div className="flex gap-2">
        {page > 1 ? <Link className={btn} href={href(page - 1)}>Previous</Link> : <span className={`${btn} opacity-40`}>Previous</span>}
        {page < pages ? <Link className={btn} href={href(page + 1)}>Next</Link> : <span className={`${btn} opacity-40`}>Next</span>}
      </div>
    </div>
  );
}

export function ComingSoon({ title, phase, items }: { title: string; phase: string; items: string[] }) {
  return (
    <>
      <PageHeader title={title} subtitle={`Arrives in ${phase}`} />
      <Card className="p-6">
        <p className="font-semibold">This section is not built yet.</p>
        <p className="mt-1 text-sm text-muted">It depends on parts of the platform that come first. When it lands you will be able to:</p>
        <ul className="mt-3 list-inside list-disc space-y-1 text-sm">
          {items.map((i) => <li key={i}>{i}</li>)}
        </ul>
      </Card>
    </>
  );
}
