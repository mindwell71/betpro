'use client';

import { useState } from 'react';
import { Check, Copy, Share2 } from 'lucide-react';

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the link is still visible to copy by hand */
    }
  };
  // Only the link: no brand name or betting wording in the shared message.
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(url)}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-white/10 px-3 py-2 text-sm">{url}</code>
      <button onClick={copy} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-bold text-navy-900">
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? 'Copied' : 'Copy'}
      </button>
      <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-sm font-bold text-white">
        <Share2 className="size-4" /> WhatsApp
      </a>
    </div>
  );
}
