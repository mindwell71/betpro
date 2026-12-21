import Link from 'next/link';
import { apiRequest, type Me } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { ActionButton } from '@/components/action-button';
import { setPartnerEnquiryStatusAction } from '../../actions';

export const metadata = { title: 'Partner requests' };

type Status = 'new' | 'contacted' | 'closed';
interface Enquiry { id: number; fullName: string; phone: string; email: string | null; kind: string; message: string; status: Status; createdAt: string; packageName: string | null; partnerId: number | null }
interface List { data: Enquiry[]; counts: Record<Status, number> }

const KIND: Record<string, string> = { investor: 'Investor', business: 'Business partner', advertising: 'Advertising', agents: 'Agent network', other: 'Other' };
const TABS: { key: Status | 'all'; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'closed', label: 'Closed' },
  { key: 'all', label: 'All' },
];

export default async function PartnerRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') {
    return (
      <>
        <PageHeader title="Partner requests" />
        <Card className="p-6 text-sm">Only the owner can see partner requests.</Card>
      </>
    );
  }
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.key === sp.status)?.key ?? 'new') as Status | 'all';
  const list = await apiRequest<List>(`/partner-enquiries${tab === 'all' ? '' : `?status=${tab}`}`);
  return (
    <>
      <PageHeader title="Partner requests" subtitle="People who filled in “Become a partner” on the website. The site takes no money: contact them yourself and agree anything in a signed agreement." />
      <div className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.key} href={`/partner-requests?status=${t.key}`} className={`rounded-full border px-3 py-1 text-sm font-semibold ${t.key === tab ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white'}`}>
            {t.label}
            {t.key !== 'all' && <span className="ml-1 opacity-75">({list.counts[t.key]})</span>}
          </Link>
        ))}
      </div>
      {list.data.length === 0 ? (
        <Empty>No requests here.</Empty>
      ) : (
        <div className="space-y-3">
          {list.data.map((e) => (
            <Card key={e.id} className="p-4" >
              <div data-testid="partner-request" className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold">{e.fullName} <span className="ml-1 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-muted">{KIND[e.kind] ?? e.kind}</span>
                    {e.packageName && (
                      <Link href="/partner-investments" className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 underline">
                        Package: {e.packageName}{e.partnerId ? ' (approved)' : ' – approve in Partner investments'}
                      </Link>
                    )}
                  </p>
                  <p className="text-sm">
                    <a href={`tel:${e.phone}`} className="font-semibold text-brand-700 underline">{e.phone}</a>
                    {e.email && <> · <a href={`mailto:${e.email}`} className="text-brand-700 underline">{e.email}</a></>}
                  </p>
                  <p className="text-xs text-muted">{new Date(e.createdAt).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })} · {e.status}</p>
                </div>
                <div className="flex gap-2">
                  {e.status !== 'contacted' && (
                    <form action={setPartnerEnquiryStatusAction.bind(null, e.id, 'contacted')}>
                      <ActionButton variant="primary">Mark contacted</ActionButton>
                    </form>
                  )}
                  {e.status !== 'closed' && (
                    <form action={setPartnerEnquiryStatusAction.bind(null, e.id, 'closed')}>
                      <ActionButton>Close</ActionButton>
                    </form>
                  )}
                  {e.status === 'closed' && (
                    <form action={setPartnerEnquiryStatusAction.bind(null, e.id, 'new')}>
                      <ActionButton>Reopen</ActionButton>
                    </form>
                  )}
                </div>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm">{e.message}</p>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
