/** The public address of the website (canonical links, sitemap, sharing). Set by PUBLIC_SITE_URL on the server. */
export const SITE_URL = (process.env.PUBLIC_SITE_URL || 'https://betprostar.com').replace(/\/$/, '');
export const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME ?? 'BetProStar';
export const SITE_TAGLINE = 'Online Sports Betting & Live Odds';
export const SITE_DESCRIPTION =
  'Bet on football, basketball, tennis and more at BetProStar: live betting, the best odds, COMBINED bets, cash out, bonuses and fast EcoCash, OneMoney and InnBucks deposits.';

/** Pages that belong to a signed-in player: never shown in search results. */
export const PRIVATE_PAGE = { index: false, follow: false } as const;

/** JSON-LD for the whole site (search engines read it to show the brand and a search box). */
export function siteJsonLd() {
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/icons/icon-512.png`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: 'en',
    },
  ];
}

/** Escapes JSON for a <script type="application/ld+json"> tag. */
export const jsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');
