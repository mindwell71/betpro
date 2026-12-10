import { formatUsd } from '@/lib/money';
import type { CompetitionMetric } from '@/lib/api';

export const METRIC_LABEL: Record<CompetitionMetric, string> = {
  signups: 'New sign-ups',
  first_deposits: 'First deposits',
  deposit_volume: 'Customer deposits',
  stake_volume: 'Customer stakes',
  depositing_signups: 'Sign-ups who deposited',
};
export const formatProgress = (metric: CompetitionMetric, n: number) => (metric === 'deposit_volume' || metric === 'stake_volume' ? formatUsd(n) : String(n));
