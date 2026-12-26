import { STAFF_SECTIONS } from '@betpro/shared';

/** Section-by-section access for a staff member: none, view only, or view and change. */
export function PermissionsPicker({ value = {}, idPrefix }: { value?: Record<string, 'view' | 'manage'> | null; idPrefix: string }) {
  return (
    <fieldset className="col-span-full" aria-label="Sections this person can use">
      <legend className="mb-2 text-sm font-semibold">What can this person use?</legend>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">Section</th>
              <th className="px-2 py-2 text-center">None</th>
              <th className="px-2 py-2 text-center">View</th>
              <th className="px-2 py-2 text-center">Manage</th>
            </tr>
          </thead>
          <tbody>
            {STAFF_SECTIONS.map((s) => {
              const cur = value?.[s.key] ?? '';
              if (s.dashboardPart)
                return (
                  <tr key={s.key} className="border-t border-line bg-brand-50/40">
                    <td className="py-1.5 pl-8 pr-3" colSpan={4}>
                      <label className="flex cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          name={`perm_${s.key}`}
                          value="view"
                          defaultChecked={cur === 'view' || cur === 'manage'}
                          aria-label={`Dashboard shows: ${s.label}`}
                          id={`${idPrefix}-${s.key}`}
                          className="mt-0.5 size-4"
                        />
                        <span>
                          <span className="font-semibold">Show on their Dashboard: {s.label}</span>
                          <span className="block text-xs text-muted">{s.description}</span>
                        </span>
                      </label>
                    </td>
                  </tr>
                );
              return (
                <tr key={s.key} className="border-t border-line">
                  <td className="px-3 py-1.5">
                    <span className="font-semibold">{s.label}</span>
                    <span className="block text-xs text-muted">{s.description}</span>
                  </td>
                  {(['', 'view', 'manage'] as const).map((v) => (
                    <td key={v} className="px-2 py-1.5 text-center">
                      <input
                        type="radio"
                        name={`perm_${s.key}`}
                        value={v}
                        defaultChecked={cur === v}
                        aria-label={`${s.label}: ${v === '' ? 'no access' : v === 'view' ? 'view only' : 'view and change'}`}
                        id={`${idPrefix}-${s.key}-${v || 'none'}`}
                        className="size-4"
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-muted">View = can only look. Manage = can look and change. On the Dashboard they only see the parts you tick; everything else is hidden from them. Business finance, partners, job applications and staff stay with the owner only.</p>
    </fieldset>
  );
}
