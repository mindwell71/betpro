'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { AdminPromotion } from '@/lib/api';
import { PromotionForm } from './promotion-form';

const TITLE = { deposit: 'deposit bonus', cashback: 'cashback', big_friday: 'Big Friday', offer: 'offer' } as const;

/** "Edit" next to a promotion: its form, filled in, in a panel over the page. */
export function EditPromotion({ promotion, disabled }: { promotion: AdminPromotion; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  const what = promotion.code ? 'promo code' : TITLE[promotion.type];
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={disabled} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:bg-surface disabled:opacity-50">
        Edit
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-8" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={`Edit ${what}`} className="w-full max-w-4xl rounded-2xl bg-white text-left shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 border-b border-line p-4">
              <div>
                <h2 className="text-lg font-bold">Edit {what}</h2>
                <p className="text-sm text-muted">{promotion.name}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1 hover:bg-surface">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="p-4">
              <PromotionForm disabled={disabled} initial={promotion} onDone={() => setOpen(false)} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
