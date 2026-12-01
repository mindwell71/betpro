'use client';

import { useEffect } from 'react';
import { markNotificationsReadAction } from '@/app/push/actions';

/** Marks notifications read once the page has been shown (clears the envelope badge). */
export function MarkRead({ when }: { when: boolean }) {
  useEffect(() => {
    if (when) void markNotificationsReadAction();
  }, [when]);
  return null;
}
