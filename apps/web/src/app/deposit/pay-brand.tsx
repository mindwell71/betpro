import type { PaymentMethod } from '@betpro/shared';

/** Every way to pay we show. "soon" ones are listed but can't be chosen yet. */
export type PayBrandId = PaymentMethod | 'omari' | 'usdt';

/** Card look per payment method: a deep brand gradient with a soft glow. */
export const BRAND: Record<PayBrandId, { bg: string; glow: string; ring: string }> = {
  ecocash: { bg: 'from-[#ff3b3b] via-[#d9121f] to-[#7a0710]', glow: 'bg-[#ff8a8a]', ring: 'ring-[#ff4d4d]' },
  onemoney: { bg: 'from-[#2fd36b] via-[#109a45] to-[#064d22]', glow: 'bg-[#8cf0b0]', ring: 'ring-[#2fd36b]' },
  innbucks: { bg: 'from-[#a35cff] via-[#6d28d9] to-[#2e0f63]', glow: 'bg-[#d3b2ff]', ring: 'ring-[#a35cff]' },
  card: { bg: 'from-[#2b3a8f] via-[#141f5c] to-[#070b24]', glow: 'bg-[#6f86ff]', ring: 'ring-[#6f86ff]' },
  omari: { bg: 'from-[#ff9a3c] via-[#f05a28] to-[#7c2410]', glow: 'bg-[#ffc48a]', ring: 'ring-[#ff9a3c]' },
  usdt: { bg: 'from-[#3fd8b0] via-[#16a085] to-[#0a4d40]', glow: 'bg-[#9ff3dc]', ring: 'ring-[#3fd8b0]' },
};

/** A text wordmark for each method (no third-party logo files). */
export function BrandMark({ id, size = 'md' }: { id: PayBrandId; size?: 'sm' | 'md' }) {
  const big = size === 'md';
  switch (id) {
    case 'ecocash':
      return <span className={`font-black italic tracking-tight text-white ${big ? 'text-[22px]' : 'text-sm'}`}>Eco<span className="text-white/80">Cash</span></span>;
    case 'onemoney':
      return <span className={`font-black tracking-tight text-white ${big ? 'text-[20px]' : 'text-sm'}`}>one<span className="rounded bg-white px-1 text-[#109a45]">money</span></span>;
    case 'innbucks':
      return <span className={`font-black tracking-tight text-white ${big ? 'text-[21px]' : 'text-sm'}`}>Inn<span className="text-[#ffd34d]">Bucks</span></span>;
    case 'card':
      return (
        <span className="flex items-center gap-2">
          <span className={`font-black italic tracking-tighter text-white ${big ? 'text-[24px]' : 'text-sm'}`}>VISA</span>
          <span className="relative flex" aria-hidden>
            <span className={`rounded-full bg-[#eb001b] ${big ? 'size-6' : 'size-3.5'}`} />
            <span className={`-ml-2.5 rounded-full bg-[#f79e1b]/90 ${big ? 'size-6' : 'size-3.5'}`} />
          </span>
        </span>
      );
    case 'omari':
      return <span className={`font-black tracking-tight text-white ${big ? 'text-[22px]' : 'text-sm'}`}>O<span className="text-[#ffe0b8]">&apos;</span>mari</span>;
    case 'usdt':
      return (
        <span className="flex items-center gap-1.5">
          <span className={`grid place-items-center rounded-full bg-white font-black text-[#16a085] ${big ? 'size-7 text-base' : 'size-4 text-[10px]'}`} aria-hidden>₮</span>
          <span className={`font-black tracking-tight text-white ${big ? 'text-[21px]' : 'text-sm'}`}>USDT</span>
        </span>
      );
  }
}

/** The small square badge used in the review step. */
export function BrandBadge({ id }: { id: PayBrandId }) {
  return (
    <span className={`relative grid h-14 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br shadow-lg ${BRAND[id].bg}`}>
      <span className={`absolute -right-4 -top-4 size-12 rounded-full opacity-40 blur-xl ${BRAND[id].glow}`} aria-hidden />
      <span className="relative"><BrandMark id={id} size="sm" /></span>
    </span>
  );
}
