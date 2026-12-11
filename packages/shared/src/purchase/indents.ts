import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';
import { BOQ_AMOUNT_MAX_PAISE, BOQ_DESCRIPTION_MAX, BOQ_UNIT_MAX } from '../documents/boq.js';
import { multiply, type Paise, subtract, sum, ZERO } from '../money/money.js';
import { type ApprovalPolicy } from '../settings/approvals.js';
import { RFQ_MIN_QUOTES_MAX, rfqGstRuleSchema } from './rfqs.js';

/**
 * Indents (Phase 10): a material request raised against one project. Each line asks for a
 * quantity of a material (free text with a unit, until the Stores phase brings a material list)
 * at an ESTIMATED rate, booked to one cost code; amount = quantity x rate, rounded half up to
 * the paisa once per line, and the indent total adds the rounded line amounts.
 *
 * An indent moves draft -> submitted -> approved, or is returned to draft, rejected (final) or
 * cancelled (a numbered draft or an approved indent, with a reason). It gets its number
 * (IND/{PROJECT}/{FY}/{SEQ}) when first submitted and keeps it.
 *
 * BUDGET CHECK: for each cost code on the indent, the project's budget baseline (the approved
 * estimate, Phase 8) less what is already committed, less this indent. Committed (Phase 12) =
 * live purchase orders' taxable amounts plus what other live indents (submitted or approved)
 * have not yet ordered, at their estimated rates. A code is "over" when that goes below zero, and "no budget" when the baseline has
 * nothing for it. What happens to an over-budget indent is a setting (Admin > Settings >
 * Purchase): it needs the top approver of the indent approval limits (default), it only warns,
 * or it cannot be submitted. Either way the person submitting gives a reason.
 */

export const INDENT_ERROR_CODES = {
  notFound: 'INDENT_NOT_FOUND',
  lineNotFound: 'INDENT_LINE_NOT_FOUND',
  locked: 'INDENT_LOCKED',
  stale: 'INDENT_CHANGED_SINCE_READ',
  createRefused: 'INDENT_CREATE_REFUSED',
  submitRefused: 'INDENT_SUBMIT_REFUSED',
  approveRefused: 'INDENT_APPROVE_REFUSED',
  notYours: 'INDENT_NOT_YOURS',
  tooManyLines: 'INDENT_TOO_MANY_LINES',
} as const;

export const INDENT_STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'cancelled'] as const;
export const indentStatusSchema = z.enum(INDENT_STATUSES);
export type IndentStatus = z.infer<typeof indentStatusSchema>;
export const INDENT_STATUS_LABELS: Record<IndentStatus, string> = {
  draft: 'Draft',
  submitted: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const INDENT_PRIORITIES = ['normal', 'urgent'] as const;
export const indentPrioritySchema = z.enum(INDENT_PRIORITIES);
export type IndentPriority = z.infer<typeof indentPrioritySchema>;
export const INDENT_PRIORITY_LABELS: Record<IndentPriority, string> = {
  normal: 'Normal',
  urgent: 'Urgent',
};

export const INDENT_MAX_LINES = 200;
export const INDENT_PURPOSE_MAX = 500;
export const INDENT_REMARKS_MAX = 300;
export const INDENT_REASON_MAX = 500;
export const INDENT_DESCRIPTION_MAX = BOQ_DESCRIPTION_MAX;
export const INDENT_UNIT_MAX = BOQ_UNIT_MAX;
/** Largest rate or line amount (₹1 lakh crore in paise); keeps every total inside bigint. */
export const INDENT_AMOUNT_MAX_PAISE = BOQ_AMOUNT_MAX_PAISE;
/** How far ahead a required-by date may be. */
export const INDENT_REQUIRED_BY_MAX_DAYS = 730;

/** quantity (three decimals as text) x rate, rounded half up to the paisa. */
export function indentLineAmount(quantity: string, rate: Paise): Paise {
  return multiply(rate, quantity);
}

/** The indent total: the sum of the rounded line amounts (lines without a rate add nothing). */
export function indentTotal(lines: readonly { amount: Paise | null }[]): Paise {
  return sum(lines.filter((l) => l.amount !== null).map((l) => l.amount as Paise));
}

// ---------------------------------------------------------------------------------------------
// Settings (Admin > Settings > Purchase)

export const OVER_BUDGET_RULES = ['top_approver', 'warn', 'block'] as const;
export const overBudgetRuleSchema = z.enum(OVER_BUDGET_RULES);
export type OverBudgetRule = z.infer<typeof overBudgetRuleSchema>;
export const OVER_BUDGET_RULE_LABELS: Record<OverBudgetRule, string> = {
  top_approver: 'Needs the top approver',
  warn: 'Warn only',
  block: 'Cannot be submitted',
};
export const OVER_BUDGET_RULE_HELP: Record<OverBudgetRule, string> = {
  top_approver:
    'An indent over budget (or on a cost code with no budget) goes to the last level of the indent approval limits, whatever its amount.',
  warn: 'An indent over budget follows the normal approval limits; approvers see the warning.',
  block: 'An indent over budget cannot be submitted until the budget allows it.',
};

/** Purchase orders (Phase 12): the terms printed on a new PO, and the "due soon" window. */
export const DEFAULT_PO_TERMS = [
  'Material to be delivered at the site address above, between 9 am and 6 pm.',
  'Quote this PO number on every delivery challan and invoice.',
  'Material is subject to inspection at site; rejected material is returned at the vendor’s cost.',
  'Invoices must show our GSTIN and the HSN code of each item.',
].join('\n');
export const DEFAULT_PO_DUE_SOON_DAYS = 3;
export const PO_DUE_SOON_MAX_DAYS = 60;
export const PO_TERMS_MAX = 4000;

export const PO_GST_BUDGET_RULES = ['by_project_type', 'always', 'never'] as const;
export const poGstBudgetRuleSchema = z.enum(PO_GST_BUDGET_RULES);
export type PoGstBudgetRule = z.infer<typeof poGstBudgetRuleSchema>;
export const PO_GST_BUDGET_RULE_LABELS: Record<PoGstBudgetRule, string> = {
  by_project_type: 'Include GST on Development projects only',
  always: 'Include GST on every project',
  never: 'Exclude GST on every project',
};

export const purchaseSettingsSchema = z.object({
  indentOverBudget: overBudgetRuleSchema,
  /** Phase 11: whether GST counts in an RFQ's landed cost. */
  rfqGstInLandedCost: rfqGstRuleSchema,
  /** Phase 11: valid quotes expected before an award; fewer needs a reason. */
  rfqMinQuotes: z
    .number()
    .int('Use a whole number.')
    .min(1, 'Ask for at least one quote.')
    .max(RFQ_MIN_QUOTES_MAX, `Use at most ${RFQ_MIN_QUOTES_MAX}.`),
  /** Phase 12: what happens to a purchase order over budget (same choices as indents). */
  poOverBudget: overBudgetRuleSchema,
  /** Phase 12: whether PO GST forms part of the budget commitment. */
  poGstInBudget: poGstBudgetRuleSchema,
  /** Phase 12: an approved or sent order is "due soon" this many days before its delivery date. */
  poDueSoonDays: z
    .number()
    .int('Use whole days.')
    .min(0, 'Use 0 or more days.')
    .max(PO_DUE_SOON_MAX_DAYS, `Use at most ${PO_DUE_SOON_MAX_DAYS} days.`),
  /** Phase 12: the standard terms copied onto each new purchase order. */
  poTerms: z.string().trim().max(PO_TERMS_MAX, `Use at most ${PO_TERMS_MAX} characters.`),
});
export type PurchaseSettings = z.infer<typeof purchaseSettingsSchema>;
/** Demo defaults: verify with the company (and its CA for GST) before go-live. */
export const DEFAULT_PURCHASE_SETTINGS: PurchaseSettings = {
  indentOverBudget: 'top_approver',
  rfqGstInLandedCost: 'by_project_type',
  rfqMinQuotes: 3,
  poOverBudget: 'top_approver',
  poGstInBudget: 'by_project_type',
  poDueSoonDays: DEFAULT_PO_DUE_SOON_DAYS,
  poTerms: DEFAULT_PO_TERMS,
};

export const purchaseSettingsViewSchema = purchaseSettingsSchema.extend({
  updatedAt: z.string().nullable(),
  updatedByName: z.string().nullable(),
});
export type PurchaseSettingsView = z.infer<typeof purchaseSettingsViewSchema>;

// ---------------------------------------------------------------------------------------------
// Budget check

export type BudgetLineStatus = 'within' | 'over' | 'no_budget';
export const BUDGET_LINE_STATUS_LABELS: Record<BudgetLineStatus, string> = {
  within: 'Within budget',
  over: 'Over budget',
  no_budget: 'No budget',
};

export interface IndentBudgetRow {
  costCodeId: string;
  /** The approved estimate's amount for this code (zero when none). */
  budget: Paise;
  /** What other submitted or approved indents of the project book to this code. */
  committed: Paise;
  /** This indent's amount for this code. */
  thisIndent: Paise;
  /** budget - committed - thisIndent; negative when over. */
  remaining: Paise;
  status: BudgetLineStatus;
}

export interface IndentBudgetCheck {
  /** Whether the project has an approved estimate at all. */
  hasBaseline: boolean;
  rows: IndentBudgetRow[];
  /** Any row over budget or without a budget. */
  overBudget: boolean;
}

/**
 * The budget check. `thisIndent` is this indent's amount per cost code (lines without a code or
 * rate left out); `budget` the baseline per code; `committed` what OTHER live indents book per
 * code. Rows follow the order of `thisIndent`'s keys.
 */
export function indentBudgetCheck(
  thisIndent: ReadonlyMap<string, Paise>,
  budget: ReadonlyMap<string, Paise>,
  committed: ReadonlyMap<string, Paise>,
  hasBaseline: boolean,
): IndentBudgetCheck {
  const rows: IndentBudgetRow[] = [];
  for (const [costCodeId, amount] of thisIndent) {
    const b = budget.get(costCodeId) ?? ZERO;
    const c = committed.get(costCodeId) ?? ZERO;
    const remaining = subtract(subtract(b, c), amount);
    const status: BudgetLineStatus = b <= 0n ? 'no_budget' : remaining < 0n ? 'over' : 'within';
    rows.push({ costCodeId, budget: b, committed: c, thisIndent: amount, remaining, status });
  }
  return { hasBaseline, rows, overBudget: rows.some((r) => r.status !== 'within') };
}

/** Amounts per cost code, in first-seen order (lines without a code or amount left out). */
export function indentAmountsByCode(
  lines: readonly { costCodeId: string | null; amount: Paise | null }[],
): Map<string, Paise> {
  const out = new Map<string, Paise>();
  for (const l of lines) {
    if (l.costCodeId === null || l.amount === null) continue;
    out.set(l.costCodeId, ((out.get(l.costCodeId) ?? ZERO) + l.amount) as Paise);
  }
  return out;
}

/**
 * The amount the approval route is worked out for. Normally the indent total; when the indent is
 * over budget and the rule is "needs the top approver", an amount above every limit of the
 * policy, so the route ends at its last level (single mode: the last level only; chain mode:
 * every level).
 */
export function indentRouteAmount(
  policy: ApprovalPolicy,
  total: Paise,
  overBudget: boolean,
  rule: OverBudgetRule,
): Paise {
  if (!overBudget || rule !== 'top_approver') return total;
  const limits = policy.levels.map((l) => l.upTo).filter((u): u is Paise => u !== null);
  const highest = limits.reduce<bigint>((m, u) => (u > m ? u : m), 0n);
  return (total > highest ? total : highest + 1n) as Paise;
}

// ---------------------------------------------------------------------------------------------
// Submit checks

export interface IndentLineForCheck {
  position: number;
  description: string;
  costCodeId: string | null;
  quantity: string;
  rate: Paise | null;
}

/**
 * Everything that stops a draft from being submitted, in words. `codeState` says whether a cost
 * code can be booked to in this project ('usable'), is a heading or switched off ('not_usable')
 * or is not in the project's list at all (undefined).
 */
export function indentSubmitProblems(
  input: {
    lines: readonly IndentLineForCheck[];
    requiredBy: IsoDate;
    today: IsoDate;
  },
  codeState: (costCodeId: string) => 'usable' | 'not_usable' | undefined,
): string[] {
  const problems: string[] = [];
  if (input.requiredBy < input.today) {
    problems.push('The required-by date has passed; choose today or a later date.');
  }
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
    if (Number(l.quantity) <= 0) problems.push(`${name}: enter a quantity above zero.`);
    if (l.rate === null) problems.push(`${name}: enter the estimated rate.`);
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Requests

const quantityText = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Use a quantity with at most three decimals.');
const rateText = z
  .string()
  .regex(/^\d{1,15}$/, 'Use a rate in paise.')
  .refine(
    (v) => !/^\d+$/.test(v) || BigInt(v) <= INDENT_AMOUNT_MAX_PAISE,
    'The rate is too large.',
  );
const isoDate = z.string().refine(isValidIsoDate, 'Use a valid date (YYYY-MM-DD).');
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const indentListQuerySchema = z.object({
  /** One project, or every visible project when left out. */
  projectId: z.uuid('Choose a project.').optional(),
  status: indentStatusSchema.optional(),
});
export type IndentListQuery = z.output<typeof indentListQuerySchema>;

export const indentLineInputSchema = z.object({
  costCodeId: z.uuid('Choose a cost code.').nullable(),
  description: z.string().trim().min(1, 'Enter the material.').max(INDENT_DESCRIPTION_MAX),
  unit: z.string().trim().min(1, 'Enter the unit.').max(INDENT_UNIT_MAX),
  quantity: quantityText,
  /** Paise, estimated; null while not yet known (a draft may hold lines without a rate). */
  rate: rateText.nullable(),
  remarks: nullableText(INDENT_REMARKS_MAX).optional(),
});
export type IndentLineInput = z.output<typeof indentLineInputSchema>;

export const createIndentRequestSchema = z.object({
  projectId: z.uuid('Choose a project.'),
  blockId: z.uuid('Choose a block.').nullable().optional(),
  requiredBy: isoDate,
  priority: indentPrioritySchema.default('normal'),
  purpose: nullableText(INDENT_PURPOSE_MAX).optional(),
  lines: z.array(indentLineInputSchema).max(INDENT_MAX_LINES).optional(),
});
export type CreateIndentRequest = z.output<typeof createIndentRequestSchema>;

export const updateIndentRequestSchema = z.object({
  blockId: z.uuid('Choose a block.').nullable().optional(),
  requiredBy: isoDate.optional(),
  priority: indentPrioritySchema.optional(),
  purpose: nullableText(INDENT_PURPOSE_MAX).optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateIndentRequest = z.output<typeof updateIndentRequestSchema>;

export const addIndentLinesRequestSchema = z.object({
  lines: z
    .array(indentLineInputSchema)
    .min(1, 'Add at least one line.')
    .max(INDENT_MAX_LINES, `Add at most ${INDENT_MAX_LINES} lines.`),
  expectedUpdatedAt: z.iso.datetime(),
});
export type AddIndentLinesRequest = z.output<typeof addIndentLinesRequestSchema>;

export const updateIndentLineRequestSchema = z.object({
  costCodeId: z.uuid('Choose a cost code.').nullable().optional(),
  description: z
    .string()
    .trim()
    .min(1, 'Enter the material.')
    .max(INDENT_DESCRIPTION_MAX)
    .optional(),
  unit: z.string().trim().min(1, 'Enter the unit.').max(INDENT_UNIT_MAX).optional(),
  quantity: quantityText.optional(),
  rate: rateText.nullable().optional(),
  remarks: nullableText(INDENT_REMARKS_MAX).optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateIndentLineRequest = z.output<typeof updateIndentLineRequestSchema>;

export const indentExpectedUpdatedAtSchema = z.object({ expectedUpdatedAt: z.iso.datetime() });

export const submitIndentRequestSchema = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  /** Required when the budget check finds the indent over budget. */
  overBudgetReason: z.string().trim().max(INDENT_REASON_MAX).optional(),
});
export type SubmitIndentRequest = z.output<typeof submitIndentRequestSchema>;

export const approveIndentRequestSchema = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  note: z.string().trim().max(INDENT_REASON_MAX).optional(),
});
export type ApproveIndentRequest = z.output<typeof approveIndentRequestSchema>;

/** Return to draft, reject or cancel: always with the reason. */
export const indentReasonRequestSchema = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  reason: z.string().trim().min(1, 'Give the reason.').max(INDENT_REASON_MAX),
});
export type IndentReasonRequest = z.output<typeof indentReasonRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Answers (money as paise strings)

export const indentSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectCode: z.string(),
  projectName: z.string(),
  /** Given at first submission; null for a draft never submitted. */
  number: z.string().nullable(),
  status: indentStatusSchema,
  priority: indentPrioritySchema,
  requiredBy: z.string(),
  purpose: z.string().nullable(),
  blockId: z.string().nullable(),
  blockName: z.string().nullable(),
  /** Paise. */
  total: z.string(),
  lineCount: z.number().int(),
  /** The budget check at submission (null while a draft). */
  overBudget: z.boolean().nullable(),
  /** The date the approval limits are read for (set at submission). */
  indentDate: z.string().nullable(),
  createdById: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  submittedByName: z.string().nullable(),
  submittedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  /** Who rejected or cancelled it, and when. */
  closedByName: z.string().nullable(),
  closedAt: z.string().nullable(),
  /** The reason given for the last return, rejection or cancellation. */
  reason: z.string().nullable(),
  /** Roles that give the next approval (submitted only). */
  nextRoleNames: z.array(z.string()),
  updatedAt: z.string(),
});
export type IndentSummary = z.infer<typeof indentSummarySchema>;

export const indentLineViewSchema = z.object({
  id: z.string(),
  position: z.number().int(),
  description: z.string(),
  unit: z.string(),
  quantity: z.string(),
  rate: z.string().nullable(),
  amount: z.string().nullable(),
  costCodeId: z.string().nullable(),
  costCode: z.string().nullable(),
  costCodeName: z.string().nullable(),
  remarks: z.string().nullable(),
  /** Phase 12: quantity ordered on live purchase orders (approved or cancelled indents; else 0). */
  ordered: z.string(),
});
export type IndentLineView = z.infer<typeof indentLineViewSchema>;

export const indentBudgetRowViewSchema = z.object({
  costCodeId: z.string(),
  code: z.string().nullable(),
  name: z.string().nullable(),
  /** Paise; null when the person may not see budget amounts (no estimates view). */
  budget: z.string().nullable(),
  committed: z.string().nullable(),
  thisIndent: z.string(),
  remaining: z.string().nullable(),
  status: z.enum(['within', 'over', 'no_budget']),
});
export type IndentBudgetRowView = z.infer<typeof indentBudgetRowViewSchema>;

export const indentBudgetViewSchema = z.object({
  hasBaseline: z.boolean(),
  overBudget: z.boolean(),
  /** Whether budget amounts are shown (estimates view on the project). */
  amountsVisible: z.boolean(),
  rows: z.array(indentBudgetRowViewSchema),
});
export type IndentBudgetView = z.infer<typeof indentBudgetViewSchema>;

export const indentApprovalViewSchema = z.object({
  /** The indent total and the amount the route was worked out for (higher when over budget). */
  amount: z.string(),
  routeAmount: z.string(),
  /** The route goes to the top approver because the indent is over budget. */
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
  /** Whether they may return or reject it (an approver at the current step). */
  mayDecide: z.boolean(),
  refusal: z.string().nullable(),
});
export type IndentApprovalView = z.infer<typeof indentApprovalViewSchema>;

export const indentDetailSchema = indentSummarySchema.extend({
  lines: z.array(indentLineViewSchema),
  /** The budget check now (live), for drafts and submitted indents; at submission otherwise. */
  budget: indentBudgetViewSchema,
  /** The budget check as it stood when submitted (null while a draft never submitted). */
  budgetAtSubmit: indentBudgetViewSchema.nullable(),
  overBudgetReason: z.string().nullable(),
  /** The over-budget rule in force now (what a submit would do). */
  overBudgetRule: overBudgetRuleSchema,
  submitProblems: z.array(z.string()),
  approval: indentApprovalViewSchema.nullable(),
  /** What the person asking may do now (the API checks again on every request). */
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    withdraw: z.boolean(),
    delete: z.boolean(),
    cancel: z.boolean(),
    export: z.boolean(),
  }),
});
export type IndentDetail = z.infer<typeof indentDetailSchema>;

/** A change to lines: all the lines and the indent's new updatedAt and total. */
export interface IndentLineChangeResult {
  lines: IndentLineView[];
  indentUpdatedAt: string;
  total: string;
}
