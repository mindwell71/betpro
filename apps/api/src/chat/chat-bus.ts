import { Injectable } from '@nestjs/common';

export type ChatEvent =
  | { type: 'message'; conversationId: number; kind: 'group' | 'direct' | 'support'; message: unknown }
  | { type: 'deleted'; conversationId: number; messageId: number }
  | { type: 'ping' };

type Listener = (e: ChatEvent) => void;

/**
 * Delivers chat events to players who have the site open (one live connection per tab).
 * In-process: the API runs as a single container. To run several API containers, back this
 * with PostgreSQL LISTEN/NOTIFY.
 */
@Injectable()
export class ChatBus {
  private readonly listeners = new Map<number, Set<Listener>>();

  subscribe(userId: number, fn: Listener): () => void {
    let set = this.listeners.get(userId);
    if (!set) this.listeners.set(userId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.listeners.delete(userId);
    };
  }

  isOnline(userId: number): boolean {
    return this.listeners.has(userId);
  }

  onlineUserIds(): number[] {
    return [...this.listeners.keys()];
  }

  /** Sends an event, built per recipient (so "mine" and blocks can differ per person). */
  emit(userIds: Iterable<number>, build: (userId: number) => ChatEvent | null) {
    for (const id of userIds) {
      const set = this.listeners.get(id);
      if (!set) continue;
      const e = build(id);
      if (!e) continue;
      for (const fn of set) fn(e);
    }
  }
}
