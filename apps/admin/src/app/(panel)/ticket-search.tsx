'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';

/** Type a ticket number (e.g. 1234 or #1234) and open that ticket. */
export function TicketSearch() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      role="search"
      aria-label="Find a ticket"
      className="mb-4 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const id = value.replace(/[^\d]/g, '');
        if (!id || Number(id) <= 0 || id.length > 12) {
          setError('Type the ticket number, for example 1234.');
          return;
        }
        setError('');
        router.push(`/bets/${Number(id)}`);
      }}
    >
      <label className="relative flex-1">
        <span className="sr-only">Ticket number</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          inputMode="numeric"
          placeholder="Find a ticket: type its number, e.g. 1234"
          className="w-full rounded-xl border border-line bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-600"
        />
      </label>
      <button className="rounded-xl bg-brand-600 px-4 text-sm font-bold text-white hover:bg-brand-700">Find ticket</button>
      {error && <p role="alert" className="basis-full text-sm font-semibold text-red-600">{error}</p>}
    </form>
  );
}
