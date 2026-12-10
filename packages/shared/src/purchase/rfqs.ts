import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';
import { BOQ_AMOUNT_MAX_PAISE, quantityUnits } from '../documents/boq.js';
import { allocate, multiply, type Paise, sum, ZERO } from '../money/money.js';
import { divRound } from '../money/rounding.js';

/**
 * RFQs and quotes (Phase 11). Purchase gathers lines of APPROVED indents of one project into a
 * request for quotation (RFQ), invites vendors from the party master, and sends it (it is then
 * numbered RFQ/{FY}/{SEQ}). Each invited vendor's quotation is entered against the RFQ lines:
 * a rate per unit, a trade discount and the GST rate the vendor charges, plus freight and other
 * charges for the whole quote, its validity and terms.
 *
 * COMPARATIVE STATEMENT: for every line, each vendor's LANDED COST:
 *   gross    = quantity x rate                         (rounded half up to the paisa)
 *   discount = gross x discount% (rounded half up)
 *   net      = gross - discount
 *   charges  = the quote's freight + other charges, split over the lines the vendor quoted in
 *              proportion to their net (largest remainder, so the shares add back exactly)
 *   taxable  = net + charges share
 *   gst      = taxable x GST% (rounded half up; charges follow the line's rate)
 *   landed   = taxable, plus gst when GST counts in landed cost (a setting: by project type,
 *              since a contract project normally takes the input credit and a development
 *              project normally cannot; or always; or never)
 * The lowest landed cost among quotes still valid on the day is marked lowest (ties share it).
 *
 * AWARD: a person with RFQs approve picks a vendor per line (or leaves a line unawarded, which
 * frees its indent line for another RFQ). Choosing anything but the lowest needs a reason, and so
 * does awarding with fewer valid quotes than the company minimum (a setting). An award can be
 * revoked (with a reason) to go back to comparing. The purchase order phase orders from awards.
 */

export const RFQ_ERROR_CODES = {
  notFound: 'RFQ_NOT_FOUND',
  locked: 'RFQ_LOCKED',
  stale: 'RFQ_CHANGED_SINCE_READ',
  createRefused: 'RFQ_CREATE_REFUSED',
  lineTaken: 'RFQ_INDENT_LINE_TAKEN',
  sendRefused: 'RFQ_SEND_REFUSED',
  quoteRefused: 'RFQ_QUOTE_REFUSED',
  awardRefused: 'RFQ_AWARD_REFUSED',
  vendorRefused: 'RFQ_VENDOR_REFUSED',
} as const;

export const RFQ_STATUSES = ['draft', 'sent', 'awarded', 'cancelled'] as const;
export const rfqStatusSchema = z.enum(RFQ_STATUSES);
export type RfqStatus = z.infer<typeof rfqStatusSchema>;
export const RFQ_STATUS_LABELS: Record<RfqStatus, string> = {
  draft: 'Draft',
  sent: 'Out for quotes',
  awarded: 'Awarded',
  cancelled: 'Cancelled',
};

export const RFQ_MAX_LINES = 200;
export const RFQ_MAX_VENDORS = 20;
export const RFQ_TITLE_MAX = 200;
export const RFQ_TERMS_MAX = 2000;
export const RFQ_REASON_MAX = 500;
export const QUOTE_REF_MAX = 60;
export const QUOTE_TERMS_MAX = 500;
/** How far ahead the quote due date may be. */
export const RFQ_DUE_MAX_DAYS = 180;
/** Largest freight or other charges on one quote (same ceiling as amounts elsewhere). */
export const QUOTE_AMOUNT_MAX_PAISE = BOQ_AMOUNT_MAX_PAISE;
/** Discount and GST rates are basis points: 1800 = 18.00%. */
export const BASIS_POINTS = 10_000;
export const QUOTE_DELIVERY_MAX_DAYS = 365;

// ---------------------------------------------------------------------------------------------
// Settings (Admin > Settings > Purchase)

export const RFQ_GST_RULES = ['by_project_type', 'always', 'never'] as const;
export const rfqGstRuleSchema = z.enum(RFQ_GST_RULES);
export type RfqGstRule = z.infer<typeof rfqGstRuleSchema>;
export const RFQ_GST_RULE_LABELS: Record<RfqGstRule, string> = {
  by_project_type: 'By project type',
  always: 'Always include GST',
  never: 'Never include GST',
};
export const RFQ_GST_RULE_HELP: Record<RfqGstRule, string> = {
  by_project_type:
    'Contract projects compare without GST (input credit is normally claimed); development projects compare with GST (credit normally blocked). Verify with the company’s CA before go-live.',
  always: 'GST is part of the landed cost on every project.',
  never: 'GST is left out of the landed cost on every project.',
};
export const RFQ_MIN_QUOTES_MAX = 10;

/** Whether GST counts in landed cost for a project of this type. */
export function rfqGstCounts(rule: RfqGstRule, projectType: 'contract' | 'development'): boolean {
  if (rule === 'always') return true;
  if (rule === 'never') return false;
  return projectType === 'development';
}

// ---------------------------------------------------------------------------------------------
// Landed cost

/** amount x basis points / 10,000, rounded half up to the paisa. */
export function basisPointsOf(amount: Paise, bp: number): Paise {
  return divRound(amount * BigInt(bp), BigInt(BASIS_POINTS)) as Paise;
}

/** "18.5" -> 1850; at most two decimals, 0 to 100. Null when not a valid percentage. */
export function percentToBasisPoints(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const [whole = '0', frac = ''] = t.split('.');
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return bp > BASIS_POINTS ? null : bp;
}

/** 1850 -> "18.5"; 1800 -> "18"; 5 -> "0.05". */
export function basisPointsText(bp: number): string {
  const whole = Math.floor(bp / 100);
  const frac = bp % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

export interface QuoteLineIn {
  /** The RFQ line it prices. */
  key: string;
  /** Three decimals as text. */
  quantity: string;
  rate: Paise;
  discountBp: number;
  gstRateBp: number;
}

export interface QuoteLineCost {
  key: string;
  gross: Paise;
  discount: Paise;
  net: Paise;
  chargesShare: Paise;
  taxable: Paise;
  gst: Paise;
  /** taxable, plus gst when GST counts. */
  landed: Paise;
  /** landed / quantity, rounded half up to the paisa (for display; totals use `landed`). */
  landedPerUnit: Paise;
}

export interface QuoteCosts {
  lines: QuoteLineCost[];
  gross: Paise;
  discount: Paise;
  net: Paise;
  charges: Paise;
  gst: Paise;
  landed: Paise;
  /** What the vendor would invoice: net + charges + GST (whatever counts in landed cost). */
  invoice: Paise;
}

/** One quote's costs line by line. `charges` is freight plus other charges. */
export function quoteCosts(
  lines: readonly QuoteLineIn[],
  charges: Paise,
  gstCounts: boolean,
): QuoteCosts {
  const base = lines.map((l) => {
    const gross = multiply(l.rate, l.quantity);
    const discount = basisPointsOf(gross, l.discountBp);
    return { l, gross, discount, net: (gross - discount) as Paise };
  });
  let shares: Paise[] = base.map(() => ZERO);
  if (base.length > 0 && charges > 0n) {
    const weights = base.map((b) => b.net);
    // All nets zero: split evenly, so the charges still land somewhere.
    shares = allocate(charges, weights.some((w) => w > 0n) ? weights : weights.map(() => 1n));
  }
  const out: QuoteLineCost[] = base.map((b, i) => {
    const chargesShare = shares[i] ?? ZERO;
    const taxable = (b.net + chargesShare) as Paise;
    const gst = basisPointsOf(taxable, b.l.gstRateBp);
    const landed = (gstCounts ? taxable + gst : taxable) as Paise;
    const units = quantityUnits(b.l.quantity).units;
    const landedPerUnit = units > 0n ? (divRound(landed * 1000n, units) as Paise) : ZERO;
    return {
      key: b.l.key,
      gross: b.gross,
      discount: b.discount,
      net: b.net,
      chargesShare,
      taxable,
      gst,
      landed,
      landedPerUnit,
    };
  });
  const net = sum(out.map((o) => o.net));
  const gst = sum(out.map((o) => o.gst));
  const appliedCharges = base.length > 0 ? charges : ZERO;
  return {
    lines: out,
    gross: sum(out.map((o) => o.gross)),
    discount: sum(out.map((o) => o.discount)),
    net,
    charges: appliedCharges,
    gst,
    landed: sum(out.map((o) => o.landed)),
    invoice: (net + appliedCharges + gst) as Paise,
  };
}

// ---------------------------------------------------------------------------------------------
// Comparative statement

export interface CompareQuote {
  quotationId: string;
  /** Still valid on the comparison date. */
  valid: boolean;
  costs: QuoteCosts;
}

export interface CompareEntry {
  quotationId: string;
  valid: boolean;
  cost: QuoteLineCost;
  /** 1 = cheapest valid quote for the line; expired quotes have no rank. */
  rank: number | null;
  lowest: boolean;
}

export interface CompareLine {
  key: string;
  /** Cheapest first: valid quotes by landed cost, then expired ones. */
  entries: CompareEntry[];
  /** The lowest valid landed cost, or null when no valid quote prices the line. */
  lowestLanded: Paise | null;
}

export interface CompareVendorTotal {
  quotationId: string;
  valid: boolean;
  /** Prices every line of the RFQ. */
  complete: boolean;
  landed: Paise;
  /** 1 = cheapest complete valid quote for the whole RFQ. */
  rank: number | null;
}

export interface Comparison {
  lines: CompareLine[];
  vendors: CompareVendorTotal[];
}

function rankBy<T>(items: readonly T[], value: (t: T) => Paise): Map<T, number> {
  const sorted = [...items].sort((a, b) =>
    value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0,
  );
  const ranks = new Map<T, number>();
  let rank = 0;
  let last: Paise | null = null;
  sorted.forEach((t, i) => {
    const v = value(t);
    if (last === null || v !== last) rank = i + 1;
    last = v;
    ranks.set(t, rank);
  });
  return ranks;
}

/** The comparative statement for the RFQ lines `keys` (in order) and the quotes entered. */
export function compareQuotes(
  keys: readonly string[],
  quotes: readonly CompareQuote[],
): Comparison {
  const lines: CompareLine[] = keys.map((key) => {
    const priced = quotes.flatMap((q) => {
      const cost = q.costs.lines.find((c) => c.key === key);
      return cost ? [{ q, cost }] : [];
    });
    const valid = priced.filter((p) => p.q.valid);
    const ranks = rankBy(valid, (p) => p.cost.landed);
    const lowestLanded = valid.length
      ? valid.reduce<Paise>(
          (m, p) => (p.cost.landed < m ? p.cost.landed : m),
          valid[0]!.cost.landed,
        )
      : null;
    const entries: CompareEntry[] = priced.map((p) => ({
      quotationId: p.q.quotationId,
      valid: p.q.valid,
      cost: p.cost,
      rank: ranks.get(p) ?? null,
      lowest: p.q.valid && p.cost.landed === lowestLanded,
    }));
    entries.sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return a.cost.landed < b.cost.landed ? -1 : a.cost.landed > b.cost.landed ? 1 : 0;
    });
    return { key, entries, lowestLanded };
  });
  const totals = quotes.map((q) => ({
    q,
    complete: keys.length > 0 && keys.every((k) => q.costs.lines.some((c) => c.key === k)),
  }));
  const rankable = totals.filter((t) => t.complete && t.q.valid);
  const ranks = rankBy(rankable, (t) => t.q.costs.landed);
  const vendors: CompareVendorTotal[] = totals.map((t) => ({
    quotationId: t.q.quotationId,
    valid: t.q.valid,
    complete: t.complete,
    landed: t.q.costs.landed,
    rank: ranks.get(t) ?? null,
  }));
  return { lines, vendors };
}

// ---------------------------------------------------------------------------------------------
// Award checks

export interface AwardChoice {
  key: string;
  /** null leaves the line unawarded. */
  quotationId: string | null;
  reason?: string | undefined;
}

/**
 * Everything wrong with an award, in words: unknown lines, a line chosen from a quote that does
 * not price it or has expired, a missing reason when the choice is not the lowest, nothing
 * awarded at all, and (with `minQuotes`) a missing overall reason when fewer valid quotes came in.
 */
export function awardProblems(
  comparison: Comparison,
  choices: readonly AwardChoice[],
  positions: ReadonlyMap<string, number>,
  opts: {
    minQuotes: number;
    validQuotes: number;
    note?: string | undefined;
    /** Whether this person may award a line to a vendor that is not the lowest (the Director). */
    mayAwardAboveLowest?: boolean;
  },
): string[] {
  const problems: string[] = [];
  const byKey = new Map(comparison.lines.map((l) => [l.key, l]));
  const seen = new Set<string>();
  for (const c of choices) {
    const name = `Line ${positions.get(c.key) ?? '?'}`;
    const line = byKey.get(c.key);
    if (!line) {
      problems.push(`${name}: not a line of this RFQ.`);
      continue;
    }
    if (seen.has(c.key)) problems.push(`${name}: chosen twice.`);
    seen.add(c.key);
    if (c.quotationId === null) continue;
    const entry = line.entries.find((e) => e.quotationId === c.quotationId);
    if (!entry) problems.push(`${name}: the chosen vendor did not quote this line.`);
    else if (!entry.valid) problems.push(`${name}: the chosen quote has expired.`);
    else if (!entry.lowest && opts.mayAwardAboveLowest === false) {
      problems.push(
        `${name}: only the Director can award a vendor that is not the lowest; ask the Director to award this RFQ.`,
      );
    } else if (!entry.lowest && !(c.reason ?? '').trim()) {
      problems.push(`${name}: give the reason for not choosing the lowest landed cost.`);
    }
  }
  for (const l of comparison.lines) {
    if (!seen.has(l.key))
      problems.push(`Line ${positions.get(l.key) ?? '?'}: choose a vendor or leave it unawarded.`);
  }
  if (!choices.some((c) => c.quotationId !== null)) problems.push('Award at least one line.');
  if (opts.validQuotes < opts.minQuotes && !(opts.note ?? '').trim()) {
    problems.push(
      `Only ${opts.validQuotes} valid quote${opts.validQuotes === 1 ? '' : 's'} (the company asks for ${opts.minQuotes}); give the reason in the award note.`,
    );
  }
  return problems;
}

/** For each line, the lowest valid quote (first by order when tied), or null. */
export function lowestChoices(comparison: Comparison): AwardChoice[] {
  return comparison.lines.map((l) => ({
    key: l.key,
    quotationId: l.entries.find((e) => e.lowest)?.quotationId ?? null,
  }));
}

/** Problems that stop a draft RFQ from being sent. */
export function rfqSendProblems(input: {
  lines: number;
  vendors: number;
  dueDate: IsoDate;
  today: IsoDate;
}): string[] {
  const problems: string[] = [];
  if (input.lines === 0) problems.push('Add at least one indent line.');
  if (input.vendors === 0) problems.push('Invite at least one vendor.');
  if (input.dueDate < input.today)
    problems.push('The quote due date has passed; choose today or later.');
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Requests

const isoDate = z.string().refine(isValidIsoDate, 'Use a valid date (YYYY-MM-DD).');
const paiseText = z
  .string()
  .regex(/^\d{1,15}$/, 'Use an amount in paise.')
  .refine(
    (v) => !/^\d+$/.test(v) || BigInt(v) <= QUOTE_AMOUNT_MAX_PAISE,
    'The amount is too large.',
  );
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v === '' ? null : v))
    .nullable();
const bp = (what: string) =>
  z
    .number()
    .int(`Use whole basis points for the ${what}.`)
    .min(0, `The ${what} cannot be negative.`)
    .max(BASIS_POINTS, `The ${what} cannot be above 100%.`);
const expected = { expectedUpdatedAt: z.iso.datetime() };

export const rfqListQuerySchema = z.object({
  projectId: z.uuid('Choose a project.').optional(),
  status: rfqStatusSchema.optional(),
});
export type RfqListQuery = z.output<typeof rfqListQuerySchema>;

export const rfqAvailableLinesQuerySchema = z.object({
  projectId: z.uuid('Choose a project.'),
});

export const createRfqRequestSchema = z.object({
  projectId: z.uuid('Choose a project.'),
  title: z.string().trim().min(1, 'Give the RFQ a title.').max(RFQ_TITLE_MAX),
  dueDate: isoDate,
  terms: nullableText(RFQ_TERMS_MAX).optional(),
  /** Approved indent lines of the project to ask prices for. */
  indentLineIds: z.array(z.uuid()).max(RFQ_MAX_LINES).optional(),
  partyIds: z.array(z.uuid()).max(RFQ_MAX_VENDORS).optional(),
});
export type CreateRfqRequest = z.output<typeof createRfqRequestSchema>;

export const updateRfqRequestSchema = z.object({
  title: z.string().trim().min(1, 'Give the RFQ a title.').max(RFQ_TITLE_MAX).optional(),
  dueDate: isoDate.optional(),
  terms: nullableText(RFQ_TERMS_MAX).optional(),
  ...expected,
});
export type UpdateRfqRequest = z.output<typeof updateRfqRequestSchema>;

export const addRfqLinesRequestSchema = z.object({
  indentLineIds: z.array(z.uuid()).min(1, 'Choose at least one line.').max(RFQ_MAX_LINES),
  ...expected,
});
export type AddRfqLinesRequest = z.output<typeof addRfqLinesRequestSchema>;

export const addRfqVendorsRequestSchema = z.object({
  partyIds: z.array(z.uuid()).min(1, 'Choose at least one vendor.').max(RFQ_MAX_VENDORS),
  ...expected,
});
export type AddRfqVendorsRequest = z.output<typeof addRfqVendorsRequestSchema>;

export const rfqExpectedUpdatedAtSchema = z.object(expected);

export const rfqReasonRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Give the reason.').max(RFQ_REASON_MAX),
  ...expected,
});
export type RfqReasonRequest = z.output<typeof rfqReasonRequestSchema>;

export const quotationLineInputSchema = z.object({
  rfqLineId: z.uuid(),
  /** Paise per unit; at least one paisa (a line not priced is left out). */
  rate: paiseText.refine((v) => !/^\d+$/.test(v) || BigInt(v) > 0n, 'Enter a rate above zero.'),
  discountBp: bp('discount').default(0),
  gstRateBp: bp('GST rate'),
});
export type QuotationLineInput = z.output<typeof quotationLineInputSchema>;

export const quotationInputSchema = z.object({
  vendorRef: nullableText(QUOTE_REF_MAX).optional(),
  quoteDate: isoDate,
  validUntil: isoDate,
  freight: paiseText.default('0'),
  otherCharges: paiseText.default('0'),
  deliveryDays: z
    .number()
    .int('Use whole days.')
    .min(0)
    .max(QUOTE_DELIVERY_MAX_DAYS)
    .nullable()
    .optional(),
  paymentTerms: nullableText(QUOTE_TERMS_MAX).optional(),
  remarks: nullableText(QUOTE_TERMS_MAX).optional(),
  lines: z.array(quotationLineInputSchema).min(1, 'Price at least one line.').max(RFQ_MAX_LINES),
  ...expected,
});

export const createQuotationRequestSchema = quotationInputSchema.extend({
  /** The invited vendor (rfq_vendors row) this quote is from. */
  rfqVendorId: z.uuid('Choose the vendor.'),
});
export type CreateQuotationRequest = z.output<typeof createQuotationRequestSchema>;
export const updateQuotationRequestSchema = quotationInputSchema;
export type UpdateQuotationRequest = z.output<typeof updateQuotationRequestSchema>;

export const awardRfqRequestSchema = z.object({
  lines: z
    .array(
      z.object({
        rfqLineId: z.uuid(),
        quotationId: z.uuid().nullable(),
        reason: z.string().trim().max(RFQ_REASON_MAX).optional(),
      }),
    )
    .min(1)
    .max(RFQ_MAX_LINES),
  note: z.string().trim().max(RFQ_REASON_MAX).optional(),
  ...expected,
});
export type AwardRfqRequest = z.output<typeof awardRfqRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Answers (money as paise strings)

export const rfqSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectCode: z.string(),
  projectName: z.string(),
  /** Given when sent; null for a draft. */
  number: z.string().nullable(),
  title: z.string(),
  status: rfqStatusSchema,
  dueDate: z.string(),
  /** The day it was sent. */
  rfqDate: z.string().nullable(),
  lineCount: z.number().int(),
  vendorCount: z.number().int(),
  quoteCount: z.number().int(),
  /** Paise: the landed cost of what was awarded (awarded only). */
  awardedTotal: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RfqSummary = z.infer<typeof rfqSummarySchema>;

export interface RfqLineView {
  id: string;
  position: number;
  indentId: string;
  indentNumber: string | null;
  indentLineId: string;
  description: string;
  unit: string;
  quantity: string;
  costCodeId: string | null;
  costCode: string | null;
  costCodeName: string | null;
  /** Paise: the indent's estimated rate and amount, for comparison. */
  estimatedRate: string | null;
  estimatedAmount: string | null;
}

export interface RfqVendorView {
  id: string;
  partyId: string;
  name: string;
  legalName: string;
  city: string | null;
  gstin: string | null;
  /** The quotation entered for this vendor, if any. */
  quotationId: string | null;
}

export interface QuotationLineView {
  id: string;
  rfqLineId: string;
  rate: string;
  discountBp: number;
  gstRateBp: number;
  gross: string;
  discount: string;
  net: string;
  chargesShare: string;
  gst: string;
  landed: string;
  landedPerUnit: string;
}

export interface QuotationView {
  id: string;
  rfqVendorId: string;
  partyId: string;
  vendorName: string;
  vendorRef: string | null;
  quoteDate: string;
  validUntil: string;
  /** Still valid today. */
  valid: boolean;
  freight: string;
  otherCharges: string;
  deliveryDays: number | null;
  paymentTerms: string | null;
  remarks: string | null;
  lines: QuotationLineView[];
  net: string;
  gst: string;
  landed: string;
  invoice: string;
  enteredByName: string | null;
  updatedAt: string;
}

export interface ComparisonEntryView {
  quotationId: string;
  vendorName: string;
  valid: boolean;
  rank: number | null;
  lowest: boolean;
  rate: string;
  landed: string;
  landedPerUnit: string;
}

export interface ComparisonLineView {
  rfqLineId: string;
  entries: ComparisonEntryView[];
  lowestLanded: string | null;
}

export interface ComparisonVendorView {
  quotationId: string;
  vendorName: string;
  valid: boolean;
  complete: boolean;
  landed: string;
  rank: number | null;
}

export interface ComparisonView {
  /** The date quotes were checked for validity. */
  date: string;
  gstCounts: boolean;
  minQuotes: number;
  validQuotes: number;
  lines: ComparisonLineView[];
  vendors: ComparisonVendorView[];
}

export interface RfqAwardLineView {
  rfqLineId: string;
  quotationId: string;
  vendorName: string;
  rate: string;
  landed: string;
  lowest: boolean;
  reason: string | null;
}

export interface RfqAwardView {
  awardedByName: string | null;
  awardedAt: string;
  note: string | null;
  gstCounts: boolean;
  lines: RfqAwardLineView[];
  total: string;
}

export interface RfqDetail extends RfqSummary {
  terms: string | null;
  sentByName: string | null;
  sentAt: string | null;
  closedByName: string | null;
  closedAt: string | null;
  /** The reason for the last cancellation or award revoked. */
  reason: string | null;
  lines: RfqLineView[];
  vendors: RfqVendorView[];
  quotations: QuotationView[];
  /** Worked out now; null while a draft. */
  comparison: ComparisonView | null;
  award: RfqAwardView | null;
  sendProblems: string[];
  can: {
    edit: boolean;
    send: boolean;
    delete: boolean;
    addVendors: boolean;
    enterQuotes: boolean;
    award: boolean;
    /** May award a line to a vendor that is not the lowest (the Director by default). */
    awardAboveLowest: boolean;
    revokeAward: boolean;
    cancel: boolean;
    export: boolean;
  };
}

/** An approved indent line not yet on a live RFQ, for the "add lines" picker. */
export interface RfqAvailableLine {
  indentLineId: string;
  indentId: string;
  indentNumber: string | null;
  position: number;
  description: string;
  unit: string;
  quantity: string;
  costCode: string | null;
  estimatedRate: string | null;
  requiredBy: string;
}

export interface RfqVendorOption {
  id: string;
  tallyName: string;
  legalName: string;
  city: string | null;
  gstin: string | null;
}
