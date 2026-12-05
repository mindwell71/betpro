'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useNavTarget } from '@/lib/nav-target';
import { PageSkeleton } from './page-skeleton';

/**
 * Tapping a link to another page switches to it at once: the old page is hidden and grey
 * placeholders show until the new page arrives. (Changing a filter on the same page keeps the
 * page as it is; only the tapped button and the loading bar change.)
 */
export function NavSkeleton() {
  const target = useNavTarget();
  const pathname = usePathname();
  const opening = Boolean(target && target.pathname !== pathname);
  useEffect(() => {
    if (opening) window.scrollTo({ top: 0 });
  }, [opening]);
  if (!opening) return null;
  return (
    <div data-nav-skeleton>
      <PageSkeleton />
    </div>
  );
}
