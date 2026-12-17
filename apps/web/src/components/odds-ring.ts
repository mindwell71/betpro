/**
 * How every odds number looks: bold green figures with no circle or border around them
 * (`on` = inside a selected, filled button, where the figures are white).
 */
export function oddsRing(on = false, size: 'xs' | 'sm' | 'md' | 'lg' = 'md'): string {
  const box = size === 'lg' ? 'min-w-10' : size === 'xs' ? 'min-w-6' : 'min-w-8';
  return `inline-flex shrink-0 items-center justify-center font-extrabold tabular-nums leading-none ${box} ${on ? 'text-white' : 'text-go-600 dark:text-[#4ade80]'}`;
}
