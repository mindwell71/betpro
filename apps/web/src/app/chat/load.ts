import 'server-only';
import { apiCall, getToken } from '@/lib/auth';
import type { ChatMessage, ChatSummary } from '@/components/chat/types';

export interface RoomData { conversationId: number; kind: 'group' | 'direct' | 'support'; data: ChatMessage[]; hasMore: boolean; other?: { userId: number; displayName: string } | null }

export async function loadRoom(path: string) {
  const token = (await getToken())!;
  const [room, summary] = await Promise.all([apiCall<RoomData>(path, { token }), apiCall<ChatSummary>('/chat/summary', { token })]);
  return { room, summary };
}
