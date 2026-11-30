'use client';

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="px-4 pt-6 text-center lg:px-0">
      <div className="rounded-3xl border border-line bg-white p-8">
        <h1 className="text-xl font-bold">Something went wrong</h1>
        <p className="mt-2 text-muted">Please try again.</p>
        <button onClick={reset} className="mt-4 rounded-xl bg-brand-600 px-5 py-2.5 font-bold text-white">Try again</button>
      </div>
    </div>
  );
}
