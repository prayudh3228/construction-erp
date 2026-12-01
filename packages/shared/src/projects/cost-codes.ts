import { z } from 'zod';

/**
 * Cost codes (Phase 5): a company-wide standard list, plus extra codes per project (A4).
 *
 * Codes are dotted: "03" is a heading, "03.02" sits under it, "03.02.01" under that, up to four
 * levels (A81). A code with codes under it is a heading; later phases book records only against
 * codes with nothing under them ("leaf" codes) that are active, and whose headings are active.
 * A project may add codes under a standard heading or under its own codes, never the other way
 * round, and a project code can never repeat a standard code.
 */

export const COST_CODE_ERROR_CODES = {
  notFound: 'COST_CODE_NOT_FOUND',
  codeTaken: 'COST_CODE_TAKEN',
  badParent: 'COST_CODE_BAD_PARENT',
  hasChildren: 'COST_CODE_HAS_CHILDREN',
  inUse: 'COST_CODE_IN_USE',
} as const;

export const COST_CODE_MAX_LEVELS = 4;
export const COST_CODE_SEGMENT_PATTERN = /^[A-Z0-9]{1,6}$/;
export const COST_CODE_PATTERN = /^[A-Z0-9]{1,6}(\.[A-Z0-9]{1,6}){0,3}$/;

export const costCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        COST_CODE_PATTERN,
        'Use up to four parts of 1 to 6 capital letters or digits, joined by dots (like 03.02).',
      ),
  );

/** How deep a code sits: "03" is 1, "03.02" is 2. */
export function costCodeLevel(code: string): number {
  return code.split('.').length;
}

/** The heading a code must sit under ("03.02.01" -> "03.02"), or null for a top-level code. */
export function costCodeParentCode(code: string): string | null {
  const i = code.lastIndexOf('.');
  return i < 0 ? null : code.slice(0, i);
}

/**
 * Sort key so codes list in their natural order: "2" before "10", and every code straight after
 * its heading. Numeric parts compare as numbers, others as text.
 */
export function compareCostCodes(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer.`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const createCostCodeRequestSchema = z.object({
  /** Null or missing: a company standard code. */
  projectId: z.uuid({ error: 'Not a valid project.' }).nullable().optional(),
  code: costCodeSchema,
  name: z.string().trim().min(1, 'Enter the name.').max(120, 'Use 120 characters or fewer.'),
  description: optionalText(500),
  /** Unit of measure for quantities booked to it, like cum, sqm, kg, nos (optional). */
  unit: optionalText(12),
});
export type CreateCostCodeRequest = z.output<typeof createCostCodeRequestSchema>;
export type CreateCostCodeInput = z.input<typeof createCostCodeRequestSchema>;

/** The code itself and where it sits never change; delete and add again while it is unused. */
export const updateCostCodeRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the name.')
    .max(120, 'Use 120 characters or fewer.')
    .optional(),
  description: optionalText(500),
  unit: optionalText(12),
  active: z.boolean().optional(),
});
export type UpdateCostCodeRequest = z.output<typeof updateCostCodeRequestSchema>;
export type UpdateCostCodeInput = z.input<typeof updateCostCodeRequestSchema>;

export const costCodeViewSchema = z.object({
  id: z.string(),
  /** Null for a company standard code. */
  projectId: z.string().nullable(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  unit: z.string().nullable(),
  active: z.boolean(),
  parentId: z.string().nullable(),
  level: z.number().int(),
  /** Has codes under it (a heading). */
  hasChildren: z.boolean(),
  /** Active, a leaf, and every heading above it active: later phases book records to it. */
  usable: z.boolean(),
});
export type CostCodeView = z.infer<typeof costCodeViewSchema>;
export const costCodeListResponseSchema = z.array(costCodeViewSchema);

/** GET /api/cost-codes: the standard list, plus one project's own codes when `projectId` given. */
export const costCodeQuerySchema = z.object({
  projectId: z.uuid({ error: 'Not a valid project.' }).optional(),
  /** Only the project's own codes (no standard ones). Needs projectId. */
  own: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type CostCodeQuery = z.output<typeof costCodeQuerySchema>;

interface CodeRow {
  id: string;
  code: string;
  parentId: string | null;
  active: boolean;
}

/**
 * Work out `hasChildren`, `level` and `usable` for a list holding every code that can be a
 * heading of another in the list (the standard list plus at most one project's codes), and sort
 * it in code order.
 */
export function describeCostCodes<T extends CodeRow>(
  rows: readonly T[],
): (T & { level: number; hasChildren: boolean; usable: boolean })[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const parents = new Set(rows.map((r) => r.parentId).filter((p): p is string => p !== null));
  const activeChain = (r: T): boolean => {
    let cur: T | undefined = r;
    let guard = 0;
    while (cur && guard++ <= COST_CODE_MAX_LEVELS) {
      if (!cur.active) return false;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return true;
  };
  return [...rows]
    .sort((a, b) => compareCostCodes(a.code, b.code))
    .map((r) => {
      const hasChildren = parents.has(r.id);
      return {
        ...r,
        level: costCodeLevel(r.code),
        hasChildren,
        usable: !hasChildren && activeChain(r),
      };
    });
}
