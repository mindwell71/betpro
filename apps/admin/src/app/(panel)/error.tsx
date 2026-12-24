'use client';

/** A page that failed to load (for example a section this login may not use) keeps the menu around it. */
export default function PanelError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto mt-10 max-w-md rounded-xl border border-line bg-white p-6 text-center">
      <p className="text-lg font-bold">This page could not be loaded</p>
      <p className="mt-1 text-sm text-muted">It may be a section your login cannot use, or the server is busy. Try again, or ask the owner for access.</p>
      <button onClick={reset} className="mt-3 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Try again</button>
    </div>
  );
}
