import type { MetadataRoute } from 'next';

/** Lets players install BetProStar on their home screen as an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'BetProStar',
    short_name: 'BetProStar',
    description: 'Sports betting, live odds, group chat and support.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    categories: ['sports', 'entertainment'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Live betting', url: '/live', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'My bets', url: '/my-bets', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Notifications', url: '/notifications', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  };
}
