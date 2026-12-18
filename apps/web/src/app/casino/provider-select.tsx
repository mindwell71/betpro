'use client';

import { useRouter } from 'next/navigation';

/** Game provider filter: picking one reloads the lobby with that provider's games. */
export function ProviderSelect({ providers, value, query }: { providers: { id: string; name: string }[]; value: string; query: Record<string, string> }) {
  const router = useRouter();
  return (
    <label className="block">
      <span className="sr-only">Game provider</span>
      <select
        aria-label="Game provider"
        value={value}
        onChange={(e) => {
          const p = new URLSearchParams({ ...query, provider: e.target.value });
          if (!e.target.value) p.delete('provider');
          p.delete('page');
          router.push(`/casino${p.size ? `?${p}` : ''}`);
        }}
        className="h-12 w-full rounded-xl bg-white px-3 text-[15px] font-semibold text-ink ring-1 ring-black/10 dark:bg-white/[0.06] dark:ring-white/10"
      >
        <option value="">All providers ({providers.length})</option>
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}
