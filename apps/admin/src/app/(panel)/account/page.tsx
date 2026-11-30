import { apiRequest, type Me } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui';
import { PasswordForm } from './password-form';

export const metadata = { title: 'My account' };

export default async function AccountPage() {
  const me = await apiRequest<Me>('/me');
  return (
    <>
      <PageHeader title="My account" />
      <Card className="mb-4 p-4 text-sm">
        <p><span className="text-muted">Email:</span> <span className="font-semibold">{me.email}</span></p>
        <p className="mt-1"><span className="text-muted">Role:</span> <span className="font-semibold capitalize">{me.role}</span></p>
      </Card>
      <Card className="p-4">
        <h2 className="mb-3 font-bold">Change password</h2>
        <PasswordForm />
      </Card>
    </>
  );
}
