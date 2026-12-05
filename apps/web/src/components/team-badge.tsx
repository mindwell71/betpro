import { teamHue, teamInitials } from '@/lib/sports';

export function TeamBadge({ name, logoUrl, size = 56 }: { name: string; logoUrl: string | null; size?: number }) {
  if (logoUrl) {
    // Provider logos are external URLs; a plain img avoids configuring image domains per provider.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logoUrl} alt="" width={size} height={size} className="object-contain" style={{ width: size, height: size }} loading="lazy" decoding="async" />;
  }
  const hue = teamHue(name);
  return (
    <span
      aria-hidden
      className="grid place-items-center rounded-full font-black text-white shadow-inner"
      style={{ width: size, height: size, fontSize: size * 0.34, background: `linear-gradient(135deg, hsl(${hue} 70% 45%), hsl(${(hue + 40) % 360} 70% 30%))` }}
    >
      {teamInitials(name)}
    </span>
  );
}
