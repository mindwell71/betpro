import { apiRequest } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui';
import { AviatorSettingsForm, VisibleSwitch, type AviatorSettings } from './form';

export const metadata = { title: 'Aviator (our game)' };
export const dynamic = 'force-dynamic';

interface Stats {
  rounds: number;
  bets: number;
  stake: string;
  payout: string;
  ggr: string;
}
type Overview =
  | { configured: false; visible: boolean }
  | {
      configured: true;
      visible: boolean;
      settings: AviatorSettings;
      status: { enabled: boolean; running: boolean; round_id: number | null; wallet: { pending: number; stuck: number; oldest_seconds: number } };
      last24h: Stats;
      last7d: Stats;
    };

const usd = (s: string) => `$${Number(s).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** BetProStar's own Aviator game: its settings (house edge, limits, name), whether rounds run, and its takings. */
export default async function OwnAviatorPage() {
  let o: Overview;
  try {
    o = await apiRequest<Overview>('/aviator');
  } catch (err) {
    return (
      <>
        <PageHeader title="Aviator (our game)" />
        <Card className="p-6 text-sm text-red-700">
          The Aviator game service is not answering: {err instanceof Error ? err.message : 'unknown error'}. Check that its containers are running.
        </Card>
      </>
    );
  }
  if (!o.configured)
    return (
      <>
        <PageHeader title="Aviator (our game)" />
        <VisibleSwitch visible={o.visible} />
        <Card className="space-y-2 p-6 text-sm">
          <p className="font-bold">Not set up on this server yet.</p>
          <p>Run this on the server once (it makes the keys, starts the game and gives it its own web address):</p>
          <pre className="overflow-x-auto rounded-lg bg-surface p-3 text-xs">sudo bash /opt/betprostar/scripts/setup-aviator.sh aviator.betprostar.com</pre>
        </Card>
      </>
    );
  const kept = (s: Stats) => (Number(s.stake) > 0 ? ` · ${((Number(s.ggr) / Number(s.stake)) * 100).toFixed(1)}% kept` : '');
  return (
    <>
      <PageHeader title="Aviator (our game)" subtitle="BetProStar's own Aviator. Bets and wins use players' balances and show in Casino figures and each player's casino bets." />
      <VisibleSwitch visible={o.visible} />
      <section className="mb-5 grid grid-cols-2 gap-2.5 md:grid-cols-4" aria-label="Aviator now">
        <Box label="Rounds" value={o.status.running ? 'Running' : 'Stopped'} tone={o.status.running ? 'good' : 'bad'} note={o.status.round_id ? `Round #${o.status.round_id}` : undefined} testid="av-running" />
        <Box label="Profit, last 24 hours" value={usd(o.last24h.ggr)} tone={Number(o.last24h.ggr) >= 0 ? 'good' : 'bad'} note={`${o.last24h.bets} bets · staked ${usd(o.last24h.stake)}${kept(o.last24h)}`} testid="av-24h" />
        <Box label="Profit, last 7 days" value={usd(o.last7d.ggr)} tone={Number(o.last7d.ggr) >= 0 ? 'good' : 'bad'} note={`${o.last7d.bets} bets · staked ${usd(o.last7d.stake)}${kept(o.last7d)}`} />
        <Box
          label="Payments to players waiting"
          value={String(o.status.wallet.pending)}
          tone={o.status.wallet.stuck > 0 ? 'bad' : undefined}
          note={o.status.wallet.stuck > 0 ? `${o.status.wallet.stuck} stuck: check the server` : 'Wins and refunds still being sent'}
        />
      </section>
      <AviatorSettingsForm initial={o.settings} />
    </>
  );
}

function Box({ label, value, note, tone, testid }: { label: string; value: string; note?: string; tone?: 'good' | 'bad'; testid?: string }) {
  return (
    <div className="rounded-xl bg-white p-3 ring-1 ring-line">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-black tabular-nums ${tone === 'good' ? 'text-green-700' : tone === 'bad' ? 'text-red-600' : ''}`} data-testid={testid}>
        {value}
      </p>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}
