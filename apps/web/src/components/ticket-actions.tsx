'use client';

import { useState, useTransition } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import { deleteTicketAction } from '@/app/my-bets/actions';

/** A small copy button next to the team names ("Arsenal vs Chelsea"). */
export function CopyTeams({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
      aria-label={copied ? 'Copied' : `Copy ${text}`}
      title={copied ? 'Copied' : 'Copy team names'}
      className="ml-1.5 inline-grid size-6 shrink-0 place-items-center rounded-md align-middle text-muted hover:bg-white hover:text-ink"
    >
      {copied ? <Check className="size-4 text-green-700" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
}

/** Removes a settled ticket from My bets, after a confirmation. */
export function DeleteTicketButton({ ticketId }: { ticketId: number }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`Delete ticket #${ticketId} from My bets? It can't be shown again.`)) return;
          start(async () => {
            const r = await deleteTicketAction(ticketId);
            if (r.error) setError(r.error);
          });
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
      >
        <Trash2 className="size-4" aria-hidden /> {pending ? 'Deleting…' : 'Delete'}
      </button>
    </div>
  );
}
