/**
 * The round green circle drawn around every odds number (a circle for short odds like 1.85,
 * a rounded pill for long ones like 125.00). `on` = inside a selected (filled) button.
 */
export function oddsRing(on = false, size: 'xs' | 'sm' | 'md' | 'lg' = 'md'): string {
  const box =
    size === 'xs' ? 'h-6 min-w-6 px-1 border-[1.5px] sm:h-7 sm:px-1.5 sm:border-2' : size === 'sm' ? 'h-7 min-w-7 px-1.5 border-2' : size === 'lg' ? 'h-10 min-w-10 px-2.5 border-2' : 'h-8 min-w-8 px-2 border-2';
  return `inline-flex shrink-0 items-center justify-center rounded-full font-extrabold tabular-nums leading-none ${box} ${
    on ? 'border-white text-white' : 'border-go-600 bg-white text-go-600'
  }`;
}
