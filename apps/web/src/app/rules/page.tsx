import { apiCall } from '@/lib/auth';

export const metadata = { title: 'Betting Rules', description: 'How betting works at BetProStar: stakes and limits, settlement, COMBINED bets, cash out, bonuses and wagering.', alternates: { canonical: '/rules' }, openGraph: { url: '/rules', title: 'Betting Rules', description: 'How betting works at BetProStar: stakes and limits, settlement, COMBINED bets, cash out, bonuses and wagering.' } };

/** Rules come from the admin panel, with the current limits filled in. Shown as plain text. */
export default async function RulesPage() {
  const r = await apiCall<{ text: string; updatedAt: string | null }>('/rules');
  const lines = r.ok ? r.data.text.split('\n') : [];
  return (
    <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
      <h1 className="text-xl font-bold">Betting rules</h1>
      {!r.ok ? (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.message}</p>
      ) : (
        <article className="space-y-1 rounded-2xl bg-white p-4 text-sm leading-relaxed ring-1 ring-line">
          {lines.map((line, i) =>
            /^\d+\.\s/.test(line) ? (
              <h2 key={i} className="pt-3 text-base font-bold first:pt-0">{line}</h2>
            ) : line.trim() === '' ? null : (
              <p key={i} className={line.startsWith('- ') ? 'pl-4 -indent-3' : ''}>{line.startsWith('- ') ? `• ${line.slice(2)}` : line}</p>
            ),
          )}
          {r.data.updatedAt && (
            <p className="pt-3 text-xs text-muted">
              Last updated {new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Harare' }).format(new Date(r.data.updatedAt))}
            </p>
          )}
        </article>
      )}
    </div>
  );
}
