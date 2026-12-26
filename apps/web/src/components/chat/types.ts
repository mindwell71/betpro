export interface ChatMessage {
  id: number;
  conversationId: number;
  sender: { kind: 'player' | 'staff'; userId: number | null; displayName: string };
  body: string | null;
  image: { id: string; width: number; height: number } | null;
  removed: boolean;
  mine: boolean;
  /** The message this one replies to (a short preview). */
  replyTo?: { id: number; senderName: string; text: string; hasImage?: boolean; removed: boolean } | null;
  createdAt: string;
}

export type ChatEvent =
  | { type: 'message'; conversationId: number; kind: 'group' | 'direct' | 'support'; message: ChatMessage }
  | { type: 'deleted'; conversationId: number; messageId: number };

export interface ChatUnread { group: number; direct: number; support: number; total: number }

export interface ChatSummary {
  me: { userId: number; displayName: string; groupPush: boolean; writeProblem: string | null };
  group: { id: number; unread: number };
  support: { id: number | null; unread: number };
  direct: { id: number; other: { userId: number; displayName: string }; lastMessageAt: string | null; preview: string; lastMine: boolean; unread: number }[];
  unread: ChatUnread;
}
