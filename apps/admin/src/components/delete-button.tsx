'use client';

import { ActionButton } from './action-button';

/** Red "Delete" button that asks "Are you sure?" before running the server action. */
export function DeleteButton({ action, confirm, label = 'Delete', disabled, title }: { action: () => Promise<void>; confirm: string; label?: string; disabled?: boolean; title?: string }) {
  return (
    <form
      action={action}
      className="inline"
      onSubmit={(e) => {
        if (!window.confirm(confirm)) e.preventDefault();
      }}
    >
      <ActionButton variant="danger" disabled={disabled} title={title}>
        {label}
      </ActionButton>
    </form>
  );
}
