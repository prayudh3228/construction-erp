import { z } from 'zod';
import { isValidIsoDate } from '../dates/dates.js';
import { projectCodeSchema, projectTypeSchema } from '../projects/projects.js';
import { INDIAN_STATES } from '../settings/company.js';

/**
 * Project intake (Phase 7): a new piece of work is written down before it becomes a project.
 * Someone records the enquiry (a tender, a client's request, land the company may develop),
 * attaches the papers that came with it, and a person with the documents APPROVE permission
 * (the Director by default) decides: take it up or decline it. An approved intake is turned into
 * a planned project in the project master, once; its papers move into that project's folders.
 *
 *   open --approve--> approved --convert--> converted (final, points at the project)
 *   open --decline--> declined --reopen--> open
 *   approved --reopen--> open (the decision is taken back before conversion)
 */

export const INTAKE_ERROR_CODES = {
  notFound: 'INTAKE_NOT_FOUND',
  stale: 'INTAKE_CHANGED_SINCE_READ',
  decisionRefused: 'INTAKE_DECISION_REFUSED',
  convertRefused: 'INTAKE_CONVERT_REFUSED',
  locked: 'INTAKE_LOCKED',
  deleteRefused: 'INTAKE_DELETE_REFUSED',
  clientNotUsable: 'INTAKE_CLIENT_NOT_USABLE',
} as const;

export const INTAKE_STATUSES = ['open', 'approved', 'declined', 'converted'] as const;
export const intakeStatusSchema = z.enum(INTAKE_STATUSES);
export type IntakeStatus = z.infer<typeof intakeStatusSchema>;

export const INTAKE_STATUS_LABELS: Record<IntakeStatus, string> = {
  open: 'Open',
  approved: 'Approved',
  declined: 'Declined',
  converted: 'Made a project',
};

/** Where the work came from. */
export const INTAKE_SOURCES = [
  'tender',
  'client_enquiry',
  'referral',
  'repeat_client',
  'own_land',
  'joint_development',
  'other',
] as const;
export const intakeSourceSchema = z.enum(INTAKE_SOURCES);
export type IntakeSource = z.infer<typeof intakeSourceSchema>;

export const INTAKE_SOURCE_LABELS: Record<IntakeSource, string> = {
  tender: 'Tender',
  client_enquiry: 'Client enquiry',
  referral: 'Referral',
  repeat_client: 'Repeat client',
  own_land: 'Own land (development)',
  joint_development: 'Joint development',
  other: 'Other',
};

export const INTAKE_DECISIONS = ['approve', 'decline', 'reopen'] as const;
export type IntakeDecision = (typeof INTAKE_DECISIONS)[number];

/** Which decisions each status allows. */
export const INTAKE_DECISION_FROM: Record<IntakeDecision, readonly IntakeStatus[]> = {
  approve: ['open'],
  decline: ['open'],
  reopen: ['approved', 'declined'],
};

export const INTAKE_DECISION_LABELS: Record<IntakeDecision, string> = {
  approve: 'Approve',
  decline: 'Decline',
  reopen: 'Reopen',
};

/** The status a decision leads to. */
export const INTAKE_DECISION_TO: Record<IntakeDecision, IntakeStatus> = {
  approve: 'approved',
  decline: 'declined',
  reopen: 'open',
};

/** Decline and reopen need a reason (it goes onto the intake and into the audit log). */
export function intakeDecisionNeedsNote(decision: IntakeDecision): boolean {
  return decision !== 'approve';
}

/** Why a decision is refused, or null. Shared by the API and the web. */
export function intakeDecisionProblem(
  status: IntakeStatus,
  decision: IntakeDecision,
  note: string | null | undefined,
): string | null {
  if (status === 'converted') return 'This intake is already a project, so it cannot change.';
  if (!INTAKE_DECISION_FROM[decision].includes(status)) {
    return `An intake that is ${INTAKE_STATUS_LABELS[status].toLowerCase()} cannot be ${
      decision === 'approve' ? 'approved' : decision === 'decline' ? 'declined' : 'reopened'
    }.`;
  }
  if (intakeDecisionNeedsNote(decision) && !note?.trim()) return 'Write down the reason.';
  return null;
}

/** Only an open intake can be edited; the decision is taken on what was written. */
export function intakeEditable(status: IntakeStatus): boolean {
  return status === 'open';
}

const isoDate = z.string().refine(isValidIsoDate, 'Use a valid date (YYYY-MM-DD).');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer.`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const STATE_CODES = INDIAN_STATES.map((s) => s.code) as unknown as readonly [string, ...string[]];

/** A rupee amount as paise (integer string), zero or more; at most ₹99,99,99,99,999.99. */
export const paiseAmountSchema = z
  .string()
  .regex(/^\d{1,15}$/, 'Use an amount in paise (whole number, no sign).');

const intakeFieldsSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Enter a short name for the work.')
    .max(120, 'Use 120 characters or fewer.'),
  type: projectTypeSchema,
  source: intakeSourceSchema,
  /** The day the enquiry or tender arrived (India date). */
  receivedOn: isoDate,
  /** Tender submission or reply due date, if any. */
  dueOn: isoDate.nullable().optional(),
  city: z.string().trim().min(1, 'Enter the city.').max(60, 'Use 60 characters or fewer.'),
  stateCode: z.enum(STATE_CODES, { error: 'Choose a state.' }).nullable().optional(),
  siteAddress: optionalText(300),
  clientName: optionalText(120),
  /** An active debtor party (Phase 6), when the client is already in the party master. */
  clientPartyId: z.uuid('Choose a client from the party master.').nullable().optional(),
  contactPerson: optionalText(80),
  contactPhone: optionalText(30),
  /**
   * The size of the work as the client or the tender states it (paise). Not the company's own
   * price: bid rates and margins are tender pricing (Phase 8).
   */
  estimatedValue: paiseAmountSchema.nullable().optional(),
  estimatedStart: isoDate.nullable().optional(),
  estimatedCompletion: isoDate.nullable().optional(),
  /** Scope of work, in a few lines. */
  scope: optionalText(2000),
});

function datesInOrder(
  v: {
    receivedOn?: string;
    dueOn?: string | null;
    estimatedStart?: string | null;
    estimatedCompletion?: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (v.estimatedStart && v.estimatedCompletion && v.estimatedCompletion < v.estimatedStart) {
    ctx.addIssue({
      code: 'custom',
      path: ['estimatedCompletion'],
      message: 'The completion date is before the start date.',
    });
  }
  if (v.receivedOn && v.dueOn && v.dueOn < v.receivedOn) {
    ctx.addIssue({
      code: 'custom',
      path: ['dueOn'],
      message: 'The due date is before the day it was received.',
    });
  }
}

export const createIntakeRequestSchema = intakeFieldsSchema.superRefine(datesInOrder);
export type CreateIntakeRequest = z.output<typeof createIntakeRequestSchema>;
export type CreateIntakeInput = z.input<typeof createIntakeRequestSchema>;

export const updateIntakeRequestSchema = intakeFieldsSchema
  .partial()
  .extend({ expectedUpdatedAt: z.iso.datetime() })
  .superRefine(datesInOrder);
export type UpdateIntakeRequest = z.output<typeof updateIntakeRequestSchema>;
export type UpdateIntakeInput = z.input<typeof updateIntakeRequestSchema>;

export const intakeDecisionRequestSchema = z.object({
  decision: z.enum(INTAKE_DECISIONS),
  note: optionalText(500),
  expectedUpdatedAt: z.iso.datetime(),
});
export type IntakeDecisionRequest = z.output<typeof intakeDecisionRequestSchema>;

/**
 * Turning an approved intake into a project: the project code (fixed for good) and, optionally,
 * a different project name. Everything else comes from the intake.
 */
export const convertIntakeRequestSchema = z.object({
  code: projectCodeSchema,
  name: z.string().trim().min(1, 'Enter the project name.').max(120).optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type ConvertIntakeRequest = z.output<typeof convertIntakeRequestSchema>;
export type ConvertIntakeInput = z.input<typeof convertIntakeRequestSchema>;

export const intakeQuerySchema = z.object({
  status: intakeStatusSchema.optional(),
});

export const intakeDetailSchema = z.object({
  id: z.string(),
  number: z.string(),
  title: z.string(),
  type: projectTypeSchema,
  source: intakeSourceSchema,
  status: intakeStatusSchema,
  receivedOn: z.string(),
  dueOn: z.string().nullable(),
  city: z.string(),
  stateCode: z.string().nullable(),
  siteAddress: z.string().nullable(),
  clientName: z.string().nullable(),
  clientPartyId: z.string().nullable(),
  clientPartyName: z.string().nullable(),
  contactPerson: z.string().nullable(),
  contactPhone: z.string().nullable(),
  estimatedValue: z.string().nullable(),
  estimatedStart: z.string().nullable(),
  estimatedCompletion: z.string().nullable(),
  scope: z.string().nullable(),
  decisionNote: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decidedByName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectCode: z.string().nullable(),
  /** Papers attached to the intake (they move to the project on conversion). */
  documentCount: z.number().int(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type IntakeDetail = z.infer<typeof intakeDetailSchema>;

/** The client as the intake shows it: the party master name, else the typed name. */
export function intakeClientLabel(i: {
  clientPartyName: string | null;
  clientName: string | null;
}): string {
  return i.clientPartyName ?? i.clientName ?? '';
}
