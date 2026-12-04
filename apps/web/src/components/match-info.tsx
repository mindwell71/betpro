import { MATCH_STAT_LABEL, type MatchDetail } from '@betpro/shared';

type Info = NonNullable<MatchDetail['info']>;
type Ev = Info['events'][number];

const ICON: Record<Ev['type'], string> = {
  goal: '⚽',
  own_goal: '⚽',
  penalty: '⚽',
  missed_penalty: '✖',
  yellow: '🟨',
  red: '🟥',
  sub: '⇄',
  var: 'VAR',
};

const WHAT: Record<Ev['type'], string> = {
  goal: 'Goal',
  own_goal: 'Own goal',
  penalty: 'Penalty goal',
  missed_penalty: 'Missed penalty',
  yellow: 'Yellow card',
  red: 'Red card',
  sub: 'Substitution',
  var: 'VAR',
};

function EventRow({ e }: { e: Ev }) {
  const minute = `${e.minute}${e.extra ? `+${e.extra}` : ''}'`;
  const text = (
    <span className="min-w-0">
      <span className="font-semibold">{e.player ?? WHAT[e.type]}</span>
      {e.type === 'sub' && e.assist ? <span className="block text-xs text-muted">for {e.assist}</span> : null}
      {(e.type === 'goal' || e.type === 'penalty') && e.assist ? <span className="block text-xs text-muted">assist {e.assist}</span> : null}
      {e.type === 'own_goal' || e.type === 'penalty' || e.type === 'missed_penalty' ? <span className="block text-xs text-muted">{WHAT[e.type]}</span> : null}
      {e.type === 'var' && e.detail ? <span className="block text-xs text-muted">{e.detail}</span> : null}
    </span>
  );
  const icon = (
    <span className={`shrink-0 text-center ${e.type === 'var' ? 'rounded bg-ink px-1 text-[10px] font-bold text-white' : 'w-5'}`} aria-hidden>
      {ICON[e.type]}
    </span>
  );
  return (
    <li className="grid grid-cols-[1fr_3rem_1fr] items-center gap-2 py-1.5 text-sm" aria-label={`${minute} ${WHAT[e.type]}${e.player ? `, ${e.player}` : ''} (${e.side === 'home' ? 'home' : 'away'})`}>
      <span className="flex items-center justify-end gap-2 text-right">{e.side === 'home' ? <>{text}{icon}</> : null}</span>
      <span className="text-center text-xs font-bold tabular-nums text-muted">{minute}</span>
      <span className="flex items-center gap-2">{e.side === 'away' ? <>{icon}{text}</> : null}</span>
    </li>
  );
}

function StatRow({ s }: { s: Info['stats'][number] }) {
  const num = (v: string) => Number.parseFloat(v.replace('%', '')) || 0;
  const h = num(s.home);
  const a = num(s.away);
  const total = h + a;
  const hp = total > 0 ? Math.round((h / total) * 100) : 50;
  return (
    <li className="py-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-bold tabular-nums">{s.home}</span>
        <span className="text-xs text-muted">{MATCH_STAT_LABEL[s.type] ?? s.type}</span>
        <span className="font-bold tabular-nums">{s.away}</span>
      </div>
      <div className="mt-1 flex h-1.5 gap-1" aria-hidden>
        <div className="flex flex-1 justify-end overflow-hidden rounded-full bg-surface">
          <div className="h-full rounded-full bg-go-600" style={{ width: `${hp}%` }} />
        </div>
        <div className="flex-1 overflow-hidden rounded-full bg-surface">
          <div className="h-full rounded-full bg-brand-600" style={{ width: `${100 - hp}%` }} />
        </div>
      </div>
    </li>
  );
}

/** Goals, cards, substitutions, statistics and the league table, under the markets. */
export function MatchInfo({ info, live }: { info: Info; live: boolean }) {
  const hasEvents = info.events.length > 0;
  const hasStats = info.stats.length > 0;
  if (!hasEvents && !hasStats && !info.table) return null;
  return (
    <div className="space-y-3">
      {hasEvents && (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Match events">
          <h2 className="font-bold">Match events{live ? <span className="ml-2 text-xs font-semibold text-red-600">updated every minute</span> : null}</h2>
          <ol className="mt-2 divide-y divide-line">
            {info.events.map((e, i) => (
              <EventRow key={i} e={e} />
            ))}
          </ol>
        </section>
      )}
      {hasStats && (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Statistics">
          <h2 className="font-bold">Statistics</h2>
          <ul className="mt-2">
            {info.stats.map((s) => (
              <StatRow key={s.type} s={s} />
            ))}
          </ul>
        </section>
      )}
      {info.table && info.table.rows.length > 0 && (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="League table">
          <h2 className="font-bold">{info.table.name === 'Table' ? 'League table' : info.table.name}</h2>
          <div className="-mx-4 mt-2 overflow-x-auto px-4">
            <table className="w-full min-w-[320px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="w-7 py-1 font-semibold">#</th>
                  <th className="py-1 font-semibold">Team</th>
                  <th className="w-8 py-1 text-center font-semibold" title="Played">P</th>
                  <th className="hidden w-8 py-1 text-center font-semibold sm:table-cell" title="Won">W</th>
                  <th className="hidden w-8 py-1 text-center font-semibold sm:table-cell" title="Drawn">D</th>
                  <th className="hidden w-8 py-1 text-center font-semibold sm:table-cell" title="Lost">L</th>
                  <th className="w-10 py-1 text-center font-semibold" title="Goal difference">GD</th>
                  <th className="w-10 py-1 text-center font-semibold" title="Points">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {info.table.rows.map((r) => {
                  const ours = info.teamIds.includes(r.teamId);
                  return (
                    <tr key={`${r.rank}-${r.teamId}`} className={ours ? 'bg-go-50 font-bold' : ''} aria-current={ours ? 'true' : undefined}>
                      <td className="py-1.5 tabular-nums text-muted">{r.rank}</td>
                      <td className="max-w-0 truncate py-1.5">{r.team}</td>
                      <td className="py-1.5 text-center tabular-nums">{r.played}</td>
                      <td className="hidden py-1.5 text-center tabular-nums sm:table-cell">{r.won}</td>
                      <td className="hidden py-1.5 text-center tabular-nums sm:table-cell">{r.drawn}</td>
                      <td className="hidden py-1.5 text-center tabular-nums sm:table-cell">{r.lost}</td>
                      <td className="py-1.5 text-center tabular-nums">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                      <td className="py-1.5 text-center font-bold tabular-nums">{r.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
