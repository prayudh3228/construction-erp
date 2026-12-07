import {
  ESTIMATE_ERROR_CODES,
  ESTIMATE_STATUS_LABELS,
  type EstimateStatus,
  type Paise,
  fromPaiseString,
} from '@erp/shared';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';

const STATUS_TONE: Record<EstimateStatus, BadgeTone> = {
  draft: 'warning',
  submitted: 'info',
  approved: 'success',
  superseded: 'neutral',
};

export function EstimateStatusBadge({ status }: { status: EstimateStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{ESTIMATE_STATUS_LABELS[status]}</Badge>;
}

export const isEstimateStale = (e: unknown): boolean =>
  isApiError(e) && e.code === ESTIMATE_ERROR_CODES.stale;

export const paiseOf = (text: string): Paise => fromPaiseString(text);

/** Bigint comparison for sorting money. */
export const compareBig = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
