import { apiRequest, canWrite, type Me } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { StaffResultForm, type StaffSelection } from './staff-result-form';

export const metadata = { title: 'Settle markets' };
export const dynamic = 'force-dynamic';

interface StaffMarkets {
  data: {
    marketId: number;
    market: string;
    eventId: number;
    match: string;
    competition: string;
    startsAt: string;
    score: string | null;
    halfTime: string | null;
    selections: (StaffSelection & { staffResult: string | null })[];
  }[];
}

export default async function SettleMarketsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const saved = Number((await searchParams).saved);
  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<StaffMarkets>('/tickets/staff-markets?limit=100')]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader
        title="Settle markets"
        subtitle="Most markets settle automatically 5 minutes after the final whistle, from the official score and the final statistics, events and line-ups. These could not be decided from verified data (no statistics, a market the rules don't know, a missing half-time score…). Check the official match information, mark each option, and the tickets are paid straight away. They stay pending until you do: nothing is voided automatically."
      />
      {Number.isInteger(saved) && saved >= 0 && (
        <p role="status" className="mb-4 rounded-lg bg-green-50 px-4 py-3 text-sm font-semibold text-green-800">
          Result saved. {saved} ticket{saved === 1 ? '' : 's'} settled.
        </p>
      )}
      {list.data.length === 0 ? (
        <Card>
          <Empty>Nothing to settle. Markets appear here once a match has finished and has bets on them.</Empty>
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {list.data.map((m) => (
            <Card key={m.marketId} className="p-4">
              <div className="mb-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{m.competition}</p>
                <h2 className="font-bold">{m.match}</h2>
                <p className="text-sm text-muted">
                  <LocalTime iso={m.startsAt} /> · Final score <span className="font-semibold text-ink">{m.score ?? 'not in yet'}</span>
                  {m.halfTime && <> · Half time {m.halfTime}</>}
                </p>
                <p className="mt-2 text-base font-bold text-brand-700">{m.market}</p>
              </div>
              <StaffResultForm marketId={m.marketId} market={m.market} selections={m.selections} disabled={!writable} />
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
