'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { MessageCircle, X } from 'lucide-react';
import type { ChatEvent, ChatUnread } from './types';

interface ChatValue {
  signedIn: boolean;
  unread: ChatUnread;
  /** The chat currently on screen (its messages count as read). */
  setActive: (conversationId: number | null) => void;
  /** Rooms listen for live events. */
  subscribe: (fn: (e: ChatEvent) => void) => () => void;
  /** Lower a badge when a chat has been read. */
  markSeen: (kind: keyof Omit<ChatUnread, 'total'>, count: number) => void;
  /** Increases each time the live connection comes back after a drop. */
  reconnects: number;
}

const EMPTY: ChatUnread = { group: 0, direct: 0, support: 0, total: 0 };
const ChatContext = createContext<ChatValue>({ signedIn: false, unread: EMPTY, setActive: () => undefined, subscribe: () => () => undefined, markSeen: () => undefined, reconnects: 0 });

const URL_FOR = (e: Extract<ChatEvent, { type: 'message' }>) => (e.kind === 'group' ? '/chat' : e.kind === 'support' ? '/chat/support' : `/chat/messages/${e.conversationId}`);

/**
 * One live connection per tab: new messages update the badges, pop up as a toast when you're
 * elsewhere on the site, and reach any open chat room straight away.
 */
export function ChatProvider({ children, signedIn, initialUnread }: { children: React.ReactNode; signedIn: boolean; initialUnread: ChatUnread | null }) {
  const router = useRouter();
  const [unread, setUnread] = useState<ChatUnread>(initialUnread ?? EMPTY);
  const [reconnects, setReconnects] = useState(0);
  const [toast, setToast] = useState<{ title: string; text: string; href: string } | null>(null);
  const active = useRef<number | null>(null);
  const listeners = useRef(new Set<(e: ChatEvent) => void>());
  const lastGroupToast = useRef(0);

  // Server data wins whenever the page is re-rendered (navigation, refresh).
  useEffect(() => setUnread(initialUnread ?? EMPTY), [initialUnread]);

  useEffect(() => {
    if (!signedIn || typeof EventSource === 'undefined') return;
    let dropped = false;
    const es = new EventSource('/chat/stream');
    es.onopen = () => {
      if (dropped) {
        // Back online: catch up on anything missed while disconnected.
        dropped = false;
        setReconnects((n) => n + 1);
        router.refresh();
      }
    };
    es.onerror = () => {
      dropped = true;
    };
    es.onmessage = (msg) => {
      let e: ChatEvent;
      try {
        e = JSON.parse(msg.data) as ChatEvent;
      } catch {
        return;
      }
      listeners.current.forEach((fn) => fn(e));
      if (e.type !== 'message' || e.message.mine || e.conversationId === active.current) return;
      setUnread((u) => ({ ...u, [e.kind]: u[e.kind] + 1, total: u.total + 1 }));
      // Group chat can be busy: at most one pop-up every 20 seconds for it.
      if (e.kind === 'group') {
        if (Date.now() - lastGroupToast.current < 20_000) return;
        lastGroupToast.current = Date.now();
      }
      const text = e.message.body ?? (e.message.image ? '📷 Picture' : '');
      setToast({ title: e.kind === 'group' ? `${e.message.sender.displayName} in group chat` : e.message.sender.displayName, text: text.length > 90 ? `${text.slice(0, 87)}…` : text, href: URL_FOR(e) });
    };
    return () => es.close();
  }, [signedIn, router]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const subscribe = useCallback((fn: (e: ChatEvent) => void) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);
  const setActive = useCallback((id: number | null) => {
    active.current = id;
  }, []);
  const markSeen = useCallback((kind: keyof Omit<ChatUnread, 'total'>, count: number) => {
    setUnread((u) => {
      const n = Math.min(u[kind], Math.max(0, count));
      return { ...u, [kind]: u[kind] - n, total: Math.max(0, u.total - n) };
    });
  }, []);

  return (
    <ChatContext.Provider value={{ signedIn, unread, setActive, subscribe, markSeen, reconnects }}>
      {children}
      {toast && (
        <div role="status" className="fixed inset-x-3 top-16 z-[60] mx-auto flex max-w-sm items-start gap-3 rounded-2xl bg-navy-900 p-3 text-white shadow-xl lg:left-auto lg:right-6 lg:mx-0">
          <MessageCircle className="mt-0.5 size-5 shrink-0 text-green-400" aria-hidden />
          <Link href={toast.href} onClick={() => setToast(null)} className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold">{toast.title}</span>
            <span className="block truncate text-sm text-white/80">{toast.text}</span>
          </Link>
          <button onClick={() => setToast(null)} aria-label="Close" className="grid size-7 shrink-0 place-items-center rounded-lg hover:bg-white/10">
            <X className="size-4" />
          </button>
        </div>
      )}
    </ChatContext.Provider>
  );
}

export const useChat = () => useContext(ChatContext);
