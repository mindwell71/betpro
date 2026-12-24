'use client';

import { useActionState, useState } from 'react';
import { Card } from '@/components/ui';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';
import { PermissionsPicker } from '@/components/permissions-picker';
import { createStaffAction, resetStaffPasswordAction, setStaffActiveAction, updateStaffAction, type JobState } from '../careers/actions';
import { NewLogin } from '../careers/[id]/job-actions';
import type { StaffRow } from './types';

function RoleSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="text-sm font-semibold">
      Role
      <select name="role" value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="staff">Staff: only the sections below</option>
        <option value="viewer">View everything (no changes)</option>
        <option value="admin">Full admin (everything except owner pages)</option>
      </select>
    </label>
  );
}

export function StaffEditor({ staff }: { staff: StaffRow }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<string>(staff.role);
  const [saved, save] = useActionState<JobState, FormData>(updateStaffAction.bind(null, staff.id), {});
  const [blocked, toggle] = useActionState<JobState, FormData>(setStaffActiveAction.bind(null, staff.id, !staff.active), {});
  const [reset, resetPw] = useActionState<JobState, FormData>(resetStaffPasswordAction.bind(null, staff.id), {});
  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} className="rounded-lg border border-brand-600 px-2.5 py-1 text-xs font-semibold text-brand-700">{open ? 'Close' : 'Change access'}</button>
        <form action={toggle}><ActionButton variant={staff.active ? 'danger' : 'default'}>{staff.active ? 'Block login' : 'Unblock login'}</ActionButton></form>
        <form action={resetPw}><ActionButton>Reset password</ActionButton></form>
      </div>
      <FormMessages state={blocked} />
      <FormMessages state={reset} />
      <NewLogin state={{ ...reset, email: staff.email }} />
      {open && (
        <form action={save} className="grid gap-3 rounded-lg border border-line p-3" aria-label={`Access for ${staff.email}`}>
          <label className="text-sm font-semibold">
            Name
            <input name="fullName" defaultValue={staff.fullName ?? ''} className={inputCls} />
          </label>
          <RoleSelect value={role} onChange={setRole} />
          {role === 'staff' && <PermissionsPicker value={staff.permissions} idPrefix={`staff-${staff.id}`} />}
          <ActionButton variant="primary">Save access</ActionButton>
          <FormMessages state={saved} />
        </form>
      )}
    </div>
  );
}

export function NewStaff() {
  const [role, setRole] = useState('staff');
  const [state, create] = useActionState<JobState, FormData>(createStaffAction, {});
  return (
    <Card className="mt-6 p-4">
      <h2 className="mb-1 font-bold">Add a staff login</h2>
      <p className="mb-3 text-sm text-muted">For someone hired outside the website. People who applied online get their login when you approve their application.</p>
      <form action={create} className="grid gap-3 sm:grid-cols-2" aria-label="Add a staff login">
        <label className="text-sm font-semibold">
          Email
          <input name="email" type="email" required className={inputCls} />
        </label>
        <label className="text-sm font-semibold">
          Name
          <input name="fullName" required minLength={2} className={inputCls} />
        </label>
        <RoleSelect value={role} onChange={setRole} />
        <label className="text-sm font-semibold">
          Password <span className="font-normal text-muted">(leave empty to make one)</span>
          <input name="password" type="text" minLength={10} autoComplete="new-password" className={inputCls} />
        </label>
        {role === 'staff' && <PermissionsPicker idPrefix="new" />}
        <div className="col-span-full"><ActionButton variant="primary">Create login</ActionButton></div>
        <FormMessages state={state} />
        <div className="col-span-full"><NewLogin state={state} /></div>
      </form>
    </Card>
  );
}
