/** The BetProStar star. */
export const STAR_PATH = 'M12 1.6l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.7l-6.4 3.5L7 14.1l-5.3-5 7.2-.9z';

export function StarMark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d={STAR_PATH} fill="#22c55e" stroke="#15803d" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}
