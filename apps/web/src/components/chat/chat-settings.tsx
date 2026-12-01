'use client';

import { useState, useTransition } from 'react';
import { setGroupPushAction, unblockPlayerAction } from '@/app/chat/actions';

export function ChatSettings({ groupPush, blocked }: { groupPush: boolean; blocked: { userId: number; displayName: string }[] }) {
  const [on, setOn] = useState(groupPush);
  const [list, setList] = useState(blocked);
  const [pending, start] = useTransition();
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-line" aria-labelledby="chat-settings">
      <h2 id="chat-settings" className="font-bold">Chat settings</h2>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          <span className="block font-semibold">Group chat notifications</span>
          <span className="block text-xs text-muted">At most one every 10 minutes. Private and support messages always notify you.</span>
        </span>
        <input
          type="checkbox"
          className="size-5 shrink-0"
          checked={on}
          disabled={pending}
          onChange={(e) => {
            const v = e.target.checked;
            setOn(v);
            start(async () => void (await setGroupPushAction(v)));
          }}
        />
      </label>
      <div>
        <p className="text-sm font-semibold">Blocked players</p>
        {list.length === 0 ? (
          <p className="text-xs text-muted">You haven’t blocked anyone. Use ⋮ next to a message to block or report someone.</p>
        ) : (
          <ul className="mt-1 divide-y divide-line">
            {list.map((b) => (
              <li key={b.userId} className="flex items-center justify-between py-2 text-sm">
                {b.displayName}
                <button
                  disabled={pending}
                  onClick={() => start(async () => { await unblockPlayerAction(b.userId); setList((l) => l.filter((x) => x.userId !== b.userId)); })}
                  className="rounded-lg px-2.5 py-1 text-xs font-semibold ring-1 ring-line hover:bg-surface"
                >
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
