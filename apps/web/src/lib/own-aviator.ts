import { apiCall } from './auth';

/** Our own Aviator's name while it is shown on the website (admin switch ON and set up), else null. */
export async function ownAviatorName(): Promise<string | null> {
  const r = await apiCall<{ enabled: boolean; name: string }>('/aviator');
  return r.ok && r.data.enabled ? r.data.name : null;
}
