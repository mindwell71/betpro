'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaValue {
  /** Running as an installed app (home screen). */
  standalone: boolean;
  /** iPhone/iPad Safari: installs via Share → Add to Home Screen, no install button. */
  ios: boolean;
  canInstall: boolean;
  install: () => Promise<boolean>;
  registration: ServiceWorkerRegistration | null;
  pushPublicKey: string | null;
}

const PwaContext = createContext<PwaValue | null>(null);

/** Registers the service worker, remembers the browser's install prompt, refreshes badges on push. */
export function PwaProvider({ children, pushPublicKey }: { children: React.ReactNode; pushPublicKey: string | null }) {
  const router = useRouter();
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    setStandalone(window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPromptEvent);
    };
    const onInstalled = () => setPrompt(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    let onMessage: ((e: MessageEvent) => void) | null = null;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((r) => setRegistration(r))
        .catch(() => undefined);
      onMessage = (e: MessageEvent) => {
        if (e.data?.type === 'betpro:push') router.refresh();
      };
      navigator.serviceWorker.addEventListener('message', onMessage);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      if (onMessage) navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [router]);

  const install = useCallback(async () => {
    if (!prompt) return false;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    setPrompt(null);
    return outcome === 'accepted';
  }, [prompt]);

  return <PwaContext.Provider value={{ standalone, ios, canInstall: prompt !== null, install, registration, pushPublicKey }}>{children}</PwaContext.Provider>;
}

export function usePwa(): PwaValue {
  const ctx = useContext(PwaContext);
  if (!ctx) throw new Error('usePwa must be used inside <PwaProvider>');
  return ctx;
}

const urlBase64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export type PushState = 'loading' | 'unsupported' | 'needs-install' | 'off' | 'on' | 'blocked' | 'unavailable';

/** Push notification status for this device, with on/off actions. */
export function usePush(onSubscribe: (sub: PushSubscriptionJSON) => Promise<{ ok: boolean; message?: string }>, onUnsubscribe: (endpoint: string) => Promise<unknown>) {
  const { registration, pushPublicKey, ios, standalone } = usePwa();
  const [state, setState] = useState<PushState>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pushPublicKey) return setState('unavailable');
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      // iPhones only support web push once BetProStar is added to the home screen.
      return setState(ios && !standalone ? 'needs-install' : 'unsupported');
    }
    if (Notification.permission === 'denied') return setState('blocked');
    if (!registration) return;
    registration.pushManager.getSubscription().then((s) => setState(s ? 'on' : 'off'), () => setState('off'));
  }, [registration, pushPublicKey, ios, standalone]);

  const enable = useCallback(async () => {
    setError(null);
    if (!registration || !pushPublicKey) return;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setState(permission === 'denied' ? 'blocked' : 'off');
      const sub = (await registration.pushManager.getSubscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(pushPublicKey) }));
      const r = await onSubscribe(sub.toJSON());
      if (!r.ok) {
        await sub.unsubscribe().catch(() => undefined);
        setError(r.message ?? 'Could not turn on notifications');
        return setState('off');
      }
      setState('on');
    } catch {
      setError('This browser could not turn on notifications.');
      setState('off');
    }
  }, [registration, pushPublicKey, onSubscribe]);

  const disable = useCallback(async () => {
    const sub = await registration?.pushManager.getSubscription();
    if (sub) {
      await onUnsubscribe(sub.endpoint);
      await sub.unsubscribe().catch(() => undefined);
    }
    setState('off');
  }, [registration, onUnsubscribe]);

  return { state, error, enable, disable };
}
