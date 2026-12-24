export interface StaffRow {
  id: number;
  email: string;
  fullName: string | null;
  role: 'owner' | 'admin' | 'viewer' | 'staff';
  permissions: Record<string, 'view' | 'manage'> | null;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  applicationId: number | null;
}
