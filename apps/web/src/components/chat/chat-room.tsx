'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { BadgeCheck, ImagePlus, MoreVertical, PenLine, Reply, SendHorizontal, X } from 'lucide-react';
import { ImageAnnotator } from '@betpro/annotate';
import { CHAT_MAX_LENGTH } from '@betpro/shared/chat';
import { blockPlayerAction, latestChatAction, markChatReadAction, olderChatAction, openDirectChatAction, reportMessageAction, sendChatAction } from '@/app/chat/actions';
import { useChat } from './chat-provider';
import type { ChatMessage } from './types';

interface Props {
  /** 'group', 'support' or the id of a private chat (used to load older messages). */
  source: string;
  conversationId: number;
  kind: 'group' | 'direct' | 'support';
  initial: ChatMessage[];
  initialHasMore: boolean;
  writeProblem: string | null;
  emptyText: string;
  placeholder: string;
  /** Unread messages in this chat when it was opened. */
  unreadHere: number;
}

const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));

async function uploadPicture(conversationId: number, picture: Blob): Promise<{ ok: true; imageId: string } | { ok: false; message: string }> {
  const res = await fetch(`/chat/upload?c=${conversationId}`, { method: 'POST', body: picture, headers: { 'content-type': picture.type || 'image/jpeg' } }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { imageId?: string; message?: string } | null;
  if (!res?.ok || !body?.imageId) return { ok: false, message: body?.message ?? 'The picture could not be sent. Please try again.' };
  return { ok: true, imageId: body.imageId };
}

export function ChatRoom({ source, conversationId, kind, initial, initialHasMore, writeProblem, emptyText, placeholder, unreadHere }: Props) {
  const { subscribe, setActive, markSeen, reconnects } = useChat();
  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<Blob | null>(null);
  const [viewing, setViewing] = useState<ChatMessage['image'] | null>(null);
  const [menu, setMenu] = useState<ChatMessage | null>(null);
  const [sending, startSending] = useTransition();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);

  const add = useCallback((m: ChatMessage) => setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m])), []);

  // This chat is on screen: its new messages are read, not counted in the badges.
  useEffect(() => {
    setActive(conversationId);
    return () => setActive(null);
  }, [conversationId, setActive]);

  useEffect(
    () =>
      subscribe((e) => {
        if (e.conversationId !== conversationId) return;
        if (e.type === 'message') add(e.message);
        else {
          // Removed for everyone: the message, and the quote of it in any reply.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === e.messageId
                ? { ...m, removed: true, body: null, image: null, replyTo: null }
                : m.replyTo?.id === e.messageId
                  ? { ...m, replyTo: { ...m.replyTo, text: 'This message was removed', hasImage: false, removed: true } }
                  : m,
            ),
          );
          setReplyingTo((r) => (r?.id === e.messageId ? null : r));
        }
      }),
    [subscribe, conversationId, add],
  );

  // Back online after a dropped connection: fetch what was missed.
  useEffect(() => {
    if (reconnects === 0) return;
    void latestChatAction(source).then((r) => r.ok && r.data.data.forEach(add));
  }, [reconnects, source, add]);

  // Mark read up to the newest message on the server.
  const lastId = messages.at(-1)?.id ?? 0;
  useEffect(() => {
    if (lastId) void markChatReadAction(conversationId, lastId);
  }, [lastId, conversationId]);
  // Lower the badge by what was unread here when the chat opened (live messages aren't counted while it's open).
  useEffect(() => {
    if (unreadHere > 0) markSeen(kind, unreadHere);
  }, [unreadHere, kind, markSeen]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const loadOlder = async () => {
    const first = messages[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    const el = listRef.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    const r = await olderChatAction(source, first.id);
    setLoadingOlder(false);
    if (!r.ok) return setError(r.message);
    stickToBottom.current = false;
    setMessages((prev) => [...r.data.data.filter((m) => !prev.some((p) => p.id === m.id)), ...prev]);
    setHasMore(r.data.hasMore);
    requestAnimationFrame(() => el && (el.scrollTop = el.scrollHeight - before));
  };

  const send = (imageId: string | null = null) => {
    const body = text.trim();
    if (!body && !imageId) return;
    setError(null);
    startSending(async () => {
      const r = await sendChatAction(conversationId, body, imageId, replyingTo?.id ?? null);
      if (!r.ok) return setError(r.message);
      stickToBottom.current = true;
      setText('');
      setReplyingTo(null);
      add(r.data);
    });
  };

  /** Reply to a message: quote it above the text box (like WhatsApp). */
  const startReply = (m: ChatMessage) => {
    if (writeProblem || m.removed) return;
    setReplyingTo(m);
    requestAnimationFrame(() => textRef.current?.focus());
  };

  /** Jump to the quoted message and flash it. */
  const jumpTo = (id: number) => {
    const el = document.getElementById(`chat-msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('chat-flash');
    setTimeout(() => el.classList.remove('chat-flash'), 1200);
  };

  const sendPicture = (picture: Blob) => {
    setError(null);
    startSending(async () => {
      const up = await uploadPicture(conversationId, picture);
      if (!up.ok) {
        setError(up.message);
        return;
      }
      const r = await sendChatAction(conversationId, text.trim(), up.imageId, replyingTo?.id ?? null);
      if (!r.ok) return setError(r.message);
      stickToBottom.current = true;
      setText('');
      setReplyingTo(null);
      setEditing(null);
      add(r.data);
    });
  };

  /** Open a picture from the chat in the editor, to draw on it and send it back. */
  const markUp = async (img: NonNullable<ChatMessage['image']>) => {
    setViewing(null);
    const res = await fetch(`/chat/image/${img.id}`).catch(() => null);
    if (res?.ok) setEditing(await res.blob());
  };

  return (
    <div className="flex h-[calc(100dvh-15.5rem)] min-h-80 flex-col overflow-hidden rounded-2xl bg-white ring-1 ring-line lg:h-[calc(100vh-11rem)]">
      <div ref={listRef} onScroll={onScroll} className="flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-3" aria-live="polite" aria-label="Messages" role="log">
        {hasMore && (
          <div className="pb-2 text-center">
            <button onClick={() => void loadOlder()} disabled={loadingOlder} className="rounded-full bg-surface px-3 py-1 text-xs font-semibold text-muted">
              {loadingOlder ? 'Loading…' : 'Show earlier messages'}
            </button>
          </div>
        )}
        {messages.length === 0 && <p className="py-10 text-center text-sm text-muted">{emptyText}</p>}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || day(prev.createdAt) !== day(m.createdAt);
          const sameSender = prev && !newDay && prev.sender.userId === m.sender.userId && prev.sender.kind === m.sender.kind;
          const staff = m.sender.kind === 'staff';
          return (
            <div key={m.id} id={`chat-msg-${m.id}`} className="rounded-xl transition-colors">
              {newDay && <p className="py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">{day(m.createdAt)}</p>}
              <SwipeToReply enabled={!writeProblem && !m.removed} onReply={() => startReply(m)} label={`Reply to ${m.mine ? 'your message' : `${m.sender.displayName}'s message`}`}>
              <div className={`group flex items-end gap-1 ${m.mine ? 'justify-end' : 'justify-start'} ${sameSender ? '' : 'pt-1.5'}`}>
                {!writeProblem && !m.removed && (
                  <button
                    onClick={() => startReply(m)}
                    aria-label={`Reply to ${m.mine ? 'your message' : `${m.sender.displayName}'s message`}`}
                    className={`${m.mine ? 'order-first' : 'order-3'} hidden size-7 place-items-center rounded-full text-muted opacity-0 hover:bg-surface group-hover:opacity-100 focus:opacity-100 sm:grid`}
                  >
                    <Reply className="size-4" />
                  </button>
                )}
                {!m.mine && !m.removed && kind === 'group' && !staff && (
                  <button onClick={() => setMenu(m)} aria-label={`Options for ${m.sender.displayName}'s message`} className="order-2 grid size-7 place-items-center rounded-full text-muted opacity-60 hover:bg-surface hover:opacity-100">
                    <MoreVertical className="size-4" />
                  </button>
                )}
                {!m.mine && !m.removed && kind === 'direct' && (
                  <button onClick={() => setMenu(m)} aria-label="Message options" className="order-2 grid size-7 place-items-center rounded-full text-muted opacity-60 hover:bg-surface hover:opacity-100">
                    <MoreVertical className="size-4" />
                  </button>
                )}
                <div className={`max-w-[82%] rounded-2xl px-3 py-2 ${m.mine ? 'rounded-br-md bg-brand-600 text-white' : staff ? 'rounded-bl-md bg-green-50 ring-1 ring-green-200' : 'rounded-bl-md bg-surface'}`}>
                  {!m.mine && !sameSender && (kind === 'group' || staff) && (
                    <p className={`mb-0.5 flex items-center gap-1 text-xs font-bold ${staff ? 'text-green-800' : 'text-brand-700'}`}>
                      {m.sender.displayName}
                      {staff && <BadgeCheck className="size-3.5" aria-label="Official" />}
                    </p>
                  )}
                  {m.removed ? (
                    <p className="text-sm italic opacity-70">Message removed by BetProStar</p>
                  ) : (
                    <>
                      {m.replyTo && (
                        <button
                          type="button"
                          onClick={() => jumpTo(m.replyTo!.id)}
                          data-testid="chat-quote"
                          className={`mb-1 block w-full rounded-lg border-l-4 px-2 py-1 text-left text-xs ${m.mine ? 'border-white/70 bg-white/15 text-white' : 'border-brand-600 bg-black/5 text-ink'}`}
                        >
                          {m.replyTo.senderName && <span className={`block font-bold ${m.mine ? 'text-white' : 'text-brand-700'}`}>{m.replyTo.senderName}</span>}
                          <span className={`line-clamp-2 ${m.replyTo.removed ? 'italic opacity-70' : ''}`}>{m.replyTo.text}</span>
                        </button>
                      )}
                      {m.image && (
                        <button onClick={() => setViewing(m.image)} className="mb-1 block overflow-hidden rounded-lg" aria-label="Open picture">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/chat/image/${m.image.id}`} alt="Picture" width={m.image.width} height={m.image.height} loading="lazy" className="max-h-64 w-auto max-w-full object-contain" />
                        </button>
                      )}
                      {m.body && <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>}
                    </>
                  )}
                  <p className={`mt-0.5 text-right text-[10px] ${m.mine ? 'text-white/70' : 'text-muted'}`}>{time(m.createdAt)}</p>
                </div>
              </div>
              </SwipeToReply>
            </div>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="flex items-center justify-between gap-2 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
          <button onClick={() => setError(null)} aria-label="Dismiss"><X className="size-4" /></button>
        </p>
      )}

      {notice && (
        <p role="status" className="flex items-center justify-between gap-2 bg-green-50 px-3 py-2 text-sm text-green-800">
          {notice}
          <button onClick={() => setNotice(null)} aria-label="Dismiss"><X className="size-4" /></button>
        </p>
      )}

      {replyingTo && !writeProblem && (
        <div className="flex items-center gap-2 border-t border-line bg-surface px-3 py-2" role="status" aria-label="Replying to">
          <Reply className="size-4 shrink-0 text-brand-600" aria-hidden />
          <div className="min-w-0 flex-1 border-l-4 border-brand-600 pl-2 text-xs">
            <p className="font-bold text-brand-700">Replying to {replyingTo.mine ? 'yourself' : replyingTo.sender.displayName}</p>
            <p className="truncate text-muted">{replyingTo.body ?? (replyingTo.image ? '📷 Picture' : '')}</p>
          </div>
          <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply" className="grid size-7 place-items-center rounded-full hover:bg-white">
            <X className="size-4" />
          </button>
        </div>
      )}

      {writeProblem ? (
        <p className="border-t border-line bg-surface px-4 py-3 text-sm text-muted">{writeProblem}</p>
      ) : (
        <form
          className="flex items-end gap-2 border-t border-line p-2"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            aria-label="Choose a picture"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) setEditing(f);
            }}
          />
          <button type="button" onClick={() => fileRef.current?.click()} className="grid size-10 shrink-0 place-items-center rounded-xl text-brand-600 hover:bg-surface" aria-label="Add a picture">
            <ImagePlus className="size-5" />
          </button>
          <textarea
            ref={textRef}
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, CHAT_MAX_LENGTH))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            placeholder={placeholder}
            aria-label="Message"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
          />
          <button disabled={sending || !text.trim()} className="grid size-10 shrink-0 place-items-center rounded-xl bg-go-600 text-white disabled:opacity-50" aria-label="Send">
            <SendHorizontal className="size-5" />
          </button>
        </form>
      )}

      {editing && <ImageAnnotator file={editing} busy={sending} onCancel={() => setEditing(null)} onDone={sendPicture} sendLabel={text.trim() ? 'Send with message' : 'Send'} />}

      {viewing && (
        <div role="dialog" aria-modal="true" aria-label="Picture" className="fixed inset-0 z-[65] flex flex-col bg-black/95">
          <div className="flex items-center justify-between p-2 text-white">
            <button onClick={() => setViewing(null)} className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-white/10">Close</button>
            {!writeProblem && (
              <button onClick={() => void markUp(viewing)} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20">
                <PenLine className="size-4" aria-hidden /> Draw on it and send back
              </button>
            )}
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-3" onClick={() => setViewing(null)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/chat/image/${viewing.id}`} alt="Picture" className="max-h-full max-w-full object-contain" />
          </div>
        </div>
      )}

      {menu && <MessageMenu message={menu} kind={kind} onClose={() => setMenu(null)} onDone={(note, ok) => { setMenu(null); if (ok) setNotice(note); else setError(note); }} />}
    </div>
  );
}

function MessageMenu({ message, kind, onClose, onDone }: { message: ChatMessage; kind: Props['kind']; onClose: () => void; onDone: (note: string, ok: boolean) => void }) {
  const [pending, start] = useTransition();
  const userId = message.sender.userId!;
  const item = 'block w-full rounded-xl px-4 py-3 text-left text-sm font-semibold hover:bg-surface disabled:opacity-50';
  return (
    <div role="dialog" aria-modal="true" aria-label={`Options for ${message.sender.displayName}`} className="fixed inset-0 z-[65] flex items-end justify-center bg-navy-900/50 p-3 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-2 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <p className="px-4 pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-muted">{message.sender.displayName}</p>
        {kind === 'group' && (
          <button className={item} disabled={pending} onClick={() => start(async () => { const r = await openDirectChatAction(userId); if (r && !r.ok) onDone(r.message, false); })}>
            Message privately
          </button>
        )}
        <button
          className={item}
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await reportMessageAction(message.id, '');
              onDone(r.ok ? 'Thanks. Our team will look at this message.' : r.message, r.ok);
            })
          }
        >
          Report this message
        </button>
        <button
          className={`${item} text-red-600`}
          disabled={pending}
          onClick={() => {
            if (!window.confirm(`Block ${message.sender.displayName}? You won't see their group messages and they can't message you privately.`)) return;
            start(async () => {
              const r = await blockPlayerAction(userId);
              if (r.ok) window.location.reload();
              else onDone(r.message, false);
            });
          }}
        >
          Block {message.sender.displayName}
        </button>
        <button className={`${item} text-muted`} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * Swipe a message to the right to reply (phones), like WhatsApp: the message slides with the finger
 * and a reply arrow appears; letting go past the line starts a reply. Vertical scrolling is untouched.
 */
function SwipeToReply({ enabled, onReply, label, children }: { enabled: boolean; onReply: () => void; label: string; children: React.ReactNode }) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; horizontal: boolean | null } | null>(null);
  const LIMIT = 80;
  const TRIGGER = 56;
  if (!enabled) return <>{children}</>;
  return (
    <div
      className="relative touch-pan-y"
      onTouchStart={(e) => {
        const t = e.touches[0]!;
        start.current = { x: t.clientX, y: t.clientY, horizontal: null };
      }}
      onTouchMove={(e) => {
        const s = start.current;
        if (!s) return;
        const t = e.touches[0]!;
        const mx = t.clientX - s.x;
        const my = t.clientY - s.y;
        if (s.horizontal === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) s.horizontal = Math.abs(mx) > Math.abs(my);
        if (s.horizontal) setDx(Math.max(0, Math.min(LIMIT, mx)));
      }}
      onTouchEnd={() => {
        if (dx >= TRIGGER) {
          if ('vibrate' in navigator) navigator.vibrate?.(15);
          onReply();
        }
        start.current = null;
        setDx(0);
      }}
      onTouchCancel={() => {
        start.current = null;
        setDx(0);
      }}
      data-swipe-label={label}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute left-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-surface text-brand-600"
        style={{ opacity: Math.min(1, dx / TRIGGER), transform: `translateY(-50%) scale(${0.6 + Math.min(1, dx / TRIGGER) * 0.4})` }}
      >
        <Reply className="size-4" />
      </span>
      <div style={{ transform: `translateX(${dx}px)`, transition: start.current ? 'none' : 'transform 150ms ease-out' }}>{children}</div>
    </div>
  );
}
