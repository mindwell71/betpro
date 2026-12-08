'use client';

import { useSyncExternalStore } from 'react';

/**
 * The page a player just tapped, before it has finished loading. Menus use it to light up the
 * tapped button straight away instead of waiting for the new page.
 */
let target: URL | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setNavTarget(url: URL | null) {
  target = url;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Path and query of the page being opened (or null when nothing is loading). */
export function useNavTarget(): { pathname: string; search: URLSearchParams } | null {
  const t = useSyncExternalStore(subscribe, () => target, () => null);
  return t ? { pathname: t.pathname, search: t.searchParams } : null;
}
