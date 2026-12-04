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

const RESULT: Record<'W' | 'D' | 'L', { cls: string; word: string }> = {
  W: { cls: 'bg-go-600 text-white', word: 'Won' },
  D: { cls: 'bg-gray-400 text-white', word: 'Drew' },
  L: { cls: 'bg-red-600 text-white', word: 'Lost' },
};
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function FormRow({ team, list }: { team: string; list: Info['form']['home'] }) {
  return (
    <div>
      <p className="text-sm font-semibold">{team}</p>
      {list.length === 0 ? (
        <p className="mt-1 text-xs text-muted">No recent results yet</p>
      ) : (
        <ol className="mt-1.5 flex flex-wrap gap-1.5" aria-label={`${team}: last ${list.length} results`}>
          {list.map((f, i) => (
            <li
              key={i}
              title={`${RESULT[f.result].word} ${f.goalsFor}–${f.goalsAgainst} ${f.venue === 'H' ? 'v' : 'at'} ${f.opponent}, ${shortDate(f.date)}`}
              aria-label={`${RESULT[f.result].word} ${f.goalsFor}–${f.goalsAgainst} ${f.venue === 'H' ? 'against' : 'at'} ${f.opponent}`}
              className={`grid size-7 place-items-center rounded-lg text-xs font-black ${RESULT[f.result].cls}`}
            >
              {f.result}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Head to head and recent form, then goals, cards, statistics and the league table, under the markets. */
export function MatchInfo({ info, live, home, away }: { info: Info; live: boolean; home: string; away: string }) {
  const hasEvents = info.events.length > 0;
  const hasStats = info.stats.length > 0;
  const h2h = info.headToHead ?? [];
  const form = info.form ?? { home: [], away: [] };
  const hasHistory = h2h.length > 0 || form.home.length > 0 || form.away.length > 0;
  return (
    <div className="space-y-3">
      <section id="history" className="scroll-mt-24 rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Head to head">
        <h2 className="font-bold">Head to head</h2>
        {!hasHistory && <p className="mt-1 text-sm text-muted">Earlier meetings and recent results appear here before kick-off, as soon as our data feed has them.</p>}
        {h2h.length > 0 && (
          <>
            <p className="mt-1 text-sm text-muted">
              Last {h2h.length} meeting{h2h.length > 1 ? 's' : ''}: {home} won {h2h.filter((m) => (m.home === home ? m.homeGoals > m.awayGoals : m.awayGoals > m.homeGoals)).length}, draws{' '}
              {h2h.filter((m) => m.homeGoals === m.awayGoals).length}, {away} won {h2h.filter((m) => (m.home === away ? m.homeGoals > m.awayGoals : m.awayGoals > m.homeGoals)).length}
            </p>
            <ul className="mt-2 divide-y divide-line">
              {h2h.map((m, i) => (
                <li key={i} className="grid grid-cols-[5.5rem_1fr_auto_1fr] items-center gap-2 py-2 text-sm">
                  <span className="text-xs text-muted">
                    {shortDate(m.date)}
                    {m.league && <span className="block truncate">{m.league}</span>}
                  </span>
                  <span className="truncate text-right font-semibold">{m.home}</span>
                  <span className="rounded-lg bg-surface px-2 py-0.5 text-center font-black tabular-nums">
                    {m.homeGoals} – {m.awayGoals}
                  </span>
                  <span className="truncate font-semibold">{m.away}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {(form.home.length > 0 || form.away.length > 0) && (
          <div className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
            <FormRow team={home} list={form.home} />
            <FormRow team={away} list={form.away} />
          </div>
        )}
      </section>
      <div id="stats" className="scroll-mt-24 space-y-3">
      {!hasEvents && !hasStats && !info.table && (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Statistics">
          <h2 className="font-bold">Statistics</h2>
          <p className="mt-1 text-sm text-muted">Live statistics start at kick-off; the league table shows here when the league has one.</p>
        </section>
      )}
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
    </div>
  );
}
