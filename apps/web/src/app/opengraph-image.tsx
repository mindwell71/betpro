import { ImageResponse } from 'next/og';
import { STAR_PATH } from '@/components/star-mark';

export const alt = 'BetProStar — Online Sports Betting & Live Odds';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The picture shown when a BetProStar link is shared (WhatsApp, Facebook, X…). */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 90px', background: 'linear-gradient(135deg, #0b1437 0%, #1d3fb8 100%)', color: 'white' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
          <svg width="150" height="150" viewBox="0 0 24 24">
            <path d={STAR_PATH} fill="#22c55e" stroke="#15803d" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
          <div style={{ display: 'flex', alignItems: 'flex-start' }}>
            <span style={{ fontSize: 150, fontWeight: 900, letterSpacing: -4, lineHeight: 1 }}>Bet</span>
            <span style={{ marginLeft: 12, marginTop: 4, background: '#22c55e', borderRadius: 14, padding: '8px 18px', fontSize: 40, fontWeight: 900, letterSpacing: 3 }}>PROSTAR</span>
          </div>
        </div>
        <div style={{ marginTop: 44, fontSize: 52, fontWeight: 800 }}>Online Sports Betting & Live Odds</div>
        <div style={{ marginTop: 18, fontSize: 32, color: '#c7d2fe' }}>Football · Live betting · Cash out · Bonuses · EcoCash deposits</div>
      </div>
    ),
    size,
  );
}
