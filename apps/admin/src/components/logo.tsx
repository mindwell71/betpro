export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-start">
      <span className={`text-xl font-black leading-none tracking-tight ${light ? 'text-white' : 'text-navy-900'}`}>
        <span className={light ? 'text-blue-400' : 'text-brand-600'}>B</span>et
      </span>
      <span className="ml-0.5 -translate-y-1.5 rounded bg-green-500 px-1 py-0.5 text-[9px] font-black leading-none tracking-wider text-white">PROSTAR</span>
      <span className={`ml-2 self-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${light ? 'bg-white/10 text-white/80' : 'bg-navy-900 text-white'}`}>
        Admin
      </span>
    </span>
  );
}
