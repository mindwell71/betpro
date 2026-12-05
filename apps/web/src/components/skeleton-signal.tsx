'use client';

import { useEffect } from 'react';
import { skeletonShown } from '@/lib/nav-target';

/** Tells the loading bar that placeholders are on screen. */
export function SkeletonSignal() {
  useEffect(() => {
    skeletonShown(true);
    return () => skeletonShown(false);
  }, []);
  return null;
}
