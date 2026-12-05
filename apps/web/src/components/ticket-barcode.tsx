'use client';

import { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Barcode, X } from 'lucide-react';
import { formatUsd } from '@betpro/shared/commission';

/** The ticket reference printed in the barcode, e.g. BPS-000123. */
export const ticketRef = (id: number) => `BPS-${String(id).padStart(6, '0')}`;

/** "Ticket & barcode": the ticket number as a scannable Code 128 barcode (e.g. for a shop or agent). */
export function TicketBarcode({ ticketId, placedAt, stakeCents, status }: { ticketId: number; placedAt: string; stakeCents: number; status: string }) {
  const [open, setOpen] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const ref = ticketRef(ticketId);

  useEffect(() => {
    if (open && svg.current) JsBarcode(svg.current, ref, { format: 'CODE128', width: 2, height: 70, displayValue: true, fontSize: 16, margin: 8 });
  }, [open, ref]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1.5 text-sm font-bold text-brand-600 hover:underline">
        <Barcode className="size-5" aria-hidden /> Ticket &amp; barcode
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={`Ticket ${ref}`} className="fixed inset-0 z-[60] flex items-end justify-center bg-navy-900/50 p-3 sm:items-center" onClick={() => setOpen(false)}>
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 text-center shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Ticket</h2>
              <button onClick={() => setOpen(false)} className="grid size-9 place-items-center rounded-lg hover:bg-surface" aria-label="Close">
                <X className="size-5" />
              </button>
            </div>
            <p className="mt-1 text-2xl font-black tracking-wider">{ref}</p>
            <div className="mt-3 overflow-x-auto rounded-xl bg-[#fff] ring-1 ring-line">
              <svg ref={svg} role="img" aria-label={`Barcode ${ref}`} className="mx-auto max-w-full" />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
              <div><dt className="text-xs text-muted">Placed</dt><dd className="font-semibold">{new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(placedAt))}</dd></div>
              <div><dt className="text-xs text-muted">Stake</dt><dd className="font-semibold">{formatUsd(stakeCents)}</dd></div>
              <div><dt className="text-xs text-muted">Status</dt><dd className="font-semibold capitalize">{status.replace('_', ' ')}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-muted">Show this barcode if BetProStar staff or your agent ask for your ticket.</p>
          </div>
        </div>
      )}
    </>
  );
}
