'use server';

import { redirect } from 'next/navigation';
import { apiCall, getToken } from '@/lib/auth';
import type { ChatMessage } from '@/components/chat/types';

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

async function call<T>(path: string, init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {}): Promise<Result<T>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to use chat.' };
  const r = await apiCall<T>(path, { ...init, token });
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message };
}

const convId = (n: number) => (Number.isInteger(n) && n > 0 ? n : 0);

export async function sendChatAction(conversationId: number, body: string, imageId: string | null, replyToId: number | null = null) {
  return call<ChatMessage>(`/chat/conversations/${convId(conversationId)}/messages`, {
    method: 'POST',
    body: {
      body: body.slice(0, 2000) || null,
      imageId: imageId && /^[a-f0-9]{32}$/.test(imageId) ? imageId : null,
      replyToId: replyToId && Number.isInteger(replyToId) && replyToId > 0 ? replyToId : null,
    },
  });
}

export async function olderChatAction(source: string, before: number) {
  const path = source === 'group' ? '/chat/group' : source === 'support' ? '/chat/support' : `/chat/conversations/${convId(Number(source))}`;
  return call<{ data: ChatMessage[]; hasMore: boolean }>(`${path}?before=${Math.max(1, Math.trunc(before))}`);
}

export async function latestChatAction(source: string) {
  const path = source === 'group' ? '/chat/group' : source === 'support' ? '/chat/support' : `/chat/conversations/${convId(Number(source))}`;
  return call<{ data: ChatMessage[]; hasMore: boolean }>(path);
}

export async function markChatReadAction(conversationId: number, messageId: number) {
  await call(`/chat/conversations/${convId(conversationId)}/read`, { method: 'POST', body: { messageId: Math.max(0, Math.trunc(messageId)) } });
}

export async function openDirectChatAction(userId: number) {
  const r = await call<{ conversationId: number }>('/chat/direct', { method: 'POST', body: { userId: Math.trunc(userId) } });
  if (!r.ok) return r;
  redirect(`/chat/messages/${r.data.conversationId}`);
}

export async function blockPlayerAction(userId: number) {
  return call('/chat/blocks', { method: 'POST', body: { userId: Math.trunc(userId) } });
}

export async function unblockPlayerAction(userId: number) {
  return call(`/chat/blocks/${Math.trunc(userId)}`, { method: 'DELETE' });
}

export async function reportMessageAction(messageId: number, reason: string) {
  return call(`/chat/messages/${Math.trunc(messageId)}/report`, { method: 'POST', body: { reason: reason.slice(0, 200) || undefined } });
}

export async function setGroupPushAction(on: boolean) {
  return call('/chat/preferences', { method: 'PATCH', body: { groupPush: Boolean(on) } });
}
