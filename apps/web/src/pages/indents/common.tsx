import {
  INDENT_ERROR_CODES,
  INDENT_PRIORITY_LABELS,
  INDENT_STATUS_LABELS,
  type IndentPriority,
  type IndentStatus,
  type Paise,
  fromPaiseString,
} from '@erp/shared';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';

const STATUS_TONE: Record<IndentStatus, BadgeTone> = {
  draft: 'warning',
  submitted: 'info',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
};

export function IndentStatusBadge({ status }: { status: IndentStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{INDENT_STATUS_LABELS[status]}</Badge>;
}

/** Urgent stands out; Normal stays quiet. */
export function IndentPriorityBadge({ priority }: { priority: IndentPriority }) {
  return (
    <Badge tone={priority === 'urgent' ? 'danger' : 'neutral'}>
      {INDENT_PRIORITY_LABELS[priority]}
    </Badge>
  );
}

export const isIndentStale = (e: unknown): boolean =>
  isApiError(e) && e.code === INDENT_ERROR_CODES.stale;

export const paiseOf = (text: string): Paise => fromPaiseString(text);

/** Bigint comparison for sorting money. */
export const compareBig = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
