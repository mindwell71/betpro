'use client';

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { ImagePlus, PenLine, SendHorizontal } from 'lucide-react';
import { ImageAnnotator } from '@betpro/annotate';
import type { StaffChatMessage } from '@/lib/api';
import { replySupportAction } from '../../actions';
import { BASE_PATH } from '@/lib/base-path';

async function upload(conversationId: number, picture: Blob) {
  const res = await fetch(`${BASE_PATH}/chat/upload?c=${conversationId}`, { method: 'POST', body: picture, headers: { 'content-type': picture.type || 'image/jpeg' } }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { imageId?: string; message?: string } | null;
  return res?.ok && body?.imageId ? { ok: true as const, imageId: body.imageId } : { ok: false as const, message: body?.message ?? 'The picture could not be sent.' };
}

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** Support conversation for staff: read, reply, send pictures, draw on the player's pictures and send them back. */
export function SupportThread({ conversationId, messages, writable }: { conversationId: number; messages: StaffChatMessage[]; writable: boolean }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Blob | null>(null);
  const [pending, start] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastId = messages.at(-1)?.id;

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);
  useEffect(() => setError(null), [lastId]);

  const send = (imageId: string | null = null) =>
    start(async () => {
      const r = await replySupportAction(conversationId, text.trim(), imageId);
      if (r.error) return setError(r.error);
      setText('');
      setEditing(null);
    });

  const sendPicture = (picture: Blob) =>
    start(async () => {
      const up = await upload(conversationId, picture);
      if (!up.ok) {
        setError(up.message);
        return;
      }
      const r = await replySupportAction(conversationId, text.trim(), up.imageId);
      if (r.error) return setError(r.error);
      setText('');
      setEditing(null);
    });

  const markUp = async (imageId: string) => {
    const res = await fetch(`${BASE_PATH}/chat/image/${imageId}`).catch(() => null);
    if (res?.ok) setEditing(await res.blob());
  };

  return (
    <div className="flex h-[calc(100dvh-14rem)] min-h-96 flex-col overflow-hidden rounded-xl border border-line bg-white">
      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto p-4" role="log" aria-label="Conversation">
        {messages.length === 0 && <p className="py-10 text-center text-sm text-muted">No messages yet.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.fromStaff ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[75%] rounded-2xl px-3 py-2 ${m.fromAssistant ? 'rounded-br-md bg-violet-600 text-white' : m.fromStaff ? 'rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md bg-surface'}`}>
              <p className={`mb-0.5 text-xs font-bold ${m.fromStaff ? 'text-white/80' : 'text-brand-700'}`}>{m.fromAssistant ? '🤖 BetProStar Assistant (AI)' : m.fromStaff ? 'BetProStar Support' : (m.player?.fullName ?? m.player?.displayName)}</p>
              {m.removed ? (
                <p className="text-sm italic opacity-70">Removed</p>
              ) : (
                <>
                  {m.image && (
                    <div className="mb-1">
                      <a href={`${BASE_PATH}/chat/image/${m.image.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`${BASE_PATH}/chat/image/${m.image.id}`} alt="Picture" width={m.image.width} height={m.image.height} className="max-h-72 w-auto max-w-full object-contain" />
                      </a>
                      {writable && !m.fromStaff && (
                        <button onClick={() => void markUp(m.image!.id)} className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
                          <PenLine className="size-3.5" aria-hidden /> Draw on it and send back
                        </button>
                      )}
                    </div>
                  )}
                  {m.body && <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>}
                </>
              )}
              <p className={`mt-0.5 text-right text-[10px] ${m.fromStaff ? 'text-white/70' : 'text-muted'}`}>{when(m.createdAt)}</p>
            </div>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}
      {writable ? (
        <form
          className="flex items-end gap-2 border-t border-line p-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send();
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
          <button type="button" onClick={() => fileRef.current?.click()} aria-label="Add a picture" className="grid size-10 place-items-center rounded-lg text-brand-600 hover:bg-surface">
            <ImagePlus className="size-5" />
          </button>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 1000))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (text.trim()) send();
              }
            }}
            rows={2}
            placeholder="Reply as BetProStar Support"
            aria-label="Reply"
            className="flex-1 resize-none rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-brand-500"
          />
          <button disabled={pending || !text.trim()} className="flex h-10 items-center gap-1.5 rounded-lg bg-brand-600 px-4 text-sm font-bold text-white disabled:opacity-50">
            <SendHorizontal className="size-4" aria-hidden /> Send
          </button>
        </form>
      ) : (
        <p className="border-t border-line bg-surface px-4 py-3 text-sm text-muted">Viewers can read but not reply.</p>
      )}
      {editing && <ImageAnnotator file={editing} busy={pending} onCancel={() => setEditing(null)} onDone={sendPicture} sendLabel={text.trim() ? 'Send with reply' : 'Send'} />}
    </div>
  );
}
