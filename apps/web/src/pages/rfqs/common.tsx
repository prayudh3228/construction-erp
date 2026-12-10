import { RFQ_ERROR_CODES, RFQ_STATUS_LABELS, type RfqStatus } from '@erp/shared';
import { type ReactNode } from 'react';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';

const STATUS_TONE: Record<RfqStatus, BadgeTone> = {
  draft: 'warning',
  sent: 'info',
  awarded: 'success',
  cancelled: 'neutral',
};

export function RfqStatusBadge({ status }: { status: RfqStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{RFQ_STATUS_LABELS[status]}</Badge>;
}

export const isRfqStale = (e: unknown): boolean =>
  isApiError(e) && e.code === RFQ_ERROR_CODES.stale;

/** A checkbox row with a label and a second line of detail (lines and vendor pickers). */
export function CheckRow({
  checked,
  onChange,
  label,
  detail,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  detail?: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-2 text-sm has-[:checked]:border-primary">
      <input
        type="checkbox"
        className="mt-1"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block font-medium">{label}</span>
        {detail && <span className="block text-muted-foreground">{detail}</span>}
      </span>
    </label>
  );
}

export function toggle(list: readonly string[], id: string, on: boolean): string[] {
  return on ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id);
}
