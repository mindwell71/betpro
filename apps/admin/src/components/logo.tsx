export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center">
      <svg viewBox="0 0 24 24" className="mr-1 size-6 shrink-0" aria-hidden>
        <path d="M12 1.6l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.7l-6.4 3.5L7 14.1l-5.3-5 7.2-.9z" fill="#22c55e" stroke="#15803d" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
      <span className={`self-start text-xl font-black leading-none tracking-tight ${light ? 'text-white' : 'text-navy-900'}`}>
        <span className={light ? 'text-blue-400' : 'text-brand-600'}>B</span>et
      </span>
      <span className="ml-0.5 -translate-y-1.5 self-start rounded bg-green-500 px-1 py-0.5 text-[9px] font-black leading-none tracking-wider text-white">PROSTAR</span>
      <span className={`ml-2 self-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${light ? 'bg-white/10 text-white/80' : 'bg-navy-900 text-white'}`}>
        Admin
      </span>
    </span>
  );
}
