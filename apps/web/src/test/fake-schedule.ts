import {
  SCHEDULE_ERROR_CODES,
  SCHEDULE_MAX_TASKS,
  DEFAULT_SCHEDULE_SETTINGS,
  type ApproveBaselineRequest,
  type CreateScheduleTaskRequest,
  type ProposeBaselineRequest,
  type RejectBaselineRequest,
  type IsoDate,
  type RecordProgressRequest,
  type ScheduleAlert,
  type ScheduleAlertRow,
  type ScheduleBaselineView,
  type ScheduleSettings,
  type ScheduleSettingsView,
  type ScheduleSummaryRow,
  type ScheduleTaskKind,
  type ScheduleTaskView,
  type ScheduleUpdateView,
  type ScheduleView,
  type UpdateScheduleTaskRequest,
  applyProgress,
  can,
  compareAlerts,
  countAlerts,
  forecastAfterPlannedChange,
  plannedDateProblems,
  projectScheduleAlerts,
  rebaselinedDates,
  scheduleCompletion,
  scheduleSettingsSchema,
  taskAlerts,
  taskDelayDays,
  taskState,
} from '@erp/shared';
import { DEMO_SCHEDULES } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type RecordProgressInput, type ScheduleClient, setScheduleClient } from '@/data/schedule';
import { fakeAuth } from './fake-auth';
import { fakeProjectMaster } from './fake-project-master';

const err = (status: number, code: string, message: string, details: string[] = []) =>
  new ApiRequestError(status, code, message, details);

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-12-08T10:00:00.000Z') + ++tick * 1000).toISOString();

/** The day the fake treats as today (a test can change it with `setToday`). */
export const FAKE_SCHEDULE_TODAY = '2026-12-08';

interface Row {
  id: string;
  projectId: string;
  kind: ScheduleTaskKind;
  name: string;
  notes: string | null;
  blockId: string | null;
  blockCode: string | null;
  plannedStart: IsoDate;
  plannedFinish: IsoDate;
  forecastFinish: IsoDate;
  actualStart: IsoDate | null;
  actualFinish: IsoDate | null;
  percentComplete: number;
  delayReason: string | null;
  delayNote: string | null;
  baselineVersion: number | null;
  lastProgressOn: IsoDate | null;
  lastProgressAt: string | null;
  updatedAt: string;
  updates: ScheduleUpdateView[];
}

interface Baseline extends ScheduleBaselineView {
  projectId: string;
}

interface Proposal {
  id: string;
  projectId: string;
  baseVersion: number;
  reason: string | null;
  proposedById: string;
  proposedByName: string;
  proposedAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** In-memory schedules that follow the API's rules closely enough for the screens. */
export class FakeSchedule implements ScheduleClient {
  rows: Row[] = [];
  baselines: Baseline[] = [];
  proposals: Proposal[] = [];
  settings: ScheduleSettings = {
    ...DEFAULT_SCHEDULE_SETTINGS,
    delayReasons: [...DEFAULT_SCHEDULE_SETTINGS.delayReasons],
  };
  today: IsoDate = FAKE_SCHEDULE_TODAY;
  exported = vi.fn(async (_projectId: string) => {});
  private seq = 0;

  constructor() {
    for (const demo of DEMO_SCHEDULES) {
      const project = fakeProjectMaster.projects.find((p) => p.code === demo.projectCode);
      if (!project) continue;
      const version = demo.baselineOn ? 1 : null;
      for (const t of demo.tasks) {
        const block = t.block
          ? fakeProjectMaster.blocks.find((b) => b.projectId === project.id && b.code === t.block)
          : undefined;
        const row: Row = {
          id: this.id('task'),
          projectId: project.id,
          kind: t.kind,
          name: t.name,
          notes: null,
          blockId: block?.id ?? null,
          blockCode: t.block,
          plannedStart: t.plannedStart,
          plannedFinish: t.plannedFinish,
          forecastFinish: t.forecastFinish,
          actualStart: t.actualStart,
          actualFinish: t.actualFinish,
          percentComplete: t.percentComplete,
          delayReason: t.delayReason,
          delayNote: t.delayNote,
          baselineVersion: version,
          lastProgressOn: t.lastProgressOn,
          lastProgressAt: t.lastProgressOn ? `${t.lastProgressOn}T10:00:00.000Z` : null,
          updatedAt: '2026-12-01T09:00:00.000Z',
          updates: [],
        };
        if (t.lastProgressOn) {
          row.updates.push({
            id: this.id('upd'),
            kind: 'progress',
            at: `${t.lastProgressOn}T10:00:00.000Z`,
            byName: 'Site User',
            percentBefore: 0,
            percentAfter: t.percentComplete,
            forecastBefore: t.plannedFinish,
            forecastAfter: t.forecastFinish,
            plannedFinishBefore: t.plannedFinish,
            plannedFinishAfter: t.plannedFinish,
            actualStart: t.actualStart,
            actualFinish: t.actualFinish,
            delayReason: t.delayReason,
            delayNote: t.delayNote,
            note: null,
          });
        }
        this.rows.push(row);
      }
      if (demo.baselineOn) {
        this.baselines.push({
          projectId: project.id,
          version: 1,
          reason: null,
          setByName: 'Demo Director',
          proposedByName: null,
          setAt: `${demo.baselineOn}T09:00:00.000Z`,
          taskCount: demo.tasks.length,
          scheduleFinish: demo.tasks.reduce(
            (a, t) => (t.plannedFinish > a ? t.plannedFinish : a),
            '',
          ),
        });
      }
    }
  }

  private id(prefix: string) {
    return `${prefix}-${++this.seq}`;
  }

  /** Tests change the day the schedule is worked out for. */
  setToday(day: IsoDate) {
    this.today = day;
  }

  /** Tests make a task look changed by someone else. */
  touch(id: string) {
    this.find(id).updatedAt = nextStamp();
  }

  /** Tests put a task straight into a project (planned dates only, no history). */
  seed(
    projectId: string,
    task: Partial<Row> & Pick<Row, 'name' | 'plannedFinish'>,
  ): ScheduleTaskView {
    const kind = task.kind ?? 'task';
    const row: Row = {
      id: this.id('task'),
      projectId,
      kind,
      notes: null,
      blockId: null,
      blockCode: null,
      plannedStart: task.plannedFinish,
      forecastFinish: task.plannedFinish,
      actualStart: null,
      actualFinish: null,
      percentComplete: 0,
      delayReason: null,
      delayNote: null,
      baselineVersion: null,
      lastProgressOn: null,
      lastProgressAt: null,
      updatedAt: nextStamp(),
      updates: [],
      ...task,
    };
    row.kind = kind;
    this.rows.push(row);
    return this.taskView(row);
  }

  // ---- helpers -------------------------------------------------------------------------

  private project(projectId: string) {
    const p = fakeProjectMaster.projects.find((x) => x.id === projectId);
    if (!p) throw err(404, 'PROJECT_NOT_FOUND', 'That project was not found.');
    return p;
  }
  private find(id: string): Row {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw err(404, SCHEDULE_ERROR_CODES.taskNotFound, 'That task was not found.');
    return row;
  }
  private need(
    action: 'create' | 'edit' | 'delete' | 'approve' | 'export',
    module: 'schedule' | 'schedule_baseline' = 'schedule',
  ) {
    const access = fakeAuth.current?.user.access;
    if (!access || !can(access, module, action)) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
  }
  private pendingOf = (projectId: string) =>
    this.proposals.find((p) => p.projectId === projectId && p.status === 'pending');
  private proposal(id: string): Proposal {
    const p = this.proposals.find((x) => x.id === id);
    if (!p) {
      throw err(404, SCHEDULE_ERROR_CODES.proposalNotFound, 'There is no such baseline proposal.');
    }
    return p;
  }
  private myId = () => fakeAuth.current?.user.id ?? 'nobody';
  private unlocked(projectId: string) {
    if (this.project(projectId).status === 'completed') {
      throw err(
        409,
        SCHEDULE_ERROR_CODES.locked,
        'This project is completed; its schedule is frozen.',
      );
    }
  }
  private fresh(row: Row, expected: string | undefined) {
    if (expected !== undefined && row.updatedAt !== expected) {
      throw err(
        409,
        SCHEDULE_ERROR_CODES.stale,
        'This task was changed by someone else after you opened it.',
      );
    }
  }
  private me = () => fakeAuth.current?.user.displayName ?? 'Test User';
  private tasksOf = (projectId: string) => this.rows.filter((r) => r.projectId === projectId);
  private blockCodeOf(projectId: string, blockId: string | null | undefined): string | null {
    if (!blockId) return null;
    const block = fakeProjectMaster.blocks.find(
      (b) => b.id === blockId && b.projectId === projectId,
    );
    if (!block) throw err(400, 'VALIDATION', 'That block is not in this project.');
    return block.code;
  }

  private taskView(row: Row): ScheduleTaskView {
    return {
      id: row.id,
      projectId: row.projectId,
      position: this.tasksOf(row.projectId).indexOf(row) + 1,
      kind: row.kind,
      name: row.name,
      notes: row.notes,
      blockId: row.blockId,
      blockCode: row.blockCode,
      plannedStart: row.plannedStart,
      plannedFinish: row.plannedFinish,
      forecastFinish: row.forecastFinish,
      actualStart: row.actualStart,
      actualFinish: row.actualFinish,
      percentComplete: row.percentComplete,
      state: taskState(row),
      delayDays: taskDelayDays(row),
      delayReason: row.delayReason,
      delayNote: row.delayNote,
      baselineVersion: row.baselineVersion,
      lastProgressAt: row.lastProgressAt,
      updateCount: row.updates.length,
      alerts: taskAlerts(row, this.today, this.settings),
      updatedAt: row.updatedAt,
    };
  }

  private build(projectId: string) {
    const project = this.project(projectId);
    const tasks = this.tasksOf(projectId).map((r) => this.taskView(r));
    const completion = scheduleCompletion(tasks, project.estimatedCompletion);
    const baselines = this.baselines
      .filter((b) => b.projectId === projectId)
      .sort((a, b) => b.version - a.version)
      .map(({ projectId: _p, ...b }) => b);
    const alerts: ScheduleAlert[] = [
      ...projectScheduleAlerts({
        completion,
        plannedCompletion: project.estimatedCompletion,
        projectStarted: project.actualStart !== null,
        projectCompleted: project.status === 'completed',
        hasBaseline: baselines.length > 0,
        baselinePending: this.pendingOf(projectId) !== undefined,
      }),
      ...tasks.flatMap((t) => t.alerts),
    ];
    return { project, tasks, completion, baselines, alerts };
  }

  // ---- reads ---------------------------------------------------------------------------

  view = vi.fn(async (projectId: string): Promise<ScheduleView> => {
    const { project, tasks, completion, baselines, alerts } = this.build(projectId);
    const pending = this.pendingOf(projectId);
    const latest = this.proposals.filter((p) => p.projectId === projectId).at(-1);
    const access = fakeAuth.current?.user.access;
    const roleApproves = access ? can(access, 'schedule', 'approve') : false;
    const own = pending?.proposedById === this.myId();
    const locked = project.status === 'completed';
    return {
      project: {
        id: project.id,
        code: project.code,
        name: project.name,
        status: project.status,
        estimatedStart: project.estimatedStart,
        estimatedCompletion: project.estimatedCompletion,
        actualStart: project.actualStart,
        actualCompletion: project.actualCompletion,
      },
      completion,
      baseline: baselines[0] ?? null,
      baselines,
      pendingBaseline: pending
        ? {
            id: pending.id,
            version: pending.baseVersion + 1,
            reason: pending.reason,
            proposedByName: pending.proposedByName,
            proposedAt: pending.proposedAt,
            mayApprove: roleApproves && !own && !locked,
            mayWithdraw: own && !locked,
            refusal:
              roleApproves && own
                ? 'You proposed this baseline, so someone else must approve it.'
                : null,
          }
        : null,
      lastRejection:
        latest?.status === 'rejected'
          ? {
              reason: latest.decisionNote ?? '',
              decidedByName: latest.decidedByName ?? '',
              decidedAt: latest.decidedAt ?? '',
              proposedByName: latest.proposedByName,
            }
          : null,
      tasks,
      alerts,
      today: this.today,
      delayReasons: [...this.settings.delayReasons],
      locked,
    };
  });

  summary = vi.fn(async (): Promise<ScheduleSummaryRow[]> =>
    fakeProjectMaster.projects.map((p) => {
      const { completion, baselines, alerts } = this.build(p.id);
      return {
        projectId: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        plannedCompletion: p.estimatedCompletion,
        forecastCompletion: completion.forecastCompletion,
        delayDays: completion.delayDays,
        progressPercent: completion.progressPercent,
        taskCount: completion.taskCount,
        doneCount: completion.doneCount,
        baselineVersion: baselines[0]?.version ?? null,
        alerts: countAlerts(alerts),
      };
    }),
  );

  alerts = vi.fn(async (projectId?: string): Promise<ScheduleAlertRow[]> => {
    const out: ScheduleAlertRow[] = [];
    for (const p of fakeProjectMaster.projects) {
      if (projectId && p.id !== projectId) continue;
      const { tasks, alerts } = this.build(p.id);
      for (const a of [...alerts].sort(compareAlerts)) {
        out.push({
          ...a,
          projectId: p.id,
          projectCode: p.code,
          projectName: p.name,
          taskName: tasks.find((t) => t.id === a.taskId)?.name ?? null,
        });
      }
    }
    return out.sort(compareAlerts);
  });

  exportCsv = this.exported;

  history = vi.fn(async (id: string): Promise<ScheduleUpdateView[]> =>
    [...this.find(id).updates].reverse().map((u) => ({ ...u })),
  );

  // ---- changes -------------------------------------------------------------------------

  private refuseBaseline(message: string): never {
    throw err(409, SCHEDULE_ERROR_CODES.baselineRefused, message);
  }
  private currentVersion = (projectId: string) =>
    this.baselines
      .filter((b) => b.projectId === projectId)
      .reduce((m, b) => Math.max(m, b.version), 0);

  proposeBaseline = vi.fn(async (input: ProposeBaselineRequest): Promise<ScheduleView> => {
    this.need('create', 'schedule_baseline');
    this.unlocked(input.projectId);
    const current = this.currentVersion(input.projectId);
    if (input.expectedBaselineVersion !== current) {
      throw err(
        409,
        SCHEDULE_ERROR_CODES.stale,
        'The baseline was changed by someone else after you opened the schedule.',
      );
    }
    if (this.pendingOf(input.projectId)) {
      throw err(409, SCHEDULE_ERROR_CODES.baselineRefused, 'A baseline is already waiting.');
    }
    if (this.tasksOf(input.projectId).length === 0) {
      this.refuseBaseline('Add tasks to the schedule before proposing a baseline.');
    }
    const reason = input.reason?.trim() || null;
    if (current > 0 && !reason) this.refuseBaseline('Say why the schedule is re-baselined.');
    this.proposals.push({
      id: this.id('prop'),
      projectId: input.projectId,
      baseVersion: current,
      reason,
      proposedById: this.myId(),
      proposedByName: this.me(),
      proposedAt: nextStamp(),
      status: 'pending',
      decidedByName: null,
      decidedAt: null,
      decisionNote: null,
    });
    return this.view(input.projectId);
  });

  rejectBaseline = vi.fn(
    async (id: string, input: RejectBaselineRequest): Promise<ScheduleView> => {
      this.need('approve');
      const p = this.proposal(id);
      if (p.status !== 'pending') {
        this.refuseBaseline('This proposal has already been decided or withdrawn.');
      }
      if (p.proposedById === this.myId()) {
        throw err(403, 'FORBIDDEN', 'You proposed this baseline, so someone else must decide it.');
      }
      const reason = input.reason?.trim();
      if (!reason) throw err(400, 'VALIDATION', 'Say why it is sent back.');
      p.status = 'rejected';
      p.decidedByName = this.me();
      p.decidedAt = nextStamp();
      p.decisionNote = reason;
      return this.view(p.projectId);
    },
  );

  withdrawBaseline = vi.fn(async (id: string): Promise<ScheduleView> => {
    this.need('create', 'schedule_baseline');
    const p = this.proposal(id);
    if (p.proposedById !== this.myId()) {
      throw err(403, 'FORBIDDEN', 'Only the person who proposed this baseline can withdraw it.');
    }
    if (p.status !== 'pending') {
      this.refuseBaseline('This proposal has already been decided or withdrawn.');
    }
    p.status = 'withdrawn';
    p.decidedByName = this.me();
    p.decidedAt = nextStamp();
    return this.view(p.projectId);
  });

  approveBaseline = vi.fn(
    async (id: string, input: ApproveBaselineRequest = {}): Promise<ScheduleView> => {
      this.need('approve');
      const p = this.proposal(id);
      const projectId = p.projectId;
      this.unlocked(projectId);
      if (p.status !== 'pending') {
        this.refuseBaseline('This proposal has already been decided or withdrawn.');
      }
      if (p.proposedById === this.myId()) {
        throw err(403, 'FORBIDDEN', 'You proposed this baseline, so someone else must approve it.');
      }
      const current = this.currentVersion(projectId);
      const tasks = this.tasksOf(projectId);
      if (tasks.length === 0) this.refuseBaseline('The schedule has no tasks to baseline.');
      const reason = p.reason;
      const version = current + 1;
      const stamp = nextStamp();
      for (const t of tasks) {
        if (current > 0) {
          const next = rebaselinedDates(t);
          if (next.plannedFinish !== t.plannedFinish) {
            t.updates.push({
              id: this.id('upd'),
              kind: 'baseline',
              at: stamp,
              byName: this.me(),
              percentBefore: t.percentComplete,
              percentAfter: t.percentComplete,
              forecastBefore: t.forecastFinish,
              forecastAfter: t.forecastFinish,
              plannedFinishBefore: t.plannedFinish,
              plannedFinishAfter: next.plannedFinish,
              actualStart: t.actualStart,
              actualFinish: t.actualFinish,
              delayReason: null,
              delayNote: null,
              note: reason,
            });
          }
          t.plannedStart = next.plannedStart;
          t.plannedFinish = next.plannedFinish;
          if (t.forecastFinish <= t.plannedFinish) {
            t.delayReason = null;
            t.delayNote = null;
          }
        }
        t.baselineVersion = version;
        t.updatedAt = nextStamp();
      }
      this.baselines.push({
        projectId,
        version,
        reason,
        setByName: this.me(),
        proposedByName: p.proposedByName,
        setAt: stamp,
        taskCount: tasks.length,
        scheduleFinish: tasks.reduce((a, t) => (t.plannedFinish > a ? t.plannedFinish : a), ''),
      });
      p.status = 'approved';
      p.decidedByName = this.me();
      p.decidedAt = stamp;
      p.decisionNote = input.note?.trim() || null;
      return this.view(projectId);
    },
  );

  createTask = vi.fn(async (input: CreateScheduleTaskRequest): Promise<ScheduleTaskView> => {
    this.need('create');
    this.unlocked(input.projectId);
    if (this.tasksOf(input.projectId).length >= SCHEDULE_MAX_TASKS) {
      throw err(409, SCHEDULE_ERROR_CODES.tooManyTasks, 'The schedule is full.');
    }
    const start = input.kind === 'milestone' ? input.plannedFinish : (input.plannedStart ?? '');
    const problems = plannedDateProblems(input.kind, start, input.plannedFinish);
    if (problems.length > 0) throw err(400, 'VALIDATION', 'Check the dates.', problems);
    const row: Row = {
      id: this.id('task'),
      projectId: input.projectId,
      kind: input.kind,
      name: input.name.trim(),
      notes: input.notes ?? null,
      blockId: input.blockId ?? null,
      blockCode: this.blockCodeOf(input.projectId, input.blockId),
      plannedStart: start,
      plannedFinish: input.plannedFinish,
      forecastFinish: input.plannedFinish,
      actualStart: null,
      actualFinish: null,
      percentComplete: 0,
      delayReason: null,
      delayNote: null,
      baselineVersion: null,
      lastProgressOn: null,
      lastProgressAt: null,
      updatedAt: nextStamp(),
      updates: [],
    };
    this.rows.push(row);
    return this.taskView(row);
  });

  updateTask = vi.fn(
    async (id: string, input: UpdateScheduleTaskRequest): Promise<ScheduleTaskView> => {
      this.need('edit');
      const row = this.find(id);
      this.unlocked(row.projectId);
      this.fresh(row, input.expectedUpdatedAt);
      const start = input.plannedStart ?? row.plannedStart;
      const finish = input.plannedFinish ?? row.plannedFinish;
      const datesChange = start !== row.plannedStart || finish !== row.plannedFinish;
      if (datesChange && row.baselineVersion !== null) {
        throw err(
          409,
          SCHEDULE_ERROR_CODES.plannedLocked,
          'The planned dates are fixed by the baseline. Ask the Director to re-baseline.',
        );
      }
      if (datesChange) {
        const problems = plannedDateProblems(
          row.kind,
          row.kind === 'milestone' ? finish : start,
          finish,
        );
        if (problems.length > 0) throw err(400, 'VALIDATION', 'Check the dates.', problems);
        const after = forecastAfterPlannedChange(row, finish);
        row.plannedStart = row.kind === 'milestone' ? finish : start;
        row.plannedFinish = finish;
        row.forecastFinish = after.forecastFinish;
        if (!after.late) {
          row.delayReason = null;
          row.delayNote = null;
        }
      }
      if (input.name !== undefined) row.name = input.name.trim();
      if (input.notes !== undefined) row.notes = input.notes;
      if (input.blockId !== undefined) {
        row.blockCode = this.blockCodeOf(row.projectId, input.blockId);
        row.blockId = input.blockId;
      }
      row.updatedAt = nextStamp();
      return this.taskView(row);
    },
  );

  recordProgress = vi.fn(
    async (id: string, input: RecordProgressInput): Promise<ScheduleTaskView> => {
      this.need('edit');
      const row = this.find(id);
      const project = this.project(row.projectId);
      this.unlocked(row.projectId);
      this.fresh(row, input.expectedUpdatedAt);
      const { expectedUpdatedAt: _stale, ...change } = input;
      const { next, problems } = applyProgress(row, change as RecordProgressRequest, {
        today: this.today,
        projectActualStart: project.actualStart,
        delayReasons: this.settings.delayReasons,
      });
      if (problems.length > 0) {
        throw err(
          400,
          SCHEDULE_ERROR_CODES.progressRefused,
          'The progress update was refused.',
          problems,
        );
      }
      const stamp = nextStamp();
      row.updates.push({
        id: this.id('upd'),
        kind: 'progress',
        at: stamp,
        byName: this.me(),
        percentBefore: row.percentComplete,
        percentAfter: next.percentComplete,
        forecastBefore: row.forecastFinish,
        forecastAfter: next.forecastFinish,
        plannedFinishBefore: row.plannedFinish,
        plannedFinishAfter: row.plannedFinish,
        actualStart: next.actualStart,
        actualFinish: next.actualFinish,
        delayReason: next.delayReason,
        delayNote: next.delayNote,
        note: change.note ?? null,
      });
      Object.assign(row, next);
      row.lastProgressOn = this.today;
      row.lastProgressAt = stamp;
      row.updatedAt = nextStamp();
      return this.taskView(row);
    },
  );

  moveTask = vi.fn(async (id: string, direction: 'up' | 'down'): Promise<ScheduleTaskView[]> => {
    this.need('edit');
    const row = this.find(id);
    this.unlocked(row.projectId);
    const mine = this.tasksOf(row.projectId);
    const at = mine.indexOf(row);
    const other = mine[direction === 'up' ? at - 1 : at + 1];
    if (other) {
      const a = this.rows.indexOf(row);
      const b = this.rows.indexOf(other);
      [this.rows[a], this.rows[b]] = [other, row];
    }
    return this.tasksOf(row.projectId).map((r) => this.taskView(r));
  });

  removeTask = vi.fn(async (id: string): Promise<void> => {
    this.need('delete');
    const row = this.find(id);
    this.unlocked(row.projectId);
    if (row.baselineVersion !== null || row.updates.length > 0) {
      throw err(
        409,
        SCHEDULE_ERROR_CODES.deleteRefused,
        'A task in a baseline or with progress cannot be deleted.',
      );
    }
    this.rows = this.rows.filter((r) => r !== row);
  });

  // ---- settings ------------------------------------------------------------------------

  private settingsView(): ScheduleSettingsView {
    return {
      ...this.settings,
      delayReasons: [...this.settings.delayReasons],
      updatedAt: null,
      updatedByName: null,
    };
  }
  getSettings = vi.fn(async () => this.settingsView());
  saveSettings = vi.fn(async (input: ScheduleSettings) => {
    const access = fakeAuth.current?.user.access;
    if (!access || !can(access, 'settings', 'edit')) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
    const parsed = scheduleSettingsSchema.safeParse(input);
    if (!parsed.success) {
      throw err(
        400,
        'VALIDATION',
        'Check the settings.',
        parsed.error.issues.map((i) => i.message),
      );
    }
    this.settings = parsed.data;
    return this.settingsView();
  });
}

export let fakeSchedule = new FakeSchedule();

export function resetFakeSchedule(): void {
  fakeSchedule = new FakeSchedule();
  setScheduleClient(fakeSchedule);
}
