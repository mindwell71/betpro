'use client';

import { useFormStatus } from 'react-dom';

/** Submit button that shows a pending state; used inside server-action forms. */
export function ActionButton({ children, variant = 'default', disabled, title }: { children: React.ReactNode; variant?: 'default' | 'danger' | 'primary'; disabled?: boolean; title?: string }) {
  const { pending } = useFormStatus();
  const styles = {
    default: 'border-line bg-white hover:bg-surface',
    danger: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
    primary: 'border-brand-600 bg-brand-600 text-white hover:bg-brand-700',
  }[variant];
  return (
    <button disabled={disabled || pending} title={title} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 ${styles}`}>
      {pending ? '…' : children}
    </button>
  );
}
