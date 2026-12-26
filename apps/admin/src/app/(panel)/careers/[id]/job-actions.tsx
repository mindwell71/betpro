'use client';

import { useActionState } from 'react';
import { Card } from '@/components/ui';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';
import { PermissionsPicker } from '@/components/permissions-picker';
import { approveJobAction, approveWorkerAction, saveJobNoteAction, setJobStatusAction, type JobState } from '../actions';

export function NewLogin({ state }: { state: JobState }) {
  if (!state.password) return null;
  return (
    <div role="status" className="rounded-lg border-2 border-green-600 bg-green-50 p-3 text-sm text-green-900">
      <p className="font-bold">Login for {state.email}</p>
      <p>Password: <code data-testid="temp-password" className="rounded bg-white px-1.5 py-0.5 font-mono text-base">{state.password}</code></p>
      <p className="mt-1 text-xs">Shown only once. Give it to them privately (not by SMS to a shared phone); they sign in at /admin and change it in My account.</p>
    </div>
  );
}

export function JobDecision({ id, status, email, fullName, position }: { id: number; status: string; email: string; fullName: string; position?: string }) {
  const worker = position === 'till' || position === 'marketing';
  const [shortState, shortlist] = useActionState<JobState, FormData>(setJobStatusAction.bind(null, id, 'shortlisted'), {});
  const [newState, reopen] = useActionState<JobState, FormData>(setJobStatusAction.bind(null, id, 'new'), {});
  const [rejState, reject] = useActionState<JobState, FormData>(setJobStatusAction.bind(null, id, 'rejected'), {});
  const [appState, approve] = useActionState<JobState, FormData>(approveJobAction.bind(null, id), {});
  const [workerState, approveWorker] = useActionState<JobState, FormData>(approveWorkerAction.bind(null, id), {});
  if (status === 'approved')
    return (
      <Card className="space-y-2 p-4">
        <h2 className="font-bold">Approved ✓</h2>
        <NewLogin state={appState} />
        <FormMessages state={workerState} />
        <p className="text-sm text-muted">{worker ? 'They are a worker now: see their progress and pay on the Workers page.' : 'Change what this person can use on the Staff & roles page.'}</p>
      </Card>
    );
  return (
    <>
      <Card className="space-y-3 p-4">
        <h2 className="font-bold">Decision</h2>
        {status === 'rejected' ? (
          <form action={reopen} className="space-y-2">
            <p className="text-sm">This application was rejected. Move it back to New to look at it again.</p>
            <ActionButton>Move back to New</ActionButton>
            <FormMessages state={newState} />
          </form>
        ) : (
          <>
            {status === 'new' && (
              <form action={shortlist} className="space-y-2">
                <ActionButton variant="primary">Shortlist</ActionButton>
                <FormMessages state={shortState} />
              </form>
            )}
            <form action={reject} className="space-y-2">
              <label className="block text-sm font-semibold">
                Reason for the applicant
                <input name="reason" required maxLength={500} className={inputCls} placeholder="e.g. We need someone in Bulawayo" />
              </label>
              <ActionButton variant="danger">Reject</ActionButton>
              <FormMessages state={rejState} />
            </form>
          </>
        )}
      </Card>
      {status !== 'rejected' && worker && (
        <Card className="p-4">
          <h2 className="mb-1 font-bold">Approve as {position === 'till' ? 'Till operator' : 'Marketing'} worker</h2>
          <p className="mb-3 text-sm text-muted">Check the CV and ID first. Approving gives them their own link and the monthly targets set on the Workers page. No admin login is created.</p>
          <form action={approveWorker} aria-label="Approve as worker">
            <ActionButton variant="primary">Approve as worker</ActionButton>
            <FormMessages state={workerState} />
          </form>
        </Card>
      )}
      {status !== 'rejected' && !worker && (
        <Card className="p-4">
          <h2 className="mb-1 font-bold">Approve and create staff login</h2>
          <p className="mb-3 text-sm text-muted">Choose exactly what they may see or change. You can change it any time on Staff & roles.</p>
          <form action={approve} className="grid gap-3" aria-label="Approve">
            <label className="text-sm font-semibold">
              Staff login email
              <input name="email" type="email" required defaultValue={email} className={inputCls} />
            </label>
            <label className="text-sm font-semibold">
              Name
              <input name="fullName" required defaultValue={fullName} className={inputCls} />
            </label>
            <label className="text-sm font-semibold">
              Password <span className="font-normal text-muted">(leave empty to make one)</span>
              <input name="password" type="text" minLength={10} autoComplete="new-password" className={inputCls} />
            </label>
            <PermissionsPicker idPrefix={`app-${id}`} />
            <ActionButton variant="primary">Approve and create login</ActionButton>
            <FormMessages state={appState} />
            <NewLogin state={appState} />
          </form>
        </Card>
      )}
    </>
  );
}

export function JobNote({ id, note }: { id: number; note: string }) {
  const [state, save] = useActionState<JobState, FormData>(saveJobNoteAction.bind(null, id), {});
  return (
    <Card className="p-4">
      <form action={save} className="space-y-2">
        <label className="block text-sm font-bold">
          Private notes <span className="font-normal text-muted">(only you see these)</span>
          <textarea name="note" rows={4} maxLength={2000} defaultValue={note} className={inputCls} />
        </label>
        <ActionButton>Save note</ActionButton>
        <FormMessages state={state} />
      </form>
    </Card>
  );
}
