import { apiRequest, canWrite, type AdminPromotion, type Me, type Paged, type PromotionGrant } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { deletePromotionAction, giveOfferToAllAction, runPromotionsAction, setPromotionActive, takeBackOfferAction } from '../../actions';
import { DeleteButton } from '@/components/delete-button';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { PromotionForm } from './promotion-form';
import { EditPromotion } from './edit-promotion';

export const metadata = { title: 'Promotions' };

const TYPE = { deposit: 'Deposit bonus', cashback: 'Cashback', big_friday: 'Big Friday', offer: 'Offer (players claim)' } as const;

export default async function PromotionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const onlyDeposit = (await searchParams).type === 'deposit';
  const [me, { data: all }, grants] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<{ data: AdminPromotion[] }>('/promotions'),
    apiRequest<Paged<PromotionGrant>>('/promotions/grants?pageSize=25'),
  ]);
  const writable = canWrite(me.role);
  // Admin menu "Deposit bonus": only deposit bonuses (percentage packages by deposit range, wagering).
  const data = onlyDeposit ? all.filter((p) => p.type === 'deposit' && !p.code) : all;
  const totalCents = data.reduce((a, p) => a + p.grantedCents, 0);
  return (
    <>
      <PageHeader
        title={onlyDeposit ? 'Deposit bonus' : 'Promotions'}
        subtitle={
          onlyDeposit
            ? 'Bonus money on deposits: a percentage for each deposit range (levels), a maximum bonus, and how many times players must bet the bonus before it can be withdrawn. Bonus money works on sportsbook tickets only, never casino games.'
            : 'Deposit bonuses, cashback, Big Friday, offers players claim and promo codes (for free spins and bulk bonus see their own pages). Choose who can get each one (who deposited, who registered, who played N tickets…). Every reward is paid once and recorded below.'
        }
      >
        <form action={runPromotionsAction}>
          <ActionButton disabled={!writable} title="Pay due cashback and Big Friday rewards, and expire old free bets, now. This also runs every 10 minutes.">Run now</ActionButton>
        </form>
      </PageHeader>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs uppercase text-muted">Active promotions</p><p className="text-2xl font-bold">{data.filter((p) => p.active).length}</p></Card>
        <Card className="p-4"><p className="text-xs uppercase text-muted">Rewards given</p><p className="text-2xl font-bold">{data.reduce((a, p) => a + p.grants, 0)}</p></Card>
        <Card className="p-4"><p className="text-xs uppercase text-muted">Total value given</p><p className="text-2xl font-bold">{formatUsd(totalCents)}</p></Card>
      </div>
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">{onlyDeposit ? 'New deposit bonus' : 'New promotion'}</h2>
        <PromotionForm disabled={!writable} />
      </Card>
      <Card className="mb-4 overflow-x-auto">
        {data.length === 0 ? (
          <Empty>No promotions yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Promotion</th><th className="px-4 py-2.5">Rules</th><th className="px-4 py-2.5">Dates</th><th className="px-4 py-2.5">Given</th><th className="px-4 py-2.5 text-right">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5">
                    <span className="block font-semibold">{p.name}</span>
                    <span className="text-xs text-muted">{p.code ? 'Promo code' : TYPE[p.type]}</span>
                    {p.code && <span className="mt-1 block w-fit rounded-md bg-navy-900 px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-white">{p.code}</span>}
                  </td>
                  <td className="max-w-sm px-4 py-2.5 text-xs">
                    {p.summary}
                    <span className="mt-1 block font-semibold text-brand-700">Who: {p.forWho}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted">
                    {p.startsAt ? <LocalTime iso={p.startsAt} /> : 'Any time'} – {p.endsAt ? <LocalTime iso={p.endsAt} /> : 'no end'}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {p.grants} · {formatUsd(p.grantedCents)}
                    {p.type === 'offer' && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        <form action={giveOfferToAllAction.bind(null, p.id)}>
                          <ActionButton variant="primary" disabled={!writable} title="Give this reward now (no target needed) to every active player it is for (see Who). Players who already have it are skipped.">Give to all it is for</ActionButton>
                        </form>
                        <form action={takeBackOfferAction.bind(null, p.id)}>
                          <ActionButton variant="danger" disabled={!writable} title="Remove the unused part of this offer's bonuses and unused free bets from every player now.">Take back unused</ActionButton>
                        </form>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <span className="mb-1 block"><EditPromotion promotion={p} disabled={!writable} /></span>
                    <form action={setPromotionActive.bind(null, p.id, !p.active)} className="inline-flex items-center gap-2">
                      <span className={`text-xs font-semibold ${p.active ? 'text-green-700' : 'text-muted'}`}>{p.active ? 'Active' : 'Off'}</span>
                      <ActionButton variant={p.active ? 'danger' : 'default'} disabled={!writable}>{p.active ? 'Turn off' : 'Turn on'}</ActionButton>
                    </form>
                    <span className="mt-1 block">
                      <DeleteButton action={deletePromotionAction.bind(null, p.id)} disabled={!writable} confirm={`Delete the promotion "${p.name}"? It stops at once and is removed from the site. Rewards already given stay with players.`} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <h2 className="mb-2 font-bold">Latest rewards</h2>
      <Card className="overflow-x-auto">
        {grants.data.length === 0 ? (
          <Empty>No rewards given yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">When</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Promotion</th><th className="px-4 py-2.5">Paid as</th><th className="px-4 py-2.5 text-right">Amount</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {grants.data.map((g) => (
                <tr key={g.id}>
                  <td className="px-4 py-2.5 text-xs text-muted"><LocalTime iso={g.createdAt} /></td>
                  <td className="px-4 py-2.5"><span className="block">{g.playerName ?? '—'}</span><span className="text-xs tabular-nums text-muted">{g.phone}</span></td>
                  <td className="px-4 py-2.5">{g.promotionName ?? g.note ?? 'Manual'}</td>
                  <td className="px-4 py-2.5">{g.rewardType === 'cash' ? 'Cash' : 'Free bet'}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatUsd(g.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
