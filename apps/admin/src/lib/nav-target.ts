'use client';

import { useSyncExternalStore } from 'react';

/** The admin panel is served under /admin; menu paths are written without it. */
const BASE = '/admin';

/**
 * The page staff just clicked, before it has finished loading: the menu lights up the clicked
 * item straight away instead of waiting for the new page.
 */
let target: { pathname: string; search: string } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setNavTarget(url: URL | null) {
  if (!url) target = null;
  else {
    const p = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) || '/' : url.pathname;
    target = { pathname: p, search: url.search };
  }
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Path (without /admin) and query of the page being opened, or null when nothing is loading. */
export function useNavTarget() {
  return useSyncExternalStore(subscribe, () => target, () => null);
}
