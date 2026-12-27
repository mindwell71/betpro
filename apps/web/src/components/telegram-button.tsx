/** Telegram's paper-plane mark (simple shape, drawn for this button). */
export function TelegramLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill="currentColor">
      <path d="M21.9 4.6 18.7 19.7c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13.4 1.4 11.9c-1-.3-1.1-1 .2-1.5L20.5 3.1c.9-.3 1.6.2 1.4 1.5Z" />
    </svg>
  );
}

/** A floating "Telegram group" button; it sits above the WhatsApp button when both are on. */
export function TelegramButton({ url, aboveWhatsapp }: { url: string; aboveWhatsapp: boolean }) {
  return (
    <div data-hide-in-game className={`fixed left-3 z-30 lg:left-auto lg:right-6 ${aboveWhatsapp ? 'bottom-[9.5rem] lg:bottom-[8.5rem]' : 'bottom-28 lg:bottom-24'}`}>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Telegram group"
        className="flex items-center gap-1.5 rounded-full bg-[#229ed9] py-1 pl-1.5 pr-2.5 text-xs font-bold text-white shadow-md shadow-black/25 transition hover:bg-[#1c8bc0] active:scale-95"
      >
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-white text-[#229ed9]">
          <TelegramLogo className="size-3.5 -translate-x-px" />
        </span>
        <span className="whitespace-nowrap">Telegram group</span>
      </a>
    </div>
  );
}
