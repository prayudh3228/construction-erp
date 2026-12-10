import {
  PO_DELIVERY_STATE_LABELS,
  OVER_BUDGET_RULE_HELP,
  type OverBudgetRule,
  PO_ERROR_CODES,
  PO_STATUS_LABELS,
  type PoDeliveryState,
  type PoStatus,
  partyUsable,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { partiesClient, partyKeys } from '@/data/parties';

export { compareBig, paiseOf } from '../indents/common';

const STATUS_TONE: Record<PoStatus, BadgeTone> = {
  draft: 'warning',
  submitted: 'info',
  approved: 'success',
  issued: 'brand',
  closed: 'neutral',
  rejected: 'danger',
  cancelled: 'neutral',
};

export function PoStatusBadge({ status }: { status: PoStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{PO_STATUS_LABELS[status]}</Badge>;
}

const DELIVERY_TONE: Partial<Record<PoDeliveryState, BadgeTone>> = {
  overdue: 'danger',
  due_soon: 'warning',
};

/** Overdue is red and Due soon amber; orders on time or not tracked show nothing. */
export function DeliveryBadge({ state }: { state: PoDeliveryState }) {
  const tone = DELIVERY_TONE[state];
  if (tone === undefined) return null;
  return <Badge tone={tone}>{PO_DELIVERY_STATE_LABELS[state]}</Badge>;
}

export const isPoStale = (e: unknown): boolean => isApiError(e) && e.code === PO_ERROR_CODES.stale;

/** Active creditors, for the vendor picker (the party master's list, narrowed). */
export function useVendors() {
  const parties = useQuery({ queryKey: partyKeys.list, queryFn: () => partiesClient().list() });
  const vendors = (parties.data ?? [])
    .filter((p) => p.isCreditor && partyUsable(p))
    .sort((a, b) => a.tallyName.localeCompare(b.tallyName));
  return { vendors, query: parties };
}

const PERCENT_FORMAT = /^\d{1,3}(\.\d{1,2})?$/;

/** "2.5" -> 250 basis points; null when the text is not a percentage of at most two decimals. */
export function percentToBp(text: string): number | null {
  const t = text.trim();
  if (t === '') return 0;
  if (!PERCENT_FORMAT.test(t)) return null;
  const [whole = '0', frac = ''] = t.split('.');
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return bp > 10_000 ? null : bp;
}

/** 250 -> "2.5" (no percent sign), for typing into a percent field. */
export function bpToPercent(bp: number): string {
  const frac = (bp % 100).toString().padStart(2, '0').replace(/0+$/, '');
  return `${Math.trunc(bp / 100)}${frac ? `.${frac}` : ''}`;
}

/** The over-budget rule's help text, worded for purchase orders (the shared text says indents). */
export const poRuleHelp = (rule: OverBudgetRule): string =>
  OVER_BUDGET_RULE_HELP[rule].replace('An indent', 'A purchase order').replace('indent', 'order');
