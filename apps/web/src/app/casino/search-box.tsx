'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';

/**
 * Game search: results appear as you type (after a short pause), or with the Search button / Enter.
 * A search looks through every game, whatever category tab was open; the provider filter stays.
 */
export function SearchBox({ q, provider }: { q: string; provider: string }) {
  const router = useRouter();
  const [value, setValue] = useState(q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef(q);

  useEffect(() => setValue(q), [q]);

  const go = (text: string) => {
    const t = text.trim().slice(0, 60);
    if (t === last.current) return;
    last.current = t;
    const p = new URLSearchParams({ ...(provider ? { provider } : {}), ...(t ? { q: t } : {}) });
    router.replace(`/casino${p.size ? `?${p}` : ''}`, { scroll: false });
  };

  return (
    <form
      role="search"
      action="/casino"
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (timer.current) clearTimeout(timer.current);
        last.current = '\u0000';
        go(value);
      }}
    >
      {provider && <input type="hidden" name="provider" value={provider} />}
      <label className="relative block min-w-0 flex-1">
        <span className="sr-only">Search games</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[#1550e0]" aria-hidden />
        <input
          name="q"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            setValue(v);
            if (timer.current) clearTimeout(timer.current);
            // Type at least 2 letters (or clear the box) and the results follow.
            if (v.trim().length >= 2 || v.trim() === '') timer.current = setTimeout(() => go(v), 450);
          }}
          placeholder="Search games"
          className="h-11 w-full rounded-xl bg-white pl-10 pr-9 text-[15px] text-[#0a1640] placeholder:text-[#5b6b94] [&::-webkit-search-cancel-button]:hidden"
        />
        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setValue('');
              go('');
            }}
            className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-[#5b6b94] hover:bg-black/5"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </label>
      <button type="submit" className="h-11 shrink-0 rounded-xl bg-[#15803d] px-4 text-[15px] font-bold text-white">
        Search
      </button>
    </form>
  );
}
