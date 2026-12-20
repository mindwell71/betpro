'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Headset, MessageCircle } from 'lucide-react';
import { useChat } from './chat-provider';

const badge = (n: number) =>
  n > 0 ? (
    <span className="absolute -right-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white" aria-hidden>
      {n > 9 ? '9+' : n}
    </span>
  ) : null;

/** Header icon: support chat with the BetProStar team. */
export function SupportHeaderIcon() {
  const { unread } = useChat();
  const n = unread.support;
  return (
    <Link href="/chat/support" aria-label={n > 0 ? `Support, ${n} unread` : 'Support'} className="relative grid size-8 place-items-center rounded-lg text-navy-900 hover:bg-surface sm:size-9">
      <Headset className="size-5 sm:size-6" aria-hidden />
      {badge(n)}
    </Link>
  );
}

/** Floating group chat button (group and private messages), on every page except the chat pages. */
export function ChatButton() {
  const { unread } = useChat();
  const pathname = usePathname();
  if (pathname.startsWith('/chat')) return null;
  const n = unread.group + unread.direct;
  return (
    <Link
      href="/chat"
      aria-label={n > 0 ? `Chat, ${n} unread` : 'Chat'}
      data-hide-in-game
      className="fixed bottom-28 right-3 z-30 grid size-12 place-items-center rounded-full bg-brand-600 text-white shadow-lg shadow-brand-600/30 hover:bg-brand-700 lg:bottom-6 lg:right-6"
    >
      <MessageCircle className="size-6" aria-hidden />
      {badge(n)}
    </Link>
  );
}
