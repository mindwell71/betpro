'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useChat } from './chat-provider';

export function ChatTabs() {
  const pathname = usePathname();
  const { unread } = useChat();
  const tabs = [
    { href: '/chat', label: 'Group', n: unread.group, active: pathname === '/chat' },
    { href: '/chat/messages', label: 'Messages', n: unread.direct, active: pathname.startsWith('/chat/messages') },
    { href: '/chat/support', label: 'Support', n: unread.support, active: pathname.startsWith('/chat/support') },
  ];
  return (
    <nav className="grid grid-cols-3 gap-1 rounded-2xl bg-white p-1 ring-1 ring-line" aria-label="Chat">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-semibold ${t.active ? 'bg-brand-600 text-white' : 'text-muted hover:bg-surface'}`}>
          {t.label}
          {t.n > 0 && <span className={`rounded-full px-1.5 text-[11px] font-bold ${t.active ? 'bg-white text-brand-700' : 'bg-red-600 text-white'}`}>{t.n > 99 ? '99+' : t.n}</span>}
        </Link>
      ))}
    </nav>
  );
}
