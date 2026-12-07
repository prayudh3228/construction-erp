import {
  INTAKE_ERROR_CODES,
  INTAKE_STATUS_LABELS,
  type IntakeStatus,
  formatDate,
  toIsoDateInIndia,
} from '@erp/shared';
import { type ReactNode } from 'react';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';

const STATUS_TONE: Record<IntakeStatus, BadgeTone> = {
  open: 'info',
  approved: 'success',
  declined: 'neutral',
  converted: 'success',
};

export function IntakeStatusBadge({ status }: { status: IntakeStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{INTAKE_STATUS_LABELS[status]}</Badge>;
}

export const isStaleIntake = (e: unknown): boolean =>
  isApiError(e) && e.code === INTAKE_ERROR_CODES.stale;

/** An ISO instant as DD-MM-YYYY in India. */
export const showInstant = (iso: string): string => formatDate(toIsoDateInIndia(new Date(iso)));

/** Paise string to a rupee amount for an input box: "18500000" gives "185000", "1050" "10.50". */
export function paiseToRupeeText(paise: string | null): string {
  if (!paise) return '';
  const p = BigInt(paise);
  const whole = p / 100n;
  const frac = p % 100n;
  return frac === 0n ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}

export function Item({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? 'space-y-0.5 sm:col-span-2' : 'space-y-0.5'}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children || '—'}</dd>
    </div>
  );
}
