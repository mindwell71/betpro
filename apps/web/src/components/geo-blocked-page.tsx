import { Globe2 } from 'lucide-react';
import { Logo } from './logo';

const countryName = (code: string | null) => {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** What visitors see outside the countries BetProStar works in (admin: Countries). */
export function GeoBlockedPage({ country }: { country: string | null }) {
  const name = countryName(country);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-700 to-brand-900 px-4 py-10 text-center text-white" data-testid="geo-blocked-page">
      <div className="rounded-2xl bg-white px-4 py-2"><Logo /></div>
      <div className="mt-8 flex size-20 items-center justify-center rounded-full bg-white/15">
        <Globe2 className="size-10" aria-hidden />
      </div>
      <h1 className="mt-6 text-3xl font-black">Not available in your country</h1>
      <p className="mt-3 max-w-md text-base text-white/90">
        BetProStar is not available{name ? ` in ${name}` : ' where you are'}. If you think this is a mistake (for example you use a VPN), turn the VPN off and try again.
      </p>
      <a href="/" className="mt-8 rounded-full bg-white px-6 py-2.5 text-sm font-bold text-brand-800">Try again</a>
      <p className="mt-10 text-xs text-white/70">18+ · Bet responsibly.</p>
    </main>
  );
}
