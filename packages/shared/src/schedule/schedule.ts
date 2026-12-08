import { z } from 'zod';
import { addDays, daysBetween, formatDate, isValidIsoDate, type IsoDate } from '../dates/dates.js';

/**
 * Schedule and completion tracking (Phase 9). Each project keeps a simple ordered list of TASKS
 * (a planned start and finish) and MILESTONES (one key date). There are no links between tasks:
 * the brief asks for a simple schedule, not a critical-path planner.
 *
 * Every task carries three sets of dates:
 * - PLANNED start and finish: the plan. Once a BASELINE is set (proposed by a senior planner or
 *   project manager, approved by the Director) the planned dates of the tasks in it are fixed
 *   (the database refuses a change); only a new baseline moves them.
 * - FORECAST finish: today's best estimate of when it will finish. A forecast later than the
 *   planned finish needs a DELAY REASON from the company's list (a setting).
 * - ACTUAL start and finish, recorded with progress (percent complete) once the project has
 *   started. A finished task is 100% and its forecast is its actual finish.
 *
 * The project's PLANNED COMPLETION is its estimated completion in the project master (Phase 5);
 * its FORECAST COMPLETION is the latest finish (actual or forecast) of its tasks. ALERTS are
 * worked out on every read from the dates, today's date in India and two settings (how many days
 * ahead a milestone is "due soon", and after how many days without progress a task is "stale").
 */

export const SCHEDULE_ERROR_CODES = {
  taskNotFound: 'SCHEDULE_TASK_NOT_FOUND',
  locked: 'SCHEDULE_LOCKED',
  plannedLocked: 'SCHEDULE_PLANNED_DATES_LOCKED',
  stale: 'SCHEDULE_CHANGED_SINCE_READ',
  progressRefused: 'SCHEDULE_PROGRESS_REFUSED',
  deleteRefused: 'SCHEDULE_DELETE_REFUSED',
  baselineRefused: 'SCHEDULE_BASELINE_REFUSED',
  proposalNotFound: 'SCHEDULE_PROPOSAL_NOT_FOUND',
  tooManyTasks: 'SCHEDULE_TOO_MANY_TASKS',
} as const;

export const SCHEDULE_MAX_TASKS = 500;
export const SCHEDULE_NAME_MAX = 200;
export const SCHEDULE_NOTES_MAX = 1000;
export const SCHEDULE_REASON_MAX = 500;
export const DELAY_REASON_MAX = 60;

export const SCHEDULE_TASK_KINDS = ['task', 'milestone'] as const;
export const scheduleTaskKindSchema = z.enum(SCHEDULE_TASK_KINDS);
export type ScheduleTaskKind = z.infer<typeof scheduleTaskKindSchema>;
export const SCHEDULE_TASK_KIND_LABELS: Record<ScheduleTaskKind, string> = {
  task: 'Task',
  milestone: 'Milestone',
};

export const TASK_STATES = ['not_started', 'in_progress', 'done'] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const TASK_STATE_LABELS: Record<TaskState, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  done: 'Done',
};

// ---------------------------------------------------------------------------------------------
// Settings (Admin > Settings > Schedule)

export const DEFAULT_DELAY_REASONS = [
  'Client decision or change',
  'Drawings or design not ready',
  'Material not delivered',
  'Labour shortage',
  'Rain or weather',
  'Statutory approval pending',
  'Payment delay',
  'Subcontractor delay',
  'Site condition',
  'Other',
] as const;
export const DEFAULT_DUE_SOON_DAYS = 7;
export const DEFAULT_STALE_DAYS = 14;
export const ALERT_DAYS_MIN = 1;
export const ALERT_DAYS_MAX = 90;

const alertDays = (what: string) =>
  z
    .number()
    .int('Use a whole number of days.')
    .min(ALERT_DAYS_MIN, `${what}: use at least ${ALERT_DAYS_MIN} day.`)
    .max(ALERT_DAYS_MAX, `${what}: use at most ${ALERT_DAYS_MAX} days.`);

export const delayReasonSchema = z
  .string()
  .trim()
  .min(1, 'Enter the reason.')
  .max(DELAY_REASON_MAX, `Use at most ${DELAY_REASON_MAX} characters.`);

export const scheduleSettingsSchema = z.object({
  delayReasons: z
    .array(delayReasonSchema)
    .min(1, 'Keep at least one delay reason.')
    .max(30, 'Use at most 30 delay reasons.')
    .refine(
      (list) => new Set(list.map((n) => n.toLowerCase())).size === list.length,
      'Each delay reason needs its own name.',
    ),
  /** A milestone due within this many days shows a "due soon" alert. */
  dueSoonDays: alertDays('Due soon'),
  /** A task in progress with no progress recorded for more than this many days is flagged. */
  staleDays: alertDays('No update'),
});
export type ScheduleSettings = z.infer<typeof scheduleSettingsSchema>;

export const DEFAULT_SCHEDULE_SETTINGS: ScheduleSettings = {
  delayReasons: [...DEFAULT_DELAY_REASONS],
  dueSoonDays: DEFAULT_DUE_SOON_DAYS,
  staleDays: DEFAULT_STALE_DAYS,
};

export const scheduleSettingsViewSchema = scheduleSettingsSchema.extend({
  updatedAt: z.string().nullable(),
  updatedByName: z.string().nullable(),
});
export type ScheduleSettingsView = z.infer<typeof scheduleSettingsViewSchema>;

// ---------------------------------------------------------------------------------------------
// Rules

/** The dates and progress of one task, as the rules need them. */
export interface TaskDates {
  kind: ScheduleTaskKind;
  plannedStart: IsoDate;
  plannedFinish: IsoDate;
  forecastFinish: IsoDate;
  actualStart: IsoDate | null;
  actualFinish: IsoDate | null;
  percentComplete: number;
}

export function taskState(
  t: Pick<TaskDates, 'actualStart' | 'actualFinish' | 'percentComplete'>,
): TaskState {
  if (t.actualFinish !== null) return 'done';
  if (t.actualStart !== null || t.percentComplete > 0) return 'in_progress';
  return 'not_started';
}

/** When it finished, or is now expected to finish. */
export const finishOf = (t: Pick<TaskDates, 'actualFinish' | 'forecastFinish'>): IsoDate =>
  t.actualFinish ?? t.forecastFinish;

/** Days late (positive) or early (negative) against the planned finish. */
export const taskDelayDays = (
  t: Pick<TaskDates, 'plannedFinish' | 'actualFinish' | 'forecastFinish'>,
): number => daysBetween(t.plannedFinish, finishOf(t));

/** Planned length in calendar days, counting both ends (a milestone is 0: it has no length). */
export const plannedDurationDays = (
  t: Pick<TaskDates, 'kind' | 'plannedStart' | 'plannedFinish'>,
): number => (t.kind === 'milestone' ? 0 : daysBetween(t.plannedStart, t.plannedFinish) + 1);

export interface ScheduleCompletion {
  /** The latest planned finish of the tasks. */
  scheduleFinish: IsoDate | null;
  /** The latest finish (actual or forecast) of the tasks. */
  forecastCompletion: IsoDate | null;
  /** Forecast completion against the planned completion (or the schedule's planned finish). */
  delayDays: number | null;
  /** Progress weighted by planned length, rounded down (100 only when everything is done). */
  progressPercent: number;
  taskCount: number;
  doneCount: number;
}

const latest = (dates: IsoDate[]): IsoDate | null =>
  dates.length === 0 ? null : dates.reduce((a, b) => (b > a ? b : a));

/**
 * The project's completion picture. Progress weights each task by its planned length in days;
 * milestones have no length and count only when the schedule has nothing but milestones
 * (then it is the share of milestones reached).
 */
export function scheduleCompletion(
  tasks: readonly TaskDates[],
  plannedCompletion: IsoDate | null,
): ScheduleCompletion {
  const scheduleFinish = latest(tasks.map((t) => t.plannedFinish));
  const forecastCompletion = latest(tasks.map(finishOf));
  const against = plannedCompletion ?? scheduleFinish;
  const doneCount = tasks.filter((t) => t.actualFinish !== null).length;
  let progressPercent = 0;
  const weighted = tasks.filter((t) => t.kind === 'task');
  if (weighted.length > 0) {
    const totalWeight = weighted.reduce((s, t) => s + plannedDurationDays(t), 0);
    const done = weighted.reduce((s, t) => s + plannedDurationDays(t) * t.percentComplete, 0);
    progressPercent = Math.floor(done / totalWeight);
  } else if (tasks.length > 0) {
    progressPercent = Math.floor((doneCount * 100) / tasks.length);
  }
  if (progressPercent === 100 && doneCount < tasks.length) progressPercent = 99;
  return {
    scheduleFinish,
    forecastCompletion,
    delayDays: forecastCompletion && against ? daysBetween(against, forecastCompletion) : null,
    progressPercent,
    taskCount: tasks.length,
    doneCount,
  };
}

// --- Alerts

export const SCHEDULE_ALERT_KINDS = [
  'overdue',
  'late_start',
  'slipped',
  'due_soon',
  'no_update',
  'completion_late',
  'no_baseline',
  'baseline_pending',
] as const;
export type ScheduleAlertKind = (typeof SCHEDULE_ALERT_KINDS)[number];
export type AlertSeverity = 'danger' | 'warning' | 'info';
export const ALERT_SEVERITY: Record<ScheduleAlertKind, AlertSeverity> = {
  overdue: 'danger',
  completion_late: 'danger',
  late_start: 'warning',
  slipped: 'warning',
  no_update: 'warning',
  due_soon: 'info',
  no_baseline: 'info',
  baseline_pending: 'info',
};
export const SCHEDULE_ALERT_LABELS: Record<ScheduleAlertKind, string> = {
  overdue: 'Overdue',
  late_start: 'Not started',
  slipped: 'Running late',
  due_soon: 'Due soon',
  no_update: 'No update',
  completion_late: 'Completion late',
  no_baseline: 'No baseline',
  baseline_pending: 'Baseline waiting',
};

export const scheduleAlertSchema = z.object({
  kind: z.enum(SCHEDULE_ALERT_KINDS),
  severity: z.enum(['danger', 'warning', 'info']),
  /** Null for alerts about the whole project. */
  taskId: z.string().nullable(),
  message: z.string(),
});
export type ScheduleAlert = z.infer<typeof scheduleAlertSchema>;

const dayWord = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * Alerts for one task on a given day (India). Done tasks raise none. A task whose forecast
 * finish has passed is OVERDUE (that replaces the late-start and running-late alerts).
 */
export function taskAlerts(
  t: TaskDates & { id: string; delayReason?: string | null; lastProgressOn?: IsoDate | null },
  today: IsoDate,
  settings: Pick<ScheduleSettings, 'dueSoonDays' | 'staleDays'>,
): ScheduleAlert[] {
  const state = taskState(t);
  if (state === 'done') return [];
  const out: ScheduleAlert[] = [];
  const add = (kind: ScheduleAlertKind, message: string) =>
    out.push({ kind, severity: ALERT_SEVERITY[kind], taskId: t.id, message });
  const pastDue = daysBetween(t.forecastFinish, today);
  if (pastDue > 0) {
    add(
      'overdue',
      `Was due on ${formatDate(t.forecastFinish)} (${dayWord(pastDue)} ago) and is not done. Record progress or a new forecast.`,
    );
  } else {
    if (t.kind === 'task' && state === 'not_started' && t.plannedStart < today) {
      add('late_start', `Planned to start on ${formatDate(t.plannedStart)}; not started yet.`);
    }
    const late = taskDelayDays(t);
    if (late > 0) {
      add(
        'slipped',
        `Forecast ${dayWord(late)} after the planned finish${t.delayReason ? ` (${t.delayReason})` : ''}.`,
      );
    }
    const ahead = daysBetween(today, t.forecastFinish);
    if (t.kind === 'milestone' && ahead <= settings.dueSoonDays) {
      add(
        'due_soon',
        ahead === 0
          ? 'Due today.'
          : `Due in ${dayWord(ahead)}, on ${formatDate(t.forecastFinish)}.`,
      );
    }
  }
  if (state === 'in_progress' && t.lastProgressOn) {
    const quiet = daysBetween(t.lastProgressOn, today);
    if (quiet > settings.staleDays) add('no_update', `No progress recorded for ${dayWord(quiet)}.`);
  }
  return out;
}

/** Alerts about the whole project. */
export function projectScheduleAlerts(input: {
  completion: ScheduleCompletion;
  plannedCompletion: IsoDate | null;
  projectStarted: boolean;
  projectCompleted: boolean;
  hasBaseline: boolean;
  /** A proposed baseline waiting for the Director (Q11). */
  baselinePending?: boolean;
}): ScheduleAlert[] {
  const out: ScheduleAlert[] = [];
  if (input.projectCompleted) return out;
  const { forecastCompletion } = input.completion;
  if (
    forecastCompletion &&
    input.plannedCompletion &&
    forecastCompletion > input.plannedCompletion
  ) {
    const late = daysBetween(input.plannedCompletion, forecastCompletion);
    out.push({
      kind: 'completion_late',
      severity: ALERT_SEVERITY.completion_late,
      taskId: null,
      message: `Forecast completion ${formatDate(forecastCompletion)} is ${dayWord(late)} after the planned completion ${formatDate(input.plannedCompletion)}.`,
    });
  }
  if (input.projectStarted && !input.hasBaseline && input.completion.taskCount > 0) {
    out.push({
      kind: 'no_baseline',
      severity: ALERT_SEVERITY.no_baseline,
      taskId: null,
      message: 'The project has started but its schedule has no baseline yet.',
    });
  }
  if (input.baselinePending) {
    out.push({
      kind: 'baseline_pending',
      severity: ALERT_SEVERITY.baseline_pending,
      taskId: null,
      message: 'A proposed baseline is waiting for the Director’s approval.',
    });
  }
  return out;
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = { danger: 0, warning: 1, info: 2 };
export const compareAlerts = (a: ScheduleAlert, b: ScheduleAlert): number =>
  SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];

export function countAlerts(alerts: readonly ScheduleAlert[]): Record<AlertSeverity, number> {
  const out = { danger: 0, warning: 0, info: 0 };
  for (const a of alerts) out[a.severity] += 1;
  return out;
}

// --- Planned dates

/** Problems with planned dates (a milestone has one date: start = finish). */
export function plannedDateProblems(
  kind: ScheduleTaskKind,
  start: IsoDate,
  finish: IsoDate,
): string[] {
  if (kind === 'milestone' && start !== finish) return ['A milestone has one date.'];
  if (finish < start)
    return ['plannedFinish: The planned finish cannot be before the planned start.'];
  return [];
}

/**
 * The forecast after the planned finish moves (only before the task is in a baseline). An
 * on-time or early forecast follows the new planned finish; a late forecast stays where it is.
 * Returns the forecast and whether the delay reason still applies.
 */
export function forecastAfterPlannedChange(
  t: Pick<TaskDates, 'plannedFinish' | 'forecastFinish' | 'actualFinish'>,
  newPlannedFinish: IsoDate,
): { forecastFinish: IsoDate; late: boolean } {
  if (t.actualFinish !== null)
    return { forecastFinish: t.actualFinish, late: t.actualFinish > newPlannedFinish };
  const forecastFinish = t.forecastFinish <= t.plannedFinish ? newPlannedFinish : t.forecastFinish;
  return { forecastFinish, late: forecastFinish > newPlannedFinish };
}

/**
 * A task's planned dates under a new baseline: an unfinished task's planned finish becomes its
 * forecast; a task not yet started moves its planned start by the same number of days (never past
 * the new finish). Finished tasks keep their dates, so their delay stays on record.
 */
export function rebaselinedDates(t: TaskDates): { plannedStart: IsoDate; plannedFinish: IsoDate } {
  if (t.actualFinish !== null)
    return { plannedStart: t.plannedStart, plannedFinish: t.plannedFinish };
  const plannedFinish = t.forecastFinish;
  if (t.kind === 'milestone') return { plannedStart: plannedFinish, plannedFinish };
  let plannedStart = t.plannedStart;
  if (t.actualStart === null)
    plannedStart = addDays(t.plannedStart, daysBetween(t.plannedFinish, plannedFinish));
  if (plannedStart > plannedFinish) plannedStart = plannedFinish;
  return { plannedStart, plannedFinish };
}

// --- Progress

export interface ProgressState {
  percentComplete: number;
  actualStart: IsoDate | null;
  actualFinish: IsoDate | null;
  forecastFinish: IsoDate;
  delayReason: string | null;
  delayNote: string | null;
}

export interface ProgressContext {
  today: IsoDate;
  /** The project's actual start (null while it has not started). */
  projectActualStart: IsoDate | null;
  /** The company's delay reasons (a setting). */
  delayReasons: readonly string[];
}

/**
 * Applies a progress update to a task and lists everything wrong with the result. Fields left
 * out keep their value. A milestone is reached (100%) or not (0%) and has one actual date.
 */
export function applyProgress(
  task: TaskDates & { delayReason: string | null; delayNote: string | null },
  change: RecordProgressRequest,
  ctx: ProgressContext,
): { next: ProgressState; problems: string[] } {
  const problems: string[] = [];
  const has = <K extends keyof RecordProgressRequest>(k: K) => change[k] !== undefined;
  const next: ProgressState = {
    percentComplete: change.percentComplete ?? task.percentComplete,
    actualStart: has('actualStart') ? (change.actualStart ?? null) : task.actualStart,
    actualFinish: has('actualFinish') ? (change.actualFinish ?? null) : task.actualFinish,
    forecastFinish: change.forecastFinish ?? task.forecastFinish,
    delayReason: task.delayReason,
    delayNote: task.delayNote,
  };

  if (task.kind === 'milestone') {
    next.actualStart = next.actualFinish;
    next.percentComplete = next.actualFinish ? 100 : 0;
    if (change.percentComplete !== undefined && change.percentComplete !== next.percentComplete) {
      problems.push('A milestone is reached or not: enter the date it was reached.');
    }
  } else {
    if (next.actualFinish !== null && change.percentComplete === undefined)
      next.percentComplete = 100;
    if (next.actualFinish !== null && next.percentComplete < 100) {
      problems.push('A finished task is 100% done; clear the actual finish to reopen it.');
    }
    if (
      task.actualFinish !== null &&
      next.actualFinish === null &&
      change.percentComplete === undefined
    ) {
      problems.push('percentComplete: Enter the percent complete (below 100) to reopen the task.');
    } else if (next.actualFinish === null && next.percentComplete === 100) {
      problems.push('actualFinish: Enter the actual finish date to mark it 100% done.');
    }
    if (next.actualStart === null && (next.percentComplete > 0 || next.actualFinish !== null)) {
      problems.push('actualStart: Enter the actual start date.');
    }
  }

  const { today } = ctx;
  if (next.actualStart && next.actualStart > today)
    problems.push('actualStart: The actual start cannot be in the future.');
  if (next.actualFinish && next.actualFinish > today)
    problems.push('actualFinish: The actual finish cannot be in the future.');
  if (next.actualStart && next.actualFinish && next.actualFinish < next.actualStart) {
    problems.push('actualFinish: The actual finish cannot be before the actual start.');
  }
  // A milestone (say, the contract signed) can be reached before the work starts.
  const startedNow =
    task.kind === 'task' && next.actualStart !== null && next.actualStart !== task.actualStart;
  if (startedNow && ctx.projectActualStart === null) {
    problems.push('Record progress once the Director has started the project.');
  } else if (
    startedNow &&
    next.actualStart &&
    ctx.projectActualStart &&
    next.actualStart < ctx.projectActualStart
  ) {
    problems.push(
      `actualStart: The project started on ${formatDate(ctx.projectActualStart)}; the task cannot start before it.`,
    );
  }

  if (next.actualFinish !== null) next.forecastFinish = next.actualFinish;
  else if (next.forecastFinish < today) {
    problems.push('forecastFinish: The forecast finish has passed; enter a new forecast.');
  }

  const finish = next.actualFinish ?? next.forecastFinish;
  if (finish > task.plannedFinish) {
    const finishMoved = finish !== finishOf(task);
    const given = change.delayReason ?? null;
    if (given !== null) {
      if (given !== task.delayReason && !ctx.delayReasons.includes(given)) {
        problems.push('delayReason: Choose a delay reason from the list.');
      }
      next.delayReason = given;
      if (has('delayNote')) next.delayNote = change.delayNote ?? null;
    } else if (finishMoved || task.delayReason === null) {
      problems.push(
        'delayReason: The task will finish after its planned finish; choose the delay reason.',
      );
    } else if (has('delayNote')) {
      next.delayNote = change.delayNote ?? null;
    }
  } else {
    next.delayReason = null;
    next.delayNote = null;
  }

  if (task.actualFinish !== null && next.actualFinish === null && !change.note) {
    problems.push('note: Say why the finished task is reopened.');
  }
  const same =
    next.percentComplete === task.percentComplete &&
    next.actualStart === task.actualStart &&
    next.actualFinish === task.actualFinish &&
    next.forecastFinish === task.forecastFinish &&
    next.delayReason === task.delayReason &&
    next.delayNote === task.delayNote;
  if (same && problems.length === 0 && !change.note) problems.push('Nothing changed.');
  return { next, problems };
}

// ---------------------------------------------------------------------------------------------
// Requests

const isoDate = z.string().refine(isValidIsoDate, 'Use a valid date (YYYY-MM-DD).');
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const scheduleQuerySchema = z.object({ projectId: z.uuid('Choose a project.') });
export const scheduleAlertsQuerySchema = z.object({ projectId: z.uuid().optional() });

export const createScheduleTaskRequestSchema = z
  .object({
    projectId: z.uuid('Choose a project.'),
    kind: scheduleTaskKindSchema,
    name: z.string().trim().min(1, 'Enter the name.').max(SCHEDULE_NAME_MAX),
    blockId: z.uuid().nullable().optional(),
    /** Left out for a milestone (it has one date: the planned finish). */
    plannedStart: isoDate.optional(),
    plannedFinish: isoDate,
    notes: nullableText(SCHEDULE_NOTES_MAX).optional(),
  })
  .refine((v) => v.kind === 'milestone' || v.plannedStart !== undefined, {
    message: 'Enter the planned start.',
    path: ['plannedStart'],
  })
  .refine((v) => v.kind === 'milestone' || !v.plannedStart || v.plannedFinish >= v.plannedStart, {
    message: 'The planned finish cannot be before the planned start.',
    path: ['plannedFinish'],
  });
export type CreateScheduleTaskRequest = z.output<typeof createScheduleTaskRequestSchema>;

export const updateScheduleTaskRequestSchema = z.object({
  name: z.string().trim().min(1, 'Enter the name.').max(SCHEDULE_NAME_MAX).optional(),
  blockId: z.uuid().nullable().optional(),
  notes: nullableText(SCHEDULE_NOTES_MAX).optional(),
  plannedStart: isoDate.optional(),
  plannedFinish: isoDate.optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateScheduleTaskRequest = z.output<typeof updateScheduleTaskRequestSchema>;

export const recordProgressRequestSchema = z.object({
  percentComplete: z
    .number()
    .int('Use a whole percent.')
    .min(0, 'Use 0 to 100.')
    .max(100, 'Use 0 to 100.')
    .optional(),
  actualStart: isoDate.nullable().optional(),
  actualFinish: isoDate.nullable().optional(),
  forecastFinish: isoDate.optional(),
  delayReason: delayReasonSchema.nullable().optional(),
  delayNote: nullableText(SCHEDULE_REASON_MAX).optional(),
  /** A remark kept with this update in the task's history. */
  note: nullableText(SCHEDULE_REASON_MAX).optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
});
export type RecordProgressRequest = z.output<typeof recordProgressRequestSchema>;

export const recordProgressBodySchema = recordProgressRequestSchema.extend({
  expectedUpdatedAt: z.iso.datetime(),
});

export const moveScheduleTaskRequestSchema = z.object({ direction: z.enum(['up', 'down']) });
export type MoveScheduleTaskRequest = z.output<typeof moveScheduleTaskRequestSchema>;

/**
 * Baselines (Q11, 08-12-2026): a senior planner or project manager PROPOSES a baseline
 * (`schedule_baseline` create); the Director APPROVES it (`schedule` approve), which sets it on
 * the schedule as it stands then. The proposer cannot approve their own proposal.
 */
export const proposeBaselineRequestSchema = z.object({
  projectId: z.uuid('Choose a project.'),
  /** Required for every baseline after the first. */
  reason: nullableText(SCHEDULE_REASON_MAX).optional(),
  /** The baseline number the screen showed (0 when none), so two people cannot both propose one. */
  expectedBaselineVersion: z.number().int().min(0),
});
export type ProposeBaselineRequest = z.output<typeof proposeBaselineRequestSchema>;

export const approveBaselineRequestSchema = z.object({
  note: nullableText(SCHEDULE_REASON_MAX).optional(),
});
export type ApproveBaselineRequest = z.output<typeof approveBaselineRequestSchema>;

export const rejectBaselineRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Say why it is sent back.').max(SCHEDULE_REASON_MAX),
});
export type RejectBaselineRequest = z.output<typeof rejectBaselineRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Answers

export const scheduleTaskViewSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  position: z.number().int(),
  kind: scheduleTaskKindSchema,
  name: z.string(),
  notes: z.string().nullable(),
  blockId: z.string().nullable(),
  blockCode: z.string().nullable(),
  plannedStart: z.string(),
  plannedFinish: z.string(),
  forecastFinish: z.string(),
  actualStart: z.string().nullable(),
  actualFinish: z.string().nullable(),
  percentComplete: z.number().int(),
  state: z.enum(TASK_STATES),
  /** Days late (positive) or early (negative) against the planned finish. */
  delayDays: z.number().int(),
  delayReason: z.string().nullable(),
  delayNote: z.string().nullable(),
  /** The baseline the planned dates belong to; null while they can still change. */
  baselineVersion: z.number().int().nullable(),
  /** The last progress update (an instant). */
  lastProgressAt: z.string().nullable(),
  updateCount: z.number().int(),
  alerts: z.array(scheduleAlertSchema),
  updatedAt: z.string(),
});
export type ScheduleTaskView = z.infer<typeof scheduleTaskViewSchema>;

export const scheduleBaselineViewSchema = z.object({
  version: z.number().int(),
  reason: z.string().nullable(),
  /** The Director who approved it. */
  setByName: z.string(),
  setAt: z.string(),
  /** Who proposed it (null for baselines set before proposals existed). */
  proposedByName: z.string().nullable(),
  taskCount: z.number().int(),
  /** The schedule's planned finish under this baseline. */
  scheduleFinish: z.string().nullable(),
});
export type ScheduleBaselineView = z.infer<typeof scheduleBaselineViewSchema>;

export const scheduleCompletionSchema = z.object({
  scheduleFinish: z.string().nullable(),
  forecastCompletion: z.string().nullable(),
  delayDays: z.number().int().nullable(),
  progressPercent: z.number().int(),
  taskCount: z.number().int(),
  doneCount: z.number().int(),
});

export const scheduleViewSchema = z.object({
  project: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    status: z.string(),
    estimatedStart: z.string().nullable(),
    /** The planned completion (project master). */
    estimatedCompletion: z.string().nullable(),
    actualStart: z.string().nullable(),
    actualCompletion: z.string().nullable(),
  }),
  completion: scheduleCompletionSchema,
  /** The current baseline, and every baseline set so far (newest first). */
  baseline: scheduleBaselineViewSchema.nullable(),
  baselines: z.array(scheduleBaselineViewSchema),
  /** A proposed baseline waiting for the Director, with what the person asking may do. */
  pendingBaseline: z
    .object({
      id: z.string(),
      /** The number it will get when approved. */
      version: z.number().int(),
      reason: z.string().nullable(),
      proposedByName: z.string(),
      proposedAt: z.string(),
      mayApprove: z.boolean(),
      mayWithdraw: z.boolean(),
      /** Why the person asking cannot approve it (their own proposal), when they hold approve. */
      refusal: z.string().nullable(),
    })
    .nullable(),
  /** The last proposal the Director sent back, while no newer one exists. */
  lastRejection: z
    .object({
      reason: z.string(),
      decidedByName: z.string(),
      decidedAt: z.string(),
      proposedByName: z.string(),
    })
    .nullable(),
  tasks: z.array(scheduleTaskViewSchema),
  /** Every alert: the project's first, then by task order. */
  alerts: z.array(scheduleAlertSchema),
  /** Today in India, the date the alerts were worked out for. */
  today: z.string(),
  delayReasons: z.array(z.string()),
  /** Completed projects are frozen. */
  locked: z.boolean(),
});
export type ScheduleView = z.infer<typeof scheduleViewSchema>;

export const scheduleUpdateViewSchema = z.object({
  id: z.string(),
  kind: z.enum(['progress', 'baseline']),
  at: z.string(),
  byName: z.string(),
  percentBefore: z.number().int(),
  percentAfter: z.number().int(),
  forecastBefore: z.string(),
  forecastAfter: z.string(),
  plannedFinishBefore: z.string(),
  plannedFinishAfter: z.string(),
  actualStart: z.string().nullable(),
  actualFinish: z.string().nullable(),
  delayReason: z.string().nullable(),
  delayNote: z.string().nullable(),
  note: z.string().nullable(),
});
export type ScheduleUpdateView = z.infer<typeof scheduleUpdateViewSchema>;

export const scheduleSummaryRowSchema = z.object({
  projectId: z.string(),
  code: z.string(),
  name: z.string(),
  status: z.string(),
  plannedCompletion: z.string().nullable(),
  forecastCompletion: z.string().nullable(),
  delayDays: z.number().int().nullable(),
  progressPercent: z.number().int(),
  taskCount: z.number().int(),
  doneCount: z.number().int(),
  baselineVersion: z.number().int().nullable(),
  alerts: z.object({ danger: z.number().int(), warning: z.number().int(), info: z.number().int() }),
});
export type ScheduleSummaryRow = z.infer<typeof scheduleSummaryRowSchema>;

export const scheduleAlertRowSchema = scheduleAlertSchema.extend({
  projectId: z.string(),
  projectCode: z.string(),
  projectName: z.string(),
  taskName: z.string().nullable(),
});
export type ScheduleAlertRow = z.infer<typeof scheduleAlertRowSchema>;
