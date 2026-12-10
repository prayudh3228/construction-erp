import { BASIS_POINTS } from './rfqs.js';
import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';
import { quantityText, quantityUnits } from '../documents/boq.js';
import { multiply, type Paise, sum, ZERO } from '../money/money.js';
import {
  INDENT_AMOUNT_MAX_PAISE,
  INDENT_DESCRIPTION_MAX,
  INDENT_REASON_MAX,
  INDENT_REMARKS_MAX,
  INDENT_UNIT_MAX,
  overBudgetRuleSchema,
  PO_TERMS_MAX,
} from './indents.js';

/**
 * Purchase orders (Phase 12): an order to ONE vendor (a creditor in the party master) for ONE
 * project. Each line is a quantity at the vendor's rate, less a discount, plus GST, booked to one
 * cost code; it may come from an approved indent line, and then a line can never order more than
 * the indent line still has open.
 *
 * Money, per line (each step rounded half up to the paisa, once):
 *   gross    = quantity x rate
 *   discount = gross x discount% (basis points: 250 = 2.5%)
 *   taxable  = gross - discount
 *   GST      = within the state: CGST = SGST = taxable x (rate / 2); across states: IGST =
 *              taxable x rate. Whether the supply is within the state compares the vendor's
 *              state (its state code, else the first two digits of its GSTIN) with the place of
 *              supply (the project's state, else the company's).
 *   total    = taxable + GST
 * The order totals add the rounded line figures.
 *
 * A PO moves draft -> submitted -> approved -> issued (sent to the vendor) -> closed, or is
 * returned to draft, rejected (final) or cancelled with a reason. An approved or issued PO can be
 * revised: it goes back to draft as the next revision, keeps its number and must be approved
 * again. It is numbered (PO/{FY}/{SEQ}) at first submission.
 *
 * BUDGET: the PO's taxable amounts (GST left out, as input credit is normally claimed) are
 * checked per cost code against the approved estimate, less what is already committed: other
 * live POs, plus what live indents still have open (not yet ordered). Over budget follows the
 * PO over-budget rule (Admin > Settings > Purchase), like indents.
 *
 * GST rates on lines must be in the dated list of allowed rates in force on the PO date.
 * The starting list is a DEMO DEFAULT: verify with the company's CA before go-live.
 */

export const PO_ERROR_CODES = {
  notFound: 'PO_NOT_FOUND',
  lineNotFound: 'PO_LINE_NOT_FOUND',
  locked: 'PO_LOCKED',
  stale: 'PO_CHANGED_SINCE_READ',
  createRefused: 'PO_CREATE_REFUSED',
  submitRefused: 'PO_SUBMIT_REFUSED',
  approveRefused: 'PO_APPROVE_REFUSED',
  notYours: 'PO_NOT_YOURS',
  tooManyLines: 'PO_TOO_MANY_LINES',
  overOrdered: 'PO_OVER_ORDERED',
  moveRefused: 'PO_MOVE_REFUSED',
} as const;

export const PO_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'issued',
  'closed',
  'rejected',
  'cancelled',
] as const;
export const poStatusSchema = z.enum(PO_STATUSES);
export type PoStatus = z.infer<typeof poStatusSchema>;
export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  draft: 'Draft',
  submitted: 'Waiting for approval',
  approved: 'Approved, not sent',
  issued: 'Sent to vendor',
  closed: 'Closed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const PO_ISSUE_METHODS = ['email', 'whatsapp', 'hand', 'courier', 'other'] as const;
export const poIssueMethodSchema = z.enum(PO_ISSUE_METHODS);
export type PoIssueMethod = z.infer<typeof poIssueMethodSchema>;
export const PO_ISSUE_METHOD_LABELS: Record<PoIssueMethod, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  hand: 'By hand',
  courier: 'Courier or post',
  other: 'Other',
};

export const PO_MAX_LINES = 200;
export const PO_TEXT_MAX = 2000;
export const PO_SHORT_TEXT_MAX = 300;
export const PO_REASON_MAX = INDENT_REASON_MAX;
export const PO_DESCRIPTION_MAX = INDENT_DESCRIPTION_MAX;
export const PO_UNIT_MAX = INDENT_UNIT_MAX;
export const PO_REMARKS_MAX = INDENT_REMARKS_MAX;
export const PO_AMOUNT_MAX_PAISE = INDENT_AMOUNT_MAX_PAISE;
/** How far ahead an expected delivery date may be. */
export const PO_DELIVERY_MAX_DAYS = 730;

// ---------------------------------------------------------------------------------------------
// GST rates: a dated list of the rates a PO line may carry.

export interface GstRateVersion {
  effectiveFrom: IsoDate;
  /** Allowed rates in basis points (1800 = 18%). */
  ratesBp: readonly number[];
}

/**
 * The starting list (GST rates from 22-09-2025: nil, 0.25%, 3%, 5%, 18%, 40%). DEMO DEFAULT:
 * verify with the company's CA before go-live; the list is a dated setting (Admin > Settings >
 * Purchase), not code.
 */
export const DEFAULT_GST_RATE_VERSION: GstRateVersion = {
  effectiveFrom: '2025-09-22',
  ratesBp: [0, 25, 300, 500, 1800, 4000],
};
export const GST_RATE_NOTE =
  'Starting list (demo default): verify with the company’s CA before go-live.';
export const GST_RATES_MAX = 20;

/** The list in force on a date: the latest version starting on or before it (null if none). */
export function gstRatesOn(
  versions: readonly GstRateVersion[],
  date: IsoDate,
): readonly number[] | null {
  let best: GstRateVersion | null = null;
  for (const v of versions) {
    if (v.effectiveFrom <= date && (best === null || v.effectiveFrom > best.effectiveFrom))
      best = v;
  }
  return best ? best.ratesBp : null;
}

/** "18%", "0.25%", "2.5%". */
export function formatRateBp(bp: number): string {
  const whole = Math.trunc(bp / 100);
  const frac = (bp % 100).toString().padStart(2, '0').replace(/0+$/, '');
  return `${whole}${frac ? `.${frac}` : ''}%`;
}

/** Problems with a list of rates, in words (empty when it can be saved). */
export function gstRateListProblems(ratesBp: readonly number[]): string[] {
  const problems: string[] = [];
  if (ratesBp.length === 0) problems.push('Add at least one rate.');
  if (ratesBp.length > GST_RATES_MAX) problems.push(`At most ${GST_RATES_MAX} rates.`);
  if (ratesBp.some((r) => !Number.isInteger(r) || r < 0 || r > BASIS_POINTS)) {
    problems.push('Each rate is between 0% and 100%, to two decimals.');
  }
  if (new Set(ratesBp).size !== ratesBp.length) problems.push('Each rate can appear only once.');
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Line money

export type SupplyType = 'intra' | 'inter';
export const SUPPLY_TYPE_LABELS: Record<SupplyType, string> = {
  intra: 'Within the state (CGST + SGST)',
  inter: 'Across states (IGST)',
};

/** amount x num / den, rounded half up (amounts here are never negative). */
function fraction(amount: bigint, num: bigint, den: bigint): Paise {
  return ((amount * num * 2n + den) / (2n * den)) as Paise;
}

export interface PoLineMoney {
  gross: Paise;
  discount: Paise;
  taxable: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  tax: Paise;
  total: Paise;
}

/** One line's money (see the file comment for the rounding). */
export function poLineMoney(
  quantity: string,
  rate: Paise,
  discountBp: number,
  gstRateBp: number,
  supply: SupplyType,
): PoLineMoney {
  const gross = multiply(rate, quantity);
  const discount = fraction(gross, BigInt(discountBp), BigInt(BASIS_POINTS));
  const taxable = (gross - discount) as Paise;
  let cgst = ZERO;
  let sgst = ZERO;
  let igst = ZERO;
  if (supply === 'intra') {
    cgst = fraction(taxable, BigInt(gstRateBp), BigInt(2 * BASIS_POINTS));
    sgst = cgst;
  } else {
    igst = fraction(taxable, BigInt(gstRateBp), BigInt(BASIS_POINTS));
  }
  const tax = (cgst + sgst + igst) as Paise;
  return { gross, discount, taxable, cgst, sgst, igst, tax, total: (taxable + tax) as Paise };
}

export interface PoTotals {
  taxable: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  tax: Paise;
  total: Paise;
}

/** The order totals: sums of the rounded line figures. */
export function poTotals(lines: readonly Omit<PoLineMoney, 'gross' | 'discount'>[]): PoTotals {
  const add = (k: keyof PoTotals) => sum(lines.map((l) => l[k]));
  return {
    taxable: add('taxable'),
    cgst: add('cgst'),
    sgst: add('sgst'),
    igst: add('igst'),
    tax: add('tax'),
    total: add('total'),
  };
}

/**
 * Within the state or across: the vendor's state (its state code, else its GSTIN's first two
 * digits) against the place of supply. When either is unknown the supply is treated as within
 * the state, and `vendorStateKnown` is false (the screen warns).
 */
export function poSupplyType(
  vendor: { stateCode: string | null; gstin: string | null },
  placeOfSupply: string | null,
): { supply: SupplyType; vendorState: string | null; vendorStateKnown: boolean } {
  const vendorState = vendor.stateCode ?? (vendor.gstin ? vendor.gstin.slice(0, 2) : null);
  if (vendorState === null || placeOfSupply === null) {
    return { supply: 'intra', vendorState, vendorStateKnown: false };
  }
  return {
    supply: vendorState === placeOfSupply ? 'intra' : 'inter',
    vendorState,
    vendorStateKnown: true,
  };
}

// ---------------------------------------------------------------------------------------------
// Indent lines: how much is still open to order

/** quantity - ordered, never below zero (three-decimal texts). */
export function openQuantity(quantity: string, ordered: string): string {
  const open = quantityUnits(quantity).units - quantityUnits(ordered).units;
  return quantityText(open > 0n ? open : 0n);
}

/** a + b (three-decimal texts). */
export function addQuantities(a: string, b: string): string {
  return quantityText(quantityUnits(a).units + quantityUnits(b).units);
}

/** a > b (three-decimal texts). */
export function quantityExceeds(a: string, b: string): boolean {
  return quantityUnits(a).units > quantityUnits(b).units;
}

/**
 * What a live indent line still commits to the budget: its estimated rate on the quantity not
 * yet ordered (zero once fully ordered, or when it has no rate).
 */
export function indentOpenAmount(quantity: string, ordered: string, rate: Paise | null): Paise {
  if (rate === null) return ZERO;
  return multiply(rate, openQuantity(quantity, ordered));
}

// ---------------------------------------------------------------------------------------------
// Delivery tracking

export type PoDeliveryState = 'none' | 'on_time' | 'due_soon' | 'overdue';
export const PO_DELIVERY_STATE_LABELS: Record<PoDeliveryState, string> = {
  none: '',
  on_time: 'On time',
  due_soon: 'Due soon',
  overdue: 'Overdue',
};

/**
 * Only approved and issued orders are tracked: overdue once the expected delivery date has
 * passed, due soon within `dueSoonDays` of it.
 */
export function poDeliveryState(
  status: PoStatus,
  expectedDelivery: IsoDate,
  today: IsoDate,
  dueSoonDays: number,
): PoDeliveryState {
  if (status !== 'approved' && status !== 'issued') return 'none';
  if (expectedDelivery < today) return 'overdue';
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + dueSoonDays);
  return expectedDelivery <= soon.toISOString().slice(0, 10) ? 'due_soon' : 'on_time';
}

// ---------------------------------------------------------------------------------------------
// Submit checks

export interface PoLineForCheck {
  position: number;
  costCodeId: string | null;
  quantity: string;
  rate: Paise | null;
  gstRateBp: number | null;
  /** For a line from an indent: the quantity still open on that indent line for THIS order. */
  openOnIndent: string | null;
}

export interface PoVendorForCheck {
  isCreditor: boolean;
  active: boolean;
  merged: boolean;
}

/** Everything that stops a draft PO from being submitted, in words. */
export function poSubmitProblems(
  input: {
    vendor: PoVendorForCheck | null;
    lines: readonly PoLineForCheck[];
    expectedDelivery: IsoDate;
    today: IsoDate;
    /** The allowed GST rates on the PO date (null: no list in force). */
    gstRatesBp: readonly number[] | null;
    total: Paise;
  },
  codeState: (costCodeId: string) => 'usable' | 'not_usable' | undefined,
): string[] {
  const problems: string[] = [];
  const v = input.vendor;
  if (v === null) problems.push('Choose the vendor.');
  else if (v.merged) problems.push('The vendor was merged into another party; choose that one.');
  else if (!v.active) problems.push('The vendor is switched off in the party master.');
  else if (!v.isCreditor) problems.push('The vendor is not a creditor in the party master.');
  if (input.expectedDelivery < input.today) {
    problems.push('The expected delivery date has passed; choose today or a later date.');
  }
  if (input.gstRatesBp === null) problems.push('There is no list of GST rates for today.');
  if (input.lines.length === 0) return [...problems, 'Add at least one line before submitting.'];
  for (const l of input.lines) {
    const name = `Line ${l.position}`;
    if (l.costCodeId === null) problems.push(`${name}: choose a cost code.`);
    else {
      const state = codeState(l.costCodeId);
      if (state === undefined) problems.push(`${name}: the cost code is not in this project.`);
      else if (state === 'not_usable') {
        problems.push(`${name}: the cost code is a heading or switched off; use a code under it.`);
      }
    }
    if (quantityUnits(l.quantity).units <= 0n) {
      problems.push(`${name}: enter a quantity above zero.`);
    }
    if (l.rate === null) problems.push(`${name}: enter the rate.`);
    if (l.gstRateBp === null) problems.push(`${name}: choose the GST rate.`);
    else if (input.gstRatesBp !== null && !input.gstRatesBp.includes(l.gstRateBp)) {
      problems.push(
        `${name}: GST ${formatRateBp(l.gstRateBp)} is not in the list of allowed rates for today.`,
      );
    }
    if (l.openOnIndent !== null && quantityExceeds(l.quantity, l.openOnIndent)) {
      problems.push(
        `${name}: orders more than the indent line has open (${l.openOnIndent} left to order).`,
      );
    }
  }
  if (problems.length === 0 && input.total <= 0n) {
    problems.push('The order total is zero; a purchase order needs an amount.');
  }
  return problems;
}

const isoDate = z.string().refine(isValidIsoDate, 'Use a valid date (YYYY-MM-DD).');

export const gstRateVersionViewSchema = z.object({
  id: z.string(),
  effectiveFrom: z.string(),
  ratesBp: z.array(z.number().int()),
  note: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  /** In force today. */
  current: z.boolean(),
  /** Starts after today, so it can still be deleted. */
  future: z.boolean(),
});
export type GstRateVersionView = z.infer<typeof gstRateVersionViewSchema>;

export const createGstRateVersionRequestSchema = z.object({
  effectiveFrom: isoDate,
  ratesBp: z
    .array(z.number().int().min(0).max(BASIS_POINTS))
    .min(1, 'Add at least one rate.')
    .max(GST_RATES_MAX),
  note: z.string().trim().max(PO_SHORT_TEXT_MAX).optional(),
});
export type CreateGstRateVersionRequest = z.output<typeof createGstRateVersionRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Requests

const quantityInput = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Use a quantity with at most three decimals.');
const rateInput = z
  .string()
  .regex(/^\d{1,15}$/, 'Use a rate in paise.')
  .refine((v) => BigInt(v) <= PO_AMOUNT_MAX_PAISE, 'The rate is too large.');
const bp = (label: string) =>
  z
    .number()
    .int(`Use a ${label} with at most two decimals.`)
    .min(0, `The ${label} cannot be negative.`)
    .max(BASIS_POINTS, `The ${label} cannot be above 100%.`);
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v === '' ? null : v))
    .nullable();
const expected = z.iso.datetime();

export const poListQuerySchema = z.object({
  projectId: z.uuid('Choose a project.').optional(),
  vendorId: z.uuid('Choose a vendor.').optional(),
  status: poStatusSchema.optional(),
  /** Only approved or issued orders past their expected delivery date. */
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type PoListQuery = z.output<typeof poListQuerySchema>;

export const poLineInputSchema = z.object({
  costCodeId: z.uuid('Choose a cost code.').nullable(),
  description: z.string().trim().min(1, 'Enter the item.').max(PO_DESCRIPTION_MAX),
  unit: z.string().trim().min(1, 'Enter the unit.').max(PO_UNIT_MAX),
  quantity: quantityInput,
  /** Paise per unit, before discount and GST; null while not yet known. */
  rate: rateInput.nullable(),
  discountBp: bp('discount').default(0),
  /** Null while not chosen. */
  gstRateBp: bp('GST rate').nullable(),
  remarks: nullableText(PO_REMARKS_MAX).optional(),
});
export type PoLineInput = z.output<typeof poLineInputSchema>;

const header = {
  blockId: z.uuid('Choose a block.').nullable().optional(),
  vendorId: z.uuid('Choose a vendor.').nullable().optional(),
  expectedDelivery: isoDate,
  deliveryAddress: nullableText(PO_SHORT_TEXT_MAX).optional(),
  contactName: nullableText(120).optional(),
  contactPhone: nullableText(30).optional(),
  paymentTerms: nullableText(PO_SHORT_TEXT_MAX).optional(),
  terms: nullableText(PO_TERMS_MAX).optional(),
  notes: nullableText(PO_TEXT_MAX).optional(),
};

export const createPoRequestSchema = z.object({
  projectId: z.uuid('Choose a project.'),
  ...header,
  lines: z.array(poLineInputSchema).max(PO_MAX_LINES).optional(),
});
export type CreatePoRequest = z.output<typeof createPoRequestSchema>;

export const updatePoRequestSchema = z.object({
  ...header,
  expectedDelivery: isoDate.optional(),
  expectedUpdatedAt: expected,
});
export type UpdatePoRequest = z.output<typeof updatePoRequestSchema>;

export const addPoLinesRequestSchema = z.object({
  lines: z
    .array(poLineInputSchema)
    .min(1, 'Add at least one line.')
    .max(PO_MAX_LINES, `Add at most ${PO_MAX_LINES} lines.`),
  expectedUpdatedAt: expected,
});
export type AddPoLinesRequest = z.output<typeof addPoLinesRequestSchema>;

/** Copy lines from an approved indent of the same project, each for what it still has open. */
export const addPoLinesFromIndentRequestSchema = z.object({
  indentId: z.uuid('Choose an indent.'),
  /** The indent lines to copy; every line with something open when left out. */
  indentLineIds: z.array(z.uuid()).max(PO_MAX_LINES).optional(),
  /** GST rate for the copied lines (they can be changed afterwards). */
  gstRateBp: bp('GST rate').nullable().optional(),
  expectedUpdatedAt: expected,
});
export type AddPoLinesFromIndentRequest = z.output<typeof addPoLinesFromIndentRequestSchema>;

/**
 * Copy awarded RFQ lines (Phase 11) to a draft for the same project and vendor: the awarded
 * rate, discount and GST, for what the indent line still has open.
 */
export const addPoLinesFromAwardsRequestSchema = z.object({
  awardIds: z
    .array(z.uuid())
    .min(1, 'Choose at least one awarded line.')
    .max(PO_MAX_LINES, `Choose at most ${PO_MAX_LINES} lines.`),
  expectedUpdatedAt: expected,
});
export type AddPoLinesFromAwardsRequest = z.output<typeof addPoLinesFromAwardsRequestSchema>;

export const updatePoLineRequestSchema = z.object({
  costCodeId: z.uuid('Choose a cost code.').nullable().optional(),
  description: z.string().trim().min(1, 'Enter the item.').max(PO_DESCRIPTION_MAX).optional(),
  unit: z.string().trim().min(1, 'Enter the unit.').max(PO_UNIT_MAX).optional(),
  quantity: quantityInput.optional(),
  rate: rateInput.nullable().optional(),
  discountBp: bp('discount').optional(),
  gstRateBp: bp('GST rate').nullable().optional(),
  remarks: nullableText(PO_REMARKS_MAX).optional(),
  expectedUpdatedAt: expected,
});
export type UpdatePoLineRequest = z.output<typeof updatePoLineRequestSchema>;

export const poExpectedUpdatedAtSchema = z.object({ expectedUpdatedAt: expected });

export const submitPoRequestSchema = z.object({
  expectedUpdatedAt: expected,
  overBudgetReason: z.string().trim().max(PO_REASON_MAX).optional(),
});
export type SubmitPoRequest = z.output<typeof submitPoRequestSchema>;

export const approvePoRequestSchema = z.object({
  expectedUpdatedAt: expected,
  note: z.string().trim().max(PO_REASON_MAX).optional(),
});
export type ApprovePoRequest = z.output<typeof approvePoRequestSchema>;

/** Return, reject, cancel, close and revise: always with the reason. */
export const poReasonRequestSchema = z.object({
  expectedUpdatedAt: expected,
  reason: z.string().trim().min(1, 'Give the reason.').max(PO_REASON_MAX),
});
export type PoReasonRequest = z.output<typeof poReasonRequestSchema>;

export const issuePoRequestSchema = z.object({
  expectedUpdatedAt: expected,
  issuedOn: isoDate,
  method: poIssueMethodSchema,
  note: z.string().trim().max(PO_SHORT_TEXT_MAX).optional(),
});
export type IssuePoRequest = z.output<typeof issuePoRequestSchema>;

export const acknowledgePoRequestSchema = z.object({
  expectedUpdatedAt: expected,
  acknowledgedOn: isoDate,
  note: z.string().trim().max(PO_SHORT_TEXT_MAX).optional(),
});
export type AcknowledgePoRequest = z.output<typeof acknowledgePoRequestSchema>;

/** A new expected delivery date for an approved or sent order (no new approval), with why. */
export const reschedulePoRequestSchema = z.object({
  expectedUpdatedAt: expected,
  expectedDelivery: isoDate,
  reason: z.string().trim().min(1, 'Give the reason.').max(PO_REASON_MAX),
});
export type ReschedulePoRequest = z.output<typeof reschedulePoRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Answers (money as paise strings)

export const poSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectCode: z.string(),
  projectName: z.string(),
  number: z.string().nullable(),
  /** 0 for the original; 1, 2... for revisions. */
  revision: z.number().int(),
  status: poStatusSchema,
  vendorId: z.string().nullable(),
  vendorName: z.string().nullable(),
  blockId: z.string().nullable(),
  blockName: z.string().nullable(),
  expectedDelivery: z.string(),
  deliveryState: z.enum(['none', 'on_time', 'due_soon', 'overdue']),
  /** Paise. */
  taxable: z.string().nullable(),
  tax: z.string().nullable(),
  total: z.string().nullable(),
  lineCount: z.number().int(),
  overBudget: z.boolean().nullable(),
  /** The PO date: set at submission (the date the limits and GST list are read for). */
  poDate: z.string().nullable(),
  createdById: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  submittedByName: z.string().nullable(),
  submittedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  issuedOn: z.string().nullable(),
  issuedMethod: poIssueMethodSchema.nullable(),
  acknowledgedOn: z.string().nullable(),
  closedByName: z.string().nullable(),
  closedAt: z.string().nullable(),
  reason: z.string().nullable(),
  nextRoleNames: z.array(z.string()),
  updatedAt: z.string(),
});
export type PoSummary = z.infer<typeof poSummarySchema>;

export const poLineViewSchema = z.object({
  id: z.string(),
  position: z.number().int(),
  description: z.string(),
  unit: z.string(),
  quantity: z.string(),
  rate: z.string().nullable(),
  discountBp: z.number().int().nullable(),
  gstRateBp: z.number().int().nullable(),
  /** Paise; null while the rate is missing. */
  taxable: z.string().nullable(),
  tax: z.string().nullable(),
  total: z.string().nullable(),
  costCodeId: z.string().nullable(),
  costCode: z.string().nullable(),
  costCodeName: z.string().nullable(),
  indentLineId: z.string().nullable(),
  /** The indent it came from (number and line position). */
  indentNumber: z.string().nullable(),
  indentLinePosition: z.number().int().nullable(),
  /** The RFQ award it was ordered from (Phase 11), if any. */
  rfqAwardId: z.string().nullable(),
  rfqNumber: z.string().nullable(),
  remarks: z.string().nullable(),
});
export type PoLineView = z.infer<typeof poLineViewSchema>;

export const poBudgetRowViewSchema = z.object({
  costCodeId: z.string(),
  code: z.string().nullable(),
  name: z.string().nullable(),
  budget: z.string().nullable(),
  committed: z.string().nullable(),
  thisOrder: z.string().nullable(),
  remaining: z.string().nullable(),
  status: z.enum(['within', 'over', 'no_budget']),
});
export type PoBudgetRowView = z.infer<typeof poBudgetRowViewSchema>;

export const poBudgetViewSchema = z.object({
  hasBaseline: z.boolean(),
  overBudget: z.boolean(),
  amountsVisible: z.boolean(),
  rows: z.array(poBudgetRowViewSchema),
});
export type PoBudgetView = z.infer<typeof poBudgetViewSchema>;

export const poApprovalViewSchema = z.object({
  amount: z.string(),
  routeAmount: z.string(),
  topApproverForBudget: z.boolean(),
  date: z.string(),
  mode: z.enum(['single', 'chain']),
  steps: z.array(z.object({ roleNames: z.array(z.string()) })),
  given: z.array(
    z.object({
      step: z.number().int(),
      userName: z.string(),
      roleName: z.string(),
      note: z.string().nullable(),
      at: z.string(),
    }),
  ),
  nextRoleNames: z.array(z.string()),
  mayApprove: z.boolean(),
  mayDecide: z.boolean(),
  refusal: z.string().nullable(),
});
export type PoApprovalView = z.infer<typeof poApprovalViewSchema>;

export const poPartyBlockSchema = z.object({
  name: z.string(),
  gstin: z.string().nullable(),
  address: z.string().nullable(),
  stateCode: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
});
export type PoPartyBlock = z.infer<typeof poPartyBlockSchema>;

export const poHistoryEntrySchema = z.object({
  at: z.string(),
  userName: z.string().nullable(),
  summary: z.string(),
});
export type PoHistoryEntry = z.infer<typeof poHistoryEntrySchema>;

export const poRevisionViewSchema = z.object({
  revision: z.number().int(),
  /** The approved total of the revision that was replaced. */
  total: z.string().nullable(),
  reason: z.string(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
});
export type PoRevisionView = z.infer<typeof poRevisionViewSchema>;

export const poDetailSchema = poSummarySchema.extend({
  deliveryAddress: z.string().nullable(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  paymentTerms: z.string().nullable(),
  terms: z.string().nullable(),
  notes: z.string().nullable(),
  issuedNote: z.string().nullable(),
  acknowledgedNote: z.string().nullable(),
  supply: z.enum(['intra', 'inter']),
  /** GST state code; null when neither the project nor the company has a state. */
  placeOfSupply: z.string().nullable(),
  /** False when the vendor's state or the place of supply is unknown (treated as within). */
  vendorStateKnown: z.boolean(),
  cgst: z.string().nullable(),
  sgst: z.string().nullable(),
  igst: z.string().nullable(),
  vendor: poPartyBlockSchema.nullable(),
  /** Our company, for the printed order. */
  company: poPartyBlockSchema,
  lines: z.array(poLineViewSchema),
  budget: poBudgetViewSchema,
  budgetAtSubmit: poBudgetViewSchema.nullable(),
  overBudgetReason: z.string().nullable(),
  overBudgetRule: overBudgetRuleSchema,
  /** The GST rates a line may use now (the list in force today). */
  gstRatesBp: z.array(z.number().int()),
  submitProblems: z.array(z.string()),
  approval: poApprovalViewSchema.nullable(),
  revisions: z.array(poRevisionViewSchema),
  history: z.array(poHistoryEntrySchema),
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    withdraw: z.boolean(),
    delete: z.boolean(),
    cancel: z.boolean(),
    issue: z.boolean(),
    acknowledge: z.boolean(),
    reschedule: z.boolean(),
    revise: z.boolean(),
    close: z.boolean(),
    export: z.boolean(),
  }),
});
export type PoDetail = z.infer<typeof poDetailSchema>;

export interface PoLineChangeResult {
  lines: PoLineView[];
  poUpdatedAt: string;
  total: string;
}

/** An approved indent with lines still open to order (the "add from indent" picker). */
export interface OrderableIndentView {
  id: string;
  number: string;
  requiredBy: string;
  lines: {
    id: string;
    position: number;
    description: string;
    unit: string;
    quantity: string;
    ordered: string;
    open: string;
    rate: string | null;
    costCodeId: string | null;
    costCode: string | null;
  }[];
}

/** An awarded RFQ line still open to order, for the PO's project and vendor ("add from RFQ"). */
export interface OrderableAwardView {
  id: string;
  rfqId: string;
  rfqNumber: string;
  awardedAt: string;
  indentNumber: string;
  indentLinePosition: number;
  description: string;
  unit: string;
  awardedQuantity: string;
  open: string;
  rate: string;
  discountBp: number;
  gstRateBp: number;
  costCode: string | null;
}

/** "PO/2026-27/0007" or "PO/2026-27/0007 Rev 1"; drafts never submitted have no number. */
export function poLabel(number: string | null, revision: number): string | null {
  if (number === null) return null;
  return revision > 0 ? `${number} Rev ${revision}` : number;
}
