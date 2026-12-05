import { apiRequest, type IntegrationsResponse, type Me } from '@/lib/api';
import { PageHeader } from '@/components/ui';
import { IntegrationsForm } from './integrations-form';

export const metadata = { title: 'Keys & integrations' };

export default async function IntegrationsPage() {
  const [me, data] = await Promise.all([apiRequest<Me>('/me'), apiRequest<IntegrationsResponse>('/integrations')]);
  const owner = me.role === 'owner';
  return (
    <>
      <PageHeader title="Keys & integrations" subtitle="Keys for sports data, payments and push notifications. They are stored encrypted and are never shown again after saving. Changes apply within 15 seconds, no restart needed." />
      {!owner && <p className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">Only the owner can change keys. You can see what is set up and run the tests.</p>}
      <IntegrationsForm initial={data} owner={owner} />
    </>
  );
}
