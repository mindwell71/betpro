import { Wrench } from 'lucide-react';
import { TelegramLogo } from './telegram-button';
import { Logo } from './logo';
import { WhatsappChoice } from './whatsapp-choice';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));

/** What players see while staff have the site in maintenance mode. It checks again every minute by itself. */
export function MaintenancePage({ message, endsAt, whatsappUrl, telegramUrl = null }: { message: string; endsAt: string | null; whatsappUrl: string | null; telegramUrl?: string | null }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-700 to-brand-900 px-4 py-10 text-center text-white" data-testid="maintenance-page">
      <meta httpEquiv="refresh" content="60" />
      <div className="rounded-2xl bg-white px-4 py-2"><Logo /></div>
      <div className="mt-8 flex size-20 items-center justify-center rounded-full bg-white/15">
        <Wrench className="size-10" aria-hidden />
      </div>
      <h1 className="mt-6 text-3xl font-black">We’ll be back soon</h1>
      <p className="mt-3 max-w-md whitespace-pre-line text-base text-white/90">{message}</p>
      {endsAt && (
        <p className="mt-4 rounded-full bg-white/15 px-4 py-2 text-sm font-semibold">
          Expected back: <span data-testid="maintenance-ends">{when(endsAt)}</span>
        </p>
      )}
      <a href="/" className="mt-8 rounded-full bg-white px-6 py-2.5 text-sm font-bold text-brand-800">Try again</a>
      {whatsappUrl && <WhatsappChoice url={whatsappUrl} />}
      {telegramUrl && (
        <a href={telegramUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#229ed9] px-5 py-2.5 font-bold text-white hover:bg-[#1c8bc0]">
          <TelegramLogo className="size-5" /> Telegram group
        </a>
      )}
      <p className="mt-10 text-xs text-white/70">This page refreshes by itself. 18+ · Bet responsibly.</p>
    </main>
  );
}
