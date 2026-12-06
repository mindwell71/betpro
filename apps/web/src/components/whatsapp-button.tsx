/**
 * Floating "Join our WhatsApp group" button. Opens the group invite link staff saved in the admin
 * panel (WhatsApp opens and offers to join). Phones: bottom-left above the bottom bar (the chat
 * button is on the right); computers: bottom-right, above the chat button.
 */
export function WhatsappButton({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Join our WhatsApp group"
      className="fixed bottom-28 left-3 z-30 flex items-center gap-1.5 rounded-full bg-[#25d366] py-1 pl-1.5 pr-2.5 text-xs font-bold text-white shadow-md shadow-black/25 transition hover:bg-[#1ebe5a] active:scale-95 lg:bottom-24 lg:left-auto lg:right-6"
    >
      <svg viewBox="0 0 32 32" className="size-5 shrink-0" aria-hidden>
        <path
          fill="currentColor"
          d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.2-.6-6-1.7l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9C4.9 9.8 9.9 4.9 16 4.9s11.1 4.9 11.1 10.9S22.1 26.4 16 26.4zm6.1-8.1c-.3-.2-2-1-2.3-1.1-.3-.1-.5-.2-.8.2-.2.3-.9 1.1-1.1 1.3-.2.2-.4.3-.7.1-.3-.2-1.4-.5-2.7-1.7-1-.9-1.7-2-1.9-2.3-.2-.3 0-.5.2-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.5 0-.6l-1.1-2.6c-.3-.7-.6-.6-.8-.6h-.7c-.2 0-.6.1-.9.4-.3.3-1.2 1.2-1.2 2.9s1.2 3.4 1.4 3.6c.2.2 2.4 3.7 5.9 5.1 2.9 1.1 3.5.9 4.1.9.6-.1 2-.8 2.3-1.6.3-.8.3-1.5.2-1.6-.1-.2-.3-.2-.6-.4z"
        />
      </svg>
      <span className="whitespace-nowrap">Join our WhatsApp group</span>
    </a>
  );
}
