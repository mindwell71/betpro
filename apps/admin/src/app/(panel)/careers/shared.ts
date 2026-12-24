export type Status = 'new' | 'shortlisted' | 'approved' | 'rejected';
export interface JobApp {
  id: number;
  userId: number;
  position: string;
  fullName: string;
  phone: string;
  email: string;
  province: string;
  country: string;
  town: string;
  salaryBand: string;
  experienceLevel: string;
  experience: string;
  knowsUs: string;
  whatsappChannels: number;
  whatsappFollowers: number | null;
  supportPlan: string;
  status: Status;
  decisionReason: string | null;
  staffNote: string | null;
  decidedAt: string | null;
  adminUserId: number | null;
  createdAt: string;
}
export const STATUS_STYLE: Record<Status, string> = {
  new: 'bg-brand-50 text-brand-700',
  shortlisted: 'bg-amber-50 text-amber-800',
  approved: 'bg-green-50 text-green-800',
  rejected: 'bg-red-50 text-red-700',
};
