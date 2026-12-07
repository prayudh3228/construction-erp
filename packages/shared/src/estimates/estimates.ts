import { z } from 'zod';
import { multiply, type Paise, sum } from '../money/money.js';
import {
  BOQ_AMOUNT_MAX_PAISE,
  BOQ_DESCRIPTION_MAX,
  BOQ_ITEM_REF_MAX,
  BOQ_UNIT_MAX,
} from '../documents/boq.js';

/**
 * Estimates (Phase 8). An estimate is the company's own COST estimate for a project, kept as
 * numbered versions (V1, V2, ...). Each line books a quantity at a cost rate to one cost code;
 * amount = quantity x rate, rounded half up to the paisa once per line, and the estimate total
 * adds the rounded line amounts.
 *
 * A version moves draft -> submitted -> approved. Submitting checks that every line has a usable
 * cost code and a rate, and fixes the estimate date (today in India) and amount; approval then
 * follows the dated approval limits for estimates (Phase 4 rules engine, Director only by
 * default). An approver may also return it to draft with a reason, and the person preparing it
 * may withdraw it. Once approved it is the project's BUDGET BASELINE and never changes (the
 * database refuses); the baseline it replaces becomes superseded. A new version starts blank,
 * from the project's approved BOQ (quantities and cost codes, without the tender rates) or as a
 * copy of an earlier version.
 *
 * Estimate rates are cost, not tender pricing: they are visible to anyone holding the estimates
 * VIEW permission on the project.
 */

export const ESTIMATE_ERROR_CODES = {
  notFound: 'ESTIMATE_NOT_FOUND',
  lineNotFound: 'ESTIMATE_LINE_NOT_FOUND',
  locked: 'ESTIMATE_LOCKED',
  stale: 'ESTIMATE_CHANGED_SINCE_READ',
  createRefused: 'ESTIMATE_CREATE_REFUSED',
  submitRefused: 'ESTIMATE_SUBMIT_REFUSED',
  approveRefused: 'ESTIMATE_APPROVE_REFUSED',
  tooManyLines: 'ESTIMATE_TOO_MANY_LINES',
} as const;

export const ESTIMATE_STATUSES = ['draft', 'submitted', 'approved', 'superseded'] as const;
export const estimateStatusSchema = z.enum(ESTIMATE_STATUSES);
export type EstimateStatus = z.infer<typeof estimateStatusSchema>;
export const ESTIMATE_STATUS_LABELS: Record<EstimateStatus, string> = {
  draft: 'Draft',
  submitted: 'Waiting for approval',
  approved: 'Current budget',
  superseded: 'Superseded',
};

export const ESTIMATE_SOURCES = ['blank', 'boq', 'estimate'] as const;
export type EstimateSource = (typeof ESTIMATE_SOURCES)[number];

export const ESTIMATE_MAX_LINES = 5000;
export const ESTIMATE_TITLE_MAX = 120;
export const ESTIMATE_NOTE_MAX = 1000;
export const ESTIMATE_REASON_MAX = 500;
export const ESTIMATE_DESCRIPTION_MAX = BOQ_DESCRIPTION_MAX;
export const ESTIMATE_ITEM_REF_MAX = BOQ_ITEM_REF_MAX;
export const ESTIMATE_UNIT_MAX = BOQ_UNIT_MAX;
/** Largest rate or line amount (₹1 lakh crore in paise); keeps every total inside bigint. */
export const ESTIMATE_AMOUNT_MAX_PAISE = BOQ_AMOUNT_MAX_PAISE;

export const estimateVersionLabel = (version: number): string => `V${version}`;

/** quantity (three decimals as text) x rate, rounded half up to the paisa. */
export function estimateLineAmount(quantity: string, rate: Paise): Paise {
  return multiply(rate, quantity);
}

/** The estimate total: the sum of the rounded line amounts (lines without a rate add nothing). */
export function estimateTotal(lines: readonly { amount: Paise | null }[]): Paise {
  return sum(lines.filter((l) => l.amount !== null).map((l) => l.amount as Paise));
}

export interface EstimateLineForCheck {
  position: number;
  itemRef: string | null;
  description: string;
  costCodeId: string | null;
  rate: Paise | null;
  amount: Paise | null;
}

/**
 * Everything that stops a draft from being submitted, in words. `codeState` says whether a cost
 * code can be booked to in this project ('usable'), is a heading or switched off ('not_usable')
 * or is not in the project's list at all (undefined).
 */
export function estimateSubmitProblems(
  lines: readonly EstimateLineForCheck[],
  codeState: (costCodeId: string) => 'usable' | 'not_usable' | undefined,
): string[] {
  if (lines.length === 0) return ['Add at least one line before submitting.'];
  const problems: string[] = [];
  const name = (l: EstimateLineForCheck) =>
    `Line ${l.position}${l.itemRef ? ` (${l.itemRef})` : ''}`;
  for (const l of lines) {
    if (l.costCodeId === null) problems.push(`${name(l)}: choose a cost code.`);
    else {
      const state = codeState(l.costCodeId);
      if (state === undefined) problems.push(`${name(l)}: the cost code is not in this project.`);
      else if (state === 'not_usable') {
        problems.push(
          `${name(l)}: the cost code is a heading or switched off; use a code under it.`,
        );
      }
    }
    if (l.rate === null) problems.push(`${name(l)}: enter the rate.`);
  }
  if (problems.length === 0 && estimateTotal(lines) <= 0n) {
    problems.push('The estimate total is zero; enter the rates.');
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Requests

const quantityText = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Use a quantity with at most three decimals.');
const rateText = z.string().regex(/^\d{1,15}$/, 'Use a rate in paise.');
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const estimateQuerySchema = z.object({ projectId: z.uuid('Choose a project.') });

export const createEstimateRequestSchema = z
  .object({
    projectId: z.uuid('Choose a project.'),
    title: z.string().trim().max(ESTIMATE_TITLE_MAX).optional(),
    /** blank, the project's approved BOQ, or a copy of an earlier version (sourceEstimateId). */
    source: z.enum(ESTIMATE_SOURCES),
    sourceEstimateId: z.uuid().optional(),
  })
  .refine((v) => (v.source === 'estimate') === (v.sourceEstimateId !== undefined), {
    message: 'Choose the version to copy.',
    path: ['sourceEstimateId'],
  });
export type CreateEstimateRequest = z.output<typeof createEstimateRequestSchema>;

export const updateEstimateRequestSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title.').max(ESTIMATE_TITLE_MAX).optional(),
  note: nullableText(ESTIMATE_NOTE_MAX).optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateEstimateRequest = z.output<typeof updateEstimateRequestSchema>;

export const estimateLineInputSchema = z.object({
  costCodeId: z.uuid('Choose a cost code.').nullable(),
  itemRef: nullableText(ESTIMATE_ITEM_REF_MAX).optional(),
  description: z.string().trim().min(1, 'Enter the description.').max(ESTIMATE_DESCRIPTION_MAX),
  unit: z.string().trim().min(1, 'Enter the unit.').max(ESTIMATE_UNIT_MAX),
  quantity: quantityText,
  /** Paise; null while not yet priced (a draft may hold unpriced lines). */
  rate: rateText.nullable(),
});
export type EstimateLineInput = z.output<typeof estimateLineInputSchema>;

export const addEstimateLinesRequestSchema = z.object({
  lines: z
    .array(estimateLineInputSchema)
    .min(1, 'Add at least one line.')
    .max(500, 'Add at most 500 lines at a time.'),
  expectedUpdatedAt: z.iso.datetime(),
});
export type AddEstimateLinesRequest = z.output<typeof addEstimateLinesRequestSchema>;

export const updateEstimateLineRequestSchema = z.object({
  costCodeId: z.uuid('Choose a cost code.').nullable().optional(),
  itemRef: nullableText(ESTIMATE_ITEM_REF_MAX).optional(),
  description: z
    .string()
    .trim()
    .min(1, 'Enter the description.')
    .max(ESTIMATE_DESCRIPTION_MAX)
    .optional(),
  unit: z.string().trim().min(1, 'Enter the unit.').max(ESTIMATE_UNIT_MAX).optional(),
  quantity: quantityText.optional(),
  rate: rateText.nullable().optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateEstimateLineRequest = z.output<typeof updateEstimateLineRequestSchema>;

export const expectedUpdatedAtSchema = z.object({ expectedUpdatedAt: z.iso.datetime() });

export const approveEstimateRequestSchema = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  note: z.string().trim().max(ESTIMATE_REASON_MAX).optional(),
});
export type ApproveEstimateRequest = z.output<typeof approveEstimateRequestSchema>;

export const returnEstimateRequestSchema = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  reason: z.string().trim().min(1, 'Say why it goes back.').max(ESTIMATE_REASON_MAX),
});
export type ReturnEstimateRequest = z.output<typeof returnEstimateRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Answers (money as paise strings)

export const estimateSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  version: z.number().int(),
  title: z.string(),
  status: estimateStatusSchema,
  note: z.string().nullable(),
  /** Paise: the sum of the line amounts. */
  total: z.string(),
  lineCount: z.number().int(),
  /** Where it started: "Blank", "BOQ R0", "Copy of V1". */
  sourceLabel: z.string(),
  /** Set when submitted (the date the approval limits are read for). */
  estimateDate: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  submittedByName: z.string().nullable(),
  submittedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  /** The reason given the last time it went back to draft. */
  returnReason: z.string().nullable(),
  updatedAt: z.string(),
});
export type EstimateSummary = z.infer<typeof estimateSummarySchema>;

export const estimateLineViewSchema = z.object({
  id: z.string(),
  position: z.number().int(),
  itemRef: z.string().nullable(),
  description: z.string(),
  unit: z.string(),
  /** Three decimals. */
  quantity: z.string(),
  rate: z.string().nullable(),
  amount: z.string().nullable(),
  costCodeId: z.string().nullable(),
  costCode: z.string().nullable(),
  costCodeName: z.string().nullable(),
});
export type EstimateLineView = z.infer<typeof estimateLineViewSchema>;

export const estimateApprovalViewSchema = z.object({
  /** The amount and date the route was worked out for (from submission). */
  amount: z.string(),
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
  /** Roles that give the next approval (empty once approved). */
  nextRoleNames: z.array(z.string()),
  /** Whether the person asking may give the next approval now, and if not, why. */
  mayApprove: z.boolean(),
  /** Whether they may send it back to draft (an approver at the current step). */
  mayReturn: z.boolean(),
  refusal: z.string().nullable(),
});
export type EstimateApprovalView = z.infer<typeof estimateApprovalViewSchema>;

export const estimateDetailSchema = estimateSummarySchema.extend({
  lines: z.array(estimateLineViewSchema),
  /** Per usable cost code booked: code, name and amount (paise), in code order. */
  byCostCode: z.array(
    z.object({
      costCodeId: z.string().nullable(),
      code: z.string().nullable(),
      name: z.string().nullable(),
      amount: z.string(),
      lines: z.number().int(),
    }),
  ),
  /** Problems that would stop a submit now (drafts only). */
  submitProblems: z.array(z.string()),
  /** Present once submitted (and kept after approval). */
  approval: estimateApprovalViewSchema.nullable(),
});
export type EstimateDetail = z.infer<typeof estimateDetailSchema>;

/** A change to one line: the line and the estimate's new updatedAt and total. */
export interface EstimateLineChangeResult {
  lines: EstimateLineView[];
  estimateUpdatedAt: string;
  total: string;
}
