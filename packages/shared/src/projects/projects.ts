import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';
import {
  PROJECT_STATUS_LABELS,
  type ProjectStatus,
  projectStatusSchema,
  type ProjectSummary,
} from '../navigation/project-scope.js';
import { INDIAN_STATES } from '../settings/company.js';

/**
 * Project master (Phase 5): the single source of truth every record points at (brief section 1).
 * Project -> Block (tower, wing or phase; optional) -> cost code (A3).
 */

export const PROJECT_ERROR_CODES = {
  notFound: 'PROJECT_NOT_FOUND',
  codeTaken: 'PROJECT_CODE_TAKEN',
  stale: 'PROJECT_CHANGED_SINCE_READ',
  typeLocked: 'PROJECT_TYPE_LOCKED',
  statusChangeRefused: 'PROJECT_STATUS_CHANGE_REFUSED',
  deleteRefused: 'PROJECT_DELETE_REFUSED',
  blockNotFound: 'BLOCK_NOT_FOUND',
  clientNotUsable: 'PROJECT_CLIENT_NOT_USABLE',
  blockCodeTaken: 'BLOCK_CODE_TAKEN',
  blockInUse: 'BLOCK_IN_USE',
} as const;

/**
 * Project codes go into document numbers ({PROJECT}), so they are short and plain: 2 to 12
 * capital letters, digits or hyphens, starting with a letter or digit (A75). They cannot be
 * changed once the project exists, because issued numbers carry them.
 */
export const PROJECT_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,11}$/;
export const PROJECT_CODE_MAX = 12;

export const projectCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        PROJECT_CODE_PATTERN,
        'Use 2 to 12 capital letters, digits or hyphens, starting with a letter or digit.',
      )
      .refine((v) => v !== 'ALL' && v !== 'COMPANY', 'This code is reserved.'),
  );

export const PROJECT_TYPES = ['contract', 'development'] as const;
export const projectTypeSchema = z.enum(PROJECT_TYPES);

/**
 * Status changes, all needing the projects APPROVE permission (A80). Starting a project, putting
 * it on hold, finishing it and reopening it are management decisions, so they are not ordinary
 * edits. Phase 32 adds the closure stages (practically complete, financially closed).
 */
export const PROJECT_STATUS_TRANSITIONS: Record<ProjectStatus, readonly ProjectStatus[]> = {
  planned: ['active', 'on_hold'],
  active: ['on_hold', 'completed'],
  on_hold: ['active', 'completed'],
  completed: ['active'],
};

/** Plain words for the button that makes each move. */
export function statusActionLabel(from: ProjectStatus, to: ProjectStatus): string {
  if (to === 'active') {
    if (from === 'planned') return 'Start project';
    if (from === 'completed') return 'Reopen project';
    return 'Resume work';
  }
  if (to === 'on_hold') return 'Put on hold';
  if (to === 'completed') return 'Mark completed';
  return `Change to ${PROJECT_STATUS_LABELS[to]}`;
}

/** Moves that need a reason written down (it goes into the audit log and onto the project). */
export function statusChangeNeedsReason(from: ProjectStatus, to: ProjectStatus): boolean {
  return to === 'on_hold' || (from === 'completed' && to === 'active');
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

/** Everything about a project except its code and type, as typed on the form. */
const projectFieldsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the project name.')
    .max(120, 'Use 120 characters or fewer.'),
  city: z.string().trim().min(1, 'Enter the city.').max(60, 'Use 60 characters or fewer.'),
  stateCode: z.enum(STATE_CODES, { error: 'Choose a state.' }).nullable().optional(),
  siteAddress: optionalText(300),
  /** Free text, for a client not (yet) in the party master. */
  clientName: optionalText(120),
  /** The client from the party master (Phase 6): an active debtor party. */
  clientPartyId: z.uuid('Choose a client from the party master.').nullable().optional(),
  description: optionalText(1000),
  estimatedStart: isoDate.nullable().optional(),
  estimatedCompletion: isoDate.nullable().optional(),
});

function datesInOrder(
  v: { estimatedStart?: IsoDate | null; estimatedCompletion?: IsoDate | null },
  ctx: z.RefinementCtx,
): void {
  if (v.estimatedStart && v.estimatedCompletion && v.estimatedCompletion < v.estimatedStart) {
    ctx.addIssue({
      code: 'custom',
      path: ['estimatedCompletion'],
      message: 'The completion date is before the start date.',
    });
  }
}

export const createProjectRequestSchema = projectFieldsSchema
  .extend({ code: projectCodeSchema, type: projectTypeSchema })
  .superRefine(datesInOrder);
export type CreateProjectRequest = z.output<typeof createProjectRequestSchema>;
export type CreateProjectInput = z.input<typeof createProjectRequestSchema>;

/**
 * An edit. `expectedUpdatedAt` is the `updatedAt` the editor saw: if someone else saved in the
 * meantime the API answers 409 PROJECT_CHANGED_SINCE_READ instead of overwriting their change.
 * The type can change only while the project is still planned; the code never changes.
 */
export const updateProjectRequestSchema = projectFieldsSchema
  .partial()
  .extend({ type: projectTypeSchema.optional(), expectedUpdatedAt: z.iso.datetime() })
  .superRefine(datesInOrder);
export type UpdateProjectRequest = z.output<typeof updateProjectRequestSchema>;
export type UpdateProjectInput = z.input<typeof updateProjectRequestSchema>;

export const changeProjectStatusRequestSchema = z.object({
  status: projectStatusSchema,
  /** The day it happened (India date); defaults to today. Not in the future. */
  date: isoDate.optional(),
  reason: optionalText(500),
  expectedUpdatedAt: z.iso.datetime(),
});
export type ChangeProjectStatusRequest = z.output<typeof changeProjectStatusRequestSchema>;
export type ChangeProjectStatusInput = z.input<typeof changeProjectStatusRequestSchema>;

/** Why a status change is refused, or null when it is allowed. Shared by the API and the web. */
export function statusChangeProblem(
  project: {
    status: ProjectStatus;
    estimatedStart: IsoDate | null;
    estimatedCompletion: IsoDate | null;
    actualStart: IsoDate | null;
  },
  change: { status: ProjectStatus; date: IsoDate; reason?: string | null | undefined },
  today: IsoDate,
): string | null {
  const { status: from } = project;
  const to = change.status;
  if (from === to) return `The project is already ${PROJECT_STATUS_LABELS[to].toLowerCase()}.`;
  if (!PROJECT_STATUS_TRANSITIONS[from].includes(to)) {
    return `A ${PROJECT_STATUS_LABELS[from].toLowerCase()} project cannot be changed to ${PROJECT_STATUS_LABELS[to].toLowerCase()}.`;
  }
  if (change.date > today) return 'The date cannot be in the future.';
  if (project.actualStart && change.date < project.actualStart) {
    return 'The date is before the day the project started.';
  }
  if (statusChangeNeedsReason(from, to) && !change.reason?.trim()) {
    return 'Write down the reason.';
  }
  if (to === 'active' && (!project.estimatedStart || !project.estimatedCompletion)) {
    return 'Enter the estimated start and completion dates before starting the project.';
  }
  if (to === 'completed' && !project.actualStart) {
    return 'The project never started, so it cannot be completed. Start it first.';
  }
  return null;
}

/** The full project as the project master shows it. */
export const projectDetailSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: projectTypeSchema,
  status: projectStatusSchema,
  city: z.string(),
  stateCode: z.string().nullable(),
  siteAddress: z.string().nullable(),
  clientName: z.string().nullable(),
  clientPartyId: z.string().nullable(),
  clientPartyName: z.string().nullable(),
  description: z.string().nullable(),
  estimatedStart: z.string().nullable(),
  estimatedCompletion: z.string().nullable(),
  actualStart: z.string().nullable(),
  actualCompletion: z.string().nullable(),
  statusNote: z.string().nullable(),
  statusChangedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  blockCount: z.number().int(),
  costCodeCount: z.number().int(),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;
export const projectListResponseSchema = z.array(projectDetailSchema);

export function projectSummaryOf(p: ProjectDetail): ProjectSummary {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    type: p.type,
    status: p.status,
    city: p.city,
    estimatedStart: p.estimatedStart,
    estimatedCompletion: p.estimatedCompletion,
  };
}

// ---------------------------------------------------------------------------------------------
// Blocks: towers, wings or phases inside a project (optional).

export const BLOCK_KINDS = ['tower', 'wing', 'phase', 'other'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
export const BLOCK_KIND_LABELS: Record<BlockKind, string> = {
  tower: 'Tower',
  wing: 'Wing',
  phase: 'Phase',
  other: 'Other',
};

export const BLOCK_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,7}$/;

const blockCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(BLOCK_CODE_PATTERN, 'Use 1 to 8 capital letters, digits or hyphens.'));

export const createBlockRequestSchema = z.object({
  code: blockCodeSchema,
  name: z.string().trim().min(1, 'Enter the name.').max(80, 'Use 80 characters or fewer.'),
  kind: z.enum(BLOCK_KINDS),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
export type CreateBlockRequest = z.output<typeof createBlockRequestSchema>;

export const updateBlockRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the name.')
    .max(80, 'Use 80 characters or fewer.')
    .optional(),
  kind: z.enum(BLOCK_KINDS).optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export type UpdateBlockRequest = z.output<typeof updateBlockRequestSchema>;

export const projectBlockSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(BLOCK_KINDS),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export type ProjectBlock = z.infer<typeof projectBlockSchema>;
export const projectBlocksResponseSchema = z.array(projectBlockSchema);
