import { z } from 'zod';
import { type Paise, ZERO } from '../money/money.js';
import { COST_CODE_MAX_LEVELS, describeCostCodes } from '../projects/cost-codes.js';
import { estimateSummarySchema } from './estimates.js';

/**
 * Budget baseline (Phase 8): the project's approved estimate, added up by cost code. A heading
 * code shows the total of every code below it, so the budget reads like the cost-code tree.
 * Comparing with an earlier baseline shows the change per code (new minus old).
 */

export interface BudgetCodeRow {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  active: boolean;
}

export interface BudgetNode {
  costCodeId: string;
  code: string;
  name: string;
  level: number;
  /** Has codes below it in the list (its amount includes theirs). */
  heading: boolean;
  /** Booked to this code itself. */
  own: Paise;
  /** Own plus every code below it. */
  amount: Paise;
  /** The same for the baseline compared with (null when not comparing). */
  compareAmount: Paise | null;
  /** amount - compareAmount (null when not comparing). */
  change: Paise | null;
}

/**
 * The budget tree: every code with an amount (in either baseline) and the headings above it, in
 * code order. `codes` must hold the standard list and the project's own codes; amounts for codes
 * not in it are ignored (they cannot happen: lines reference codes with RESTRICT).
 */
export function budgetTree(
  codes: readonly BudgetCodeRow[],
  amounts: ReadonlyMap<string, Paise>,
  compare?: ReadonlyMap<string, Paise>,
): BudgetNode[] {
  const described = describeCostCodes(codes);
  const byId = new Map(described.map((c) => [c.id, c]));
  const total = new Map<string, Paise>();
  const compareTotal = new Map<string, Paise>();
  const shown = new Set<string>();
  const addUp = (source: ReadonlyMap<string, Paise>, into: Map<string, Paise>) => {
    for (const [id, amount] of source) {
      let cur = byId.get(id);
      let guard = 0;
      while (cur && guard++ <= COST_CODE_MAX_LEVELS) {
        into.set(cur.id, ((into.get(cur.id) ?? ZERO) + amount) as Paise);
        shown.add(cur.id);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
    }
  };
  addUp(amounts, total);
  if (compare) addUp(compare, compareTotal);
  return described
    .filter((c) => shown.has(c.id))
    .map((c) => {
      const amount = total.get(c.id) ?? ZERO;
      const compareAmount = compare ? (compareTotal.get(c.id) ?? ZERO) : null;
      return {
        costCodeId: c.id,
        code: c.code,
        name: c.name,
        level: c.level,
        heading: c.hasChildren,
        own: amounts.get(c.id) ?? ZERO,
        amount,
        compareAmount,
        change: compareAmount === null ? null : ((amount - compareAmount) as Paise),
      };
    });
}

/** Line amounts added up per cost code (lines without a code or rate add nothing). */
export function amountsByCostCode(
  lines: readonly { costCodeId: string | null; amount: Paise | null }[],
): Map<string, Paise> {
  const out = new Map<string, Paise>();
  for (const l of lines) {
    if (l.costCodeId === null || l.amount === null) continue;
    out.set(l.costCodeId, ((out.get(l.costCodeId) ?? ZERO) + l.amount) as Paise);
  }
  return out;
}

// ---- API shapes ----

export const budgetQuerySchema = z.object({
  projectId: z.uuid('Choose a project.'),
  /** An earlier approved version of this project to compare with. */
  compareTo: z.uuid().optional(),
});
export type BudgetQuery = z.output<typeof budgetQuerySchema>;

export const budgetRowSchema = z.object({
  costCodeId: z.string(),
  code: z.string(),
  name: z.string(),
  level: z.number().int(),
  heading: z.boolean(),
  own: z.string(),
  amount: z.string(),
  compareAmount: z.string().nullable(),
  change: z.string().nullable(),
});
export type BudgetRow = z.infer<typeof budgetRowSchema>;

export const budgetViewSchema = z.object({
  projectId: z.string(),
  /** The approved estimate that is the baseline; null when none is approved yet. */
  baseline: estimateSummarySchema.nullable(),
  compareTo: estimateSummarySchema.nullable(),
  total: z.string(),
  compareTotal: z.string().nullable(),
  rows: z.array(budgetRowSchema),
  /** Every approved version (current and superseded), newest first, for comparing. */
  history: z.array(estimateSummarySchema),
  /** The draft or submitted version, if any. */
  pending: estimateSummarySchema.nullable(),
});
export type BudgetView = z.infer<typeof budgetViewSchema>;

/** Planning > All projects: one line per visible project. */
export const budgetSummaryRowSchema = z.object({
  projectId: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(['contract', 'development']),
  status: z.enum(['planned', 'active', 'on_hold', 'completed']),
  baselineVersion: z.number().int().nullable(),
  baselineTotal: z.string().nullable(),
  approvedAt: z.string().nullable(),
  pendingVersion: z.number().int().nullable(),
  pendingStatus: z.enum(['draft', 'submitted']).nullable(),
  pendingTotal: z.string().nullable(),
});
export type BudgetSummaryRow = z.infer<typeof budgetSummaryRowSchema>;
