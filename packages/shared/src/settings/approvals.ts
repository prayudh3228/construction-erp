import { z } from 'zod';
import { type ModuleKey } from '../access/modules.js';
import { type IsoDate, isValidIsoDate } from '../dates/dates.js';
import { type Paise, formatINR, fromPaiseString } from '../money/money.js';

/**
 * Approval-limit rules engine (Phase 4, used by indents, POs, bills, payments, journals and the
 * other approvable documents of later phases).
 *
 * A POLICY for one kind of document is an ordered list of LEVELS, each a role and the largest
 * amount that level may approve ("up to"); the last level has no limit. Policies are dated
 * settings: a new version starts on its effective date and the older one keeps applying to
 * documents dated before it.
 *
 * Two modes:
 *   single  One approval is enough, by the first level whose limit covers the amount, or any
 *           level above it (a higher authority may approve smaller amounts).
 *   chain   Every level up to and including the first one whose limit covers the amount
 *           approves, in order; each step needs that level's role exactly.
 *
 * Always: one person approves at most once per document; the person who raised the document
 * may not approve it unless the policy allows self-approval. The approver's role must also hold
 * the module's `approve` permission (checked by the API).
 */

export interface ApprovalSubjectInfo {
  key: string;
  label: string;
  /** The module whose `approve` permission approvers need. */
  module: ModuleKey;
  phase: number;
}

export const APPROVAL_SUBJECTS: readonly ApprovalSubjectInfo[] = [
  { key: 'indent', label: 'Indents', module: 'indents', phase: 10 },
  { key: 'purchase_order', label: 'Purchase orders', module: 'purchase_orders', phase: 12 },
  { key: 'hire_agreement', label: 'Hire agreements', module: 'hire', phase: 15 },
  { key: 'vendor_bill', label: 'Vendor bills', module: 'bills_payments', phase: 16 },
  { key: 'payment', label: 'Payments', module: 'bills_payments', phase: 16 },
  { key: 'journal', label: 'Manual journals', module: 'journals', phase: 17 },
  { key: 'site_fund_voucher', label: 'Site fund vouchers', module: 'site_funds', phase: 21 },
  { key: 'work_order', label: 'Labour work orders', module: 'labour_contractors', phase: 25 },
  { key: 'estimate', label: 'Estimates', module: 'estimates', phase: 8 },
];

export const APPROVAL_SUBJECT_KEYS = APPROVAL_SUBJECTS.map((s) => s.key);

export function getApprovalSubject(key: string): ApprovalSubjectInfo | undefined {
  return APPROVAL_SUBJECTS.find((s) => s.key === key);
}

export const APPROVAL_MODES = ['single', 'chain'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

export interface ApprovalLevel {
  roleKey: string;
  /** Largest amount this level may approve, inclusive; null = no limit (the last level only). */
  upTo: Paise | null;
}

export interface ApprovalPolicy {
  mode: ApprovalMode;
  levels: readonly ApprovalLevel[];
  /** The person who raised a document may approve it themselves. Off by default. */
  selfApproval: boolean;
}

export const MAX_APPROVAL_LEVELS = 8;

/** Everything wrong with a policy, in words. Empty when it can be saved. */
export function approvalPolicyProblems(policy: ApprovalPolicy): string[] {
  const problems: string[] = [];
  const { levels } = policy;
  if (levels.length === 0) return ['Add at least one approval level.'];
  if (levels.length > MAX_APPROVAL_LEVELS) {
    problems.push(`At most ${MAX_APPROVAL_LEVELS} levels.`);
  }
  const roles = levels.map((l) => l.roleKey);
  if (new Set(roles).size !== roles.length) problems.push('Each role can appear only once.');
  levels.forEach((level, i) => {
    const last = i === levels.length - 1;
    if (last && level.upTo !== null) {
      problems.push('The last level must have no limit, so every amount has an approver.');
    }
    if (!last && level.upTo === null) {
      problems.push(`Level ${i + 1} has no limit, so the levels after it would never be used.`);
    }
    if (level.upTo !== null && level.upTo <= 0n) {
      problems.push(`Level ${i + 1}: the limit must be more than zero.`);
    }
    const prev = levels[i - 1];
    if (prev && prev.upTo !== null && level.upTo !== null && level.upTo <= prev.upTo) {
      problems.push(`Level ${i + 1}: each limit must be higher than the one before.`);
    }
  });
  return problems;
}

export interface ApprovalStep {
  /** Roles that may give this approval (single mode: several; chain mode: one). */
  roleKeys: string[];
}

/** The approvals a document of this amount needs, in order. */
export function approvalRoute(policy: ApprovalPolicy, amount: Paise): ApprovalStep[] {
  if (amount < 0n) throw new RangeError('An amount to approve cannot be negative.');
  const index = policy.levels.findIndex((l) => l.upTo === null || amount <= l.upTo);
  if (index < 0) throw new RangeError('No level covers this amount (the policy is invalid).');
  if (policy.mode === 'single') {
    return [{ roleKeys: policy.levels.slice(index).map((l) => l.roleKey) }];
  }
  return policy.levels.slice(0, index + 1).map((l) => ({ roleKeys: [l.roleKey] }));
}

export interface GivenApproval {
  userId: string;
  roleKey: string;
}

export interface ApprovalContext {
  /** Who raised the document. */
  makerUserId: string;
  /** Approvals already given, in order. */
  approvals: readonly GivenApproval[];
}

export type ApprovalState =
  | { status: 'approved'; steps: ApprovalStep[] }
  | { status: 'pending'; steps: ApprovalStep[]; stepIndex: number; roleKeys: string[] };

/** Where a document stands: fully approved, or which step (and roles) comes next. */
export function approvalState(
  policy: ApprovalPolicy,
  amount: Paise,
  ctx: ApprovalContext,
): ApprovalState {
  const steps = approvalRoute(policy, amount);
  const done = Math.min(ctx.approvals.length, steps.length);
  if (done >= steps.length) return { status: 'approved', steps };
  return { status: 'pending', steps, stepIndex: done, roleKeys: steps[done]!.roleKeys };
}

export const APPROVAL_REFUSALS = {
  alreadyApproved: 'This document is already fully approved.',
  notYourLevel: 'Your role cannot give this approval for this amount.',
  ownDocument: 'You raised this document, so someone else must approve it.',
  approvedBefore:
    'You have already approved this document; the next approval must be someone else.',
} as const;
export type ApprovalRefusal = keyof typeof APPROVAL_REFUSALS;

/** Whether this person may give the next approval now; null when they may. */
export function approvalRefusal(
  policy: ApprovalPolicy,
  amount: Paise,
  ctx: ApprovalContext,
  approver: GivenApproval,
): ApprovalRefusal | null {
  const state = approvalState(policy, amount, ctx);
  if (state.status === 'approved') return 'alreadyApproved';
  if (!policy.selfApproval && approver.userId === ctx.makerUserId) return 'ownDocument';
  if (ctx.approvals.some((a) => a.userId === approver.userId)) return 'approvedBefore';
  if (!state.roleKeys.includes(approver.roleKey)) return 'notYourLevel';
  return null;
}

/** The dated version that applies on a date: the latest starting on or before it. */
export function versionOn<T extends { effectiveFrom: IsoDate }>(
  versions: readonly T[],
  date: IsoDate,
): T | undefined {
  let best: T | undefined;
  for (const v of versions) {
    if (v.effectiveFrom <= date && (!best || v.effectiveFrom > best.effectiveFrom)) best = v;
  }
  return best;
}

/** A level in words for screens and the audit log: "Finance up to ₹2,00,000". */
export function describeLevel(level: { roleName: string; upTo: Paise | null }): string {
  return level.upTo === null
    ? `${level.roleName}, any amount`
    : `${level.roleName} up to ${formatINR(level.upTo, { decimals: level.upTo % 100n === 0n ? 0 : 2 })}`;
}

// ---- API shapes ----

const paiseString = z
  .string()
  .regex(/^\d{1,15}$/, 'Enter the amount in paise as a whole number.')
  .transform((v) => fromPaiseString(v));

const isoDate = z.string().refine(isValidIsoDate, 'Enter a valid date (YYYY-MM-DD).');

export const approvalLevelInputSchema = z.object({
  roleKey: z.string().trim().min(1, 'Choose a role.').max(40),
  /** Paise as a string; null for the last level. */
  upTo: paiseString.nullable(),
});

export const approvalPolicyInputSchema = z.object({
  mode: z.enum(APPROVAL_MODES),
  selfApproval: z.boolean().default(false),
  levels: z
    .array(approvalLevelInputSchema)
    .min(1, 'Add at least one approval level.')
    .max(MAX_APPROVAL_LEVELS),
  note: z.string().trim().max(400).default(''),
});

export const createApprovalVersionRequestSchema = approvalPolicyInputSchema.extend({
  subject: z.string().trim().max(40),
  effectiveFrom: isoDate,
  /** Your password: approval limits decide who may approve money. */
  password: z.string().min(1, 'Enter your password.').max(1024),
});
export type CreateApprovalVersionRequest = z.input<typeof createApprovalVersionRequestSchema>;

export const updateApprovalVersionRequestSchema = approvalPolicyInputSchema.extend({
  effectiveFrom: isoDate,
  password: z.string().min(1, 'Enter your password.').max(1024),
});
export type UpdateApprovalVersionRequest = z.input<typeof updateApprovalVersionRequestSchema>;

export const deleteApprovalVersionRequestSchema = z.object({
  password: z.string().min(1, 'Enter your password.').max(1024),
});

export const approvalCheckRequestSchema = z.object({
  subject: z.string().trim().max(40),
  amount: paiseString,
  date: isoDate,
});
export type ApprovalCheckRequest = z.input<typeof approvalCheckRequestSchema>;

/** A level as the API sends it (money as paise strings). */
export interface ApprovalLevelView {
  roleKey: string;
  roleName: string;
  upTo: string | null;
}

export interface ApprovalVersionView {
  id: string;
  subject: string;
  effectiveFrom: IsoDate;
  mode: ApprovalMode;
  selfApproval: boolean;
  levels: ApprovalLevelView[];
  note: string;
  /** Can still be changed or deleted (starts today or later). */
  editable: boolean;
  /** Applies today. */
  current: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

/** GET /api/admin/approval-rules: every subject with its versions, newest first. */
export interface ApprovalSubjectView {
  key: string;
  label: string;
  module: ModuleKey;
  phase: number;
  /** Roles that hold `approve` on the module and can be chosen for a level. */
  approverRoles: { key: string; name: string }[];
  versions: ApprovalVersionView[];
}

/** POST /api/admin/approval-rules/check */
export interface ApprovalCheckResponse {
  subject: string;
  amount: string;
  versionId: string;
  effectiveFrom: IsoDate;
  mode: ApprovalMode;
  steps: { roleKeys: string[]; roleNames: string[] }[];
}

export const APPROVAL_ERROR_CODES = {
  subjectNotFound: 'APPROVAL_SUBJECT_NOT_FOUND',
  versionNotFound: 'APPROVAL_VERSION_NOT_FOUND',
  invalidPolicy: 'APPROVAL_POLICY_INVALID',
  versionLocked: 'APPROVAL_VERSION_LOCKED',
  dateTaken: 'APPROVAL_VERSION_DATE_TAKEN',
  noVersion: 'APPROVAL_NO_VERSION',
  lastVersion: 'APPROVAL_LAST_VERSION',
  refused: 'APPROVAL_REFUSED',
} as const;

/**
 * Starting approval limits, inserted by the Phase 4 migration as the version effective from
 * DEFAULT_APPROVAL_EFFECTIVE_FROM. DEMO DEFAULTS built from the default permission table (only
 * roles holding `approve` on the module): verify with the company before go-live (Q6).
 */
export const DEFAULT_APPROVAL_EFFECTIVE_FROM: IsoDate = '2026-04-01';
export const DEFAULT_APPROVAL_NOTE =
  'Starting limits (demo defaults): verify with the company before go-live.';

const rupeesToPaise = (r: number) => (BigInt(r) * 100n) as Paise;

export const DEFAULT_APPROVAL_POLICIES: Record<string, ApprovalPolicy> = {
  indent: {
    mode: 'single',
    selfApproval: false,
    levels: [
      // Q12 (Prayudh, 08-12-2026): senior planners and project managers approve indents too.
      { roleKey: 'planning', upTo: rupeesToPaise(5_00_000) },
      { roleKey: 'senior_planner', upTo: rupeesToPaise(10_00_000) },
      { roleKey: 'project_manager', upTo: rupeesToPaise(25_00_000) },
      { roleKey: 'director', upTo: null },
    ],
  },
  purchase_order: {
    mode: 'single',
    selfApproval: false,
    levels: [{ roleKey: 'purchase', upTo: null }],
  },
  hire_agreement: {
    mode: 'single',
    selfApproval: false,
    levels: [
      { roleKey: 'stores', upTo: rupeesToPaise(5_00_000) },
      { roleKey: 'director', upTo: null },
    ],
  },
  vendor_bill: {
    mode: 'single',
    selfApproval: false,
    levels: [
      { roleKey: 'finance', upTo: rupeesToPaise(10_00_000) },
      { roleKey: 'director', upTo: null },
    ],
  },
  payment: {
    mode: 'chain',
    selfApproval: false,
    levels: [
      { roleKey: 'finance', upTo: rupeesToPaise(2_00_000) },
      { roleKey: 'director', upTo: null },
    ],
  },
  journal: {
    mode: 'single',
    selfApproval: false,
    levels: [
      { roleKey: 'finance', upTo: rupeesToPaise(1_00_000) },
      { roleKey: 'director', upTo: null },
    ],
  },
  site_fund_voucher: {
    mode: 'single',
    selfApproval: false,
    levels: [
      { roleKey: 'finance', upTo: rupeesToPaise(50_000) },
      { roleKey: 'director', upTo: null },
    ],
  },
  work_order: {
    mode: 'single',
    selfApproval: false,
    levels: [{ roleKey: 'director', upTo: null }],
  },
  estimate: { mode: 'single', selfApproval: false, levels: [{ roleKey: 'director', upTo: null }] },
};
