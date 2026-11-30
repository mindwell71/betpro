import { CalendarClock, WifiOff } from 'lucide-react';

export function EmptyState({ title, text, error = false }: { title: string; text: string; error?: boolean }) {
  const Icon = error ? WifiOff : CalendarClock;
  return (
    <div className="mx-4 flex flex-col items-center gap-2 rounded-3xl border border-dashed border-line bg-white px-6 py-10 text-center lg:mx-0">
      <span className={`grid size-12 place-items-center rounded-full ${error ? 'bg-red-50 text-red-600' : 'bg-brand-50 text-brand-600'}`}>
        <Icon className="size-6" aria-hidden />
      </span>
      <p className="font-bold">{title}</p>
      <p className="max-w-sm text-sm text-muted">{text}</p>
    </div>
  );
}
