import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  applyProgress,
  compareAlerts,
  countAlerts,
  type CreateScheduleTaskRequest,
  DEFAULT_SCHEDULE_SETTINGS,
  finishOf,
  hasGrant,
  formatDate,
  forecastAfterPlannedChange,
  type IsoDate,
  plannedDateProblems,
  projectScheduleAlerts,
  rebaselinedDates,
  type RecordProgressRequest,
  SCHEDULE_ERROR_CODES,
  SCHEDULE_MAX_TASKS,
  SCHEDULE_TASK_KIND_LABELS,
  type ScheduleAlert,
  type ScheduleAlertRow,
  type ScheduleBaselineView,
  scheduleCompletion,
  type ScheduleSettings,
  type ScheduleSettingsView,
  type ScheduleSummaryRow,
  type ScheduleTaskKind,
  type ScheduleTaskView,
  type ScheduleUpdateView,
  type ScheduleView,
  type ApproveBaselineRequest,
  type ProposeBaselineRequest,
  type RejectBaselineRequest,
  type TaskDates,
  taskAlerts,
  taskDelayDays,
  taskState,
  TASK_STATE_LABELS,
  toIsoDateInIndia,
  type UpdateScheduleTaskRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { type Tx, UUID } from '../common/db';
import {
  type Project,
  type ScheduleBaseline,
  type ScheduleTask,
  type ScheduleUpdate,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Tx | PrismaService;
type TaskRow = ScheduleTask & { block?: { code: string } | null; _count?: { updates: number } };

const isoOf = (d: Date): IsoDate => d.toISOString().slice(0, 10);
const dateOf = (iso: IsoDate): Date => new Date(`${iso}T00:00:00.000Z`);
const kindOf = (k: ScheduleTask['kind']): ScheduleTaskKind => (k === 'TASK' ? 'task' : 'milestone');

function datesOf(r: ScheduleTask): TaskDates {
  return {
    kind: kindOf(r.kind),
    plannedStart: isoOf(r.plannedStart),
    plannedFinish: isoOf(r.plannedFinish),
    forecastFinish: isoOf(r.forecastFinish),
    actualStart: r.actualStart ? isoOf(r.actualStart) : null,
    actualFinish: r.actualFinish ? isoOf(r.actualFinish) : null,
    percentComplete: r.percentComplete,
  };
}

export function taskNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    SCHEDULE_ERROR_CODES.taskNotFound,
    'There is no such schedule task.',
  );
}

function invalid(problems: string[]) {
  return apiError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Some fields are missing or invalid.',
    problems,
  );
}

function projectLocked() {
  return apiError(
    HttpStatus.CONFLICT,
    SCHEDULE_ERROR_CODES.locked,
    'This project is completed, so its schedule can no longer change.',
  );
}

const WITH_BLOCK = {
  block: { select: { code: true } },
  _count: { select: { updates: true } },
} as const;

/** The settings row, or the starting values when it is missing (the migration inserts it). */
export async function scheduleSettingsOf(db: Db): Promise<ScheduleSettings> {
  const row = await db.scheduleSettings.findUnique({ where: { id: 1 } });
  if (!row)
    return {
      ...DEFAULT_SCHEDULE_SETTINGS,
      delayReasons: [...DEFAULT_SCHEDULE_SETTINGS.delayReasons],
    };
  return { delayReasons: row.delayReasons, dueSoonDays: row.dueSoonDays, staleDays: row.staleDays };
}

function baselineView(b: ScheduleBaseline): ScheduleBaselineView {
  return {
    version: b.version,
    reason: b.reason,
    setByName: b.setByName,
    setAt: b.createdAt.toISOString(),
    proposedByName: b.proposedByName,
    taskCount: b.taskCount,
    scheduleFinish: b.scheduleFinish ? isoOf(b.scheduleFinish) : null,
  };
}

function updateView(u: ScheduleUpdate): ScheduleUpdateView {
  return {
    id: u.id,
    kind: u.kind === 'baseline' ? 'baseline' : 'progress',
    at: u.createdAt.toISOString(),
    byName: u.byName,
    percentBefore: u.percentBefore,
    percentAfter: u.percentAfter,
    forecastBefore: isoOf(u.forecastBefore),
    forecastAfter: isoOf(u.forecastAfter),
    plannedFinishBefore: isoOf(u.plannedFinishBefore),
    plannedFinishAfter: isoOf(u.plannedFinishAfter),
    actualStart: u.actualStart ? isoOf(u.actualStart) : null,
    actualFinish: u.actualFinish ? isoOf(u.actualFinish) : null,
    delayReason: u.delayReason,
    delayNote: u.delayNote,
    note: u.note,
  };
}

interface ProjectPicture {
  tasks: ScheduleTaskView[];
  alerts: ScheduleAlert[];
  completion: ReturnType<typeof scheduleCompletion>;
}

/**
 * Schedule and completion tracking (Phase 9): tasks and milestones per project, progress with
 * forecasts and delay reasons, baselines set by the Director (schedule approve permission), and
 * alerts worked out on every read. Completed projects are frozen.
 */
@Injectable()
export class ScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  /** The next updatedAt: now, but always later than the last one, so a stale read is caught. */
  private stamp(row: { updatedAt: Date }): Date {
    const now = this.clock.now();
    return now.getTime() > row.updatedAt.getTime() ? now : new Date(row.updatedAt.getTime() + 1);
  }

  private picture(
    project: Project,
    rows: TaskRow[],
    settings: ScheduleSettings,
    hasBaseline: boolean,
    today: IsoDate,
    baselinePending = false,
  ): ProjectPicture {
    const plannedCompletion = project.estimatedCompletion
      ? isoOf(project.estimatedCompletion)
      : null;
    const tasks: ScheduleTaskView[] = rows.map((r) => {
      const d = datesOf(r);
      const alerts = taskAlerts(
        {
          id: r.id,
          ...d,
          delayReason: r.delayReason,
          lastProgressOn: r.lastProgressAt ? toIsoDateInIndia(r.lastProgressAt) : null,
        },
        today,
        settings,
      );
      return {
        id: r.id,
        projectId: r.projectId,
        position: r.position,
        kind: d.kind,
        name: r.name,
        notes: r.notes,
        blockId: r.blockId,
        blockCode: r.block?.code ?? null,
        plannedStart: d.plannedStart,
        plannedFinish: d.plannedFinish,
        forecastFinish: d.forecastFinish,
        actualStart: d.actualStart,
        actualFinish: d.actualFinish,
        percentComplete: d.percentComplete,
        state: taskState(d),
        delayDays: taskDelayDays(d),
        delayReason: r.delayReason,
        delayNote: r.delayNote,
        baselineVersion: r.baselineVersion,
        lastProgressAt: r.lastProgressAt?.toISOString() ?? null,
        updateCount: r._count?.updates ?? 0,
        alerts,
        updatedAt: r.updatedAt.toISOString(),
      };
    });
    const completion = scheduleCompletion(rows.map(datesOf), plannedCompletion);
    const projectAlerts = projectScheduleAlerts({
      completion,
      plannedCompletion,
      projectStarted: project.actualStart !== null,
      projectCompleted: project.status === 'COMPLETED',
      hasBaseline,
      baselinePending,
    });
    // A completed project raises no alerts at all: it is closed.
    const taskAlertList = project.status === 'COMPLETED' ? [] : tasks.flatMap((t) => t.alerts);
    if (project.status === 'COMPLETED') for (const t of tasks) t.alerts = [];
    return {
      tasks,
      completion,
      alerts: [...projectAlerts, ...[...taskAlertList].sort(compareAlerts)],
    };
  }

  private taskRows(db: Db, projectIds: string[]): Promise<TaskRow[]> {
    return db.scheduleTask.findMany({
      where: { projectId: { in: projectIds } },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: WITH_BLOCK,
    });
  }

  // ---- reading ------------------------------------------------------------------------------

  async view(auth: Authenticated, projectId: string): Promise<ScheduleView> {
    await this.access.assertVisible(auth, projectId);
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    const [rows, baselines, settings, latestProposal] = await Promise.all([
      this.taskRows(this.prisma, [projectId]),
      this.prisma.scheduleBaseline.findMany({ where: { projectId }, orderBy: { version: 'desc' } }),
      scheduleSettingsOf(this.prisma),
      this.prisma.scheduleBaselineProposal.findFirst({
        where: { projectId },
        orderBy: { proposedAt: 'desc' },
      }),
    ]);
    const today = this.today();
    const pending = latestProposal?.status === 'PENDING' ? latestProposal : null;
    const pic = this.picture(project, rows, settings, baselines.length > 0, today, !!pending);
    const mayApproveRole = hasGrant(auth.role.grants, 'schedule', 'approve');
    const own = pending?.proposedById === auth.user.id;
    const locked = project.status === 'COMPLETED';
    return {
      project: {
        id: project.id,
        code: project.code,
        name: project.name,
        status: project.status.toLowerCase(),
        estimatedStart: project.estimatedStart ? isoOf(project.estimatedStart) : null,
        estimatedCompletion: project.estimatedCompletion
          ? isoOf(project.estimatedCompletion)
          : null,
        actualStart: project.actualStart ? isoOf(project.actualStart) : null,
        actualCompletion: project.actualCompletion ? isoOf(project.actualCompletion) : null,
      },
      completion: pic.completion,
      baseline: baselines[0] ? baselineView(baselines[0]) : null,
      baselines: baselines.map(baselineView),
      pendingBaseline: pending
        ? {
            id: pending.id,
            version: pending.baseVersion + 1,
            reason: pending.reason,
            proposedByName: pending.proposedByName,
            proposedAt: pending.proposedAt.toISOString(),
            mayApprove: mayApproveRole && !own && !locked,
            mayWithdraw: own && !locked,
            refusal:
              mayApproveRole && own
                ? 'You proposed this baseline, so someone else must approve it.'
                : null,
          }
        : null,
      lastRejection:
        latestProposal?.status === 'REJECTED'
          ? {
              reason: latestProposal.decisionNote ?? '',
              decidedByName: latestProposal.decidedByName ?? '',
              decidedAt: latestProposal.decidedAt?.toISOString() ?? '',
              proposedByName: latestProposal.proposedByName,
            }
          : null,
      tasks: pic.tasks,
      alerts: pic.alerts,
      today,
      delayReasons: settings.delayReasons,
      locked,
    };
  }

  /** Every visible project with its pictures, for the all-projects page and the alert list. */
  private async allPictures(auth: Authenticated, projectId?: string) {
    if (projectId) await this.access.assertVisible(auth, projectId);
    const projects = await this.prisma.project.findMany({
      where: { ...this.access.projectWhere(auth), ...(projectId ? { id: projectId } : {}) },
      orderBy: { code: 'asc' },
    });
    const ids = projects.map((p) => p.id);
    const [rows, baselines, settings, pendings] = await Promise.all([
      this.taskRows(this.prisma, ids),
      this.prisma.scheduleBaseline.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids } },
        _max: { version: true },
      }),
      scheduleSettingsOf(this.prisma),
      this.prisma.scheduleBaselineProposal.findMany({
        where: { projectId: { in: ids }, status: 'PENDING' },
        select: { projectId: true },
      }),
    ]);
    const pendingIds = new Set(pendings.map((p) => p.projectId));
    const byProject = new Map<string, TaskRow[]>();
    for (const r of rows) byProject.set(r.projectId, [...(byProject.get(r.projectId) ?? []), r]);
    const version = new Map(baselines.map((b) => [b.projectId, b._max.version ?? null]));
    const today = this.today();
    return projects.map((project) => {
      const v = version.get(project.id) ?? null;
      return {
        project,
        baselineVersion: v,
        pic: this.picture(
          project,
          byProject.get(project.id) ?? [],
          settings,
          v !== null,
          today,
          pendingIds.has(project.id),
        ),
      };
    });
  }

  async summary(auth: Authenticated): Promise<ScheduleSummaryRow[]> {
    const all = await this.allPictures(auth);
    return all.map(({ project, baselineVersion, pic }) => ({
      projectId: project.id,
      code: project.code,
      name: project.name,
      status: project.status.toLowerCase(),
      plannedCompletion: project.estimatedCompletion ? isoOf(project.estimatedCompletion) : null,
      forecastCompletion: pic.completion.forecastCompletion,
      delayDays: pic.completion.delayDays,
      progressPercent: pic.completion.progressPercent,
      taskCount: pic.completion.taskCount,
      doneCount: pic.completion.doneCount,
      baselineVersion,
      alerts: countAlerts(pic.alerts),
    }));
  }

  async alerts(auth: Authenticated, projectId?: string): Promise<ScheduleAlertRow[]> {
    const all = await this.allPictures(auth, projectId);
    const out: ScheduleAlertRow[] = [];
    for (const { project, pic } of all) {
      const names = new Map(pic.tasks.map((t) => [t.id, t.name]));
      for (const a of pic.alerts) {
        out.push({
          ...a,
          projectId: project.id,
          projectCode: project.code,
          projectName: project.name,
          taskName: a.taskId ? (names.get(a.taskId) ?? null) : null,
        });
      }
    }
    return out.sort(compareAlerts);
  }

  async history(auth: Authenticated, id: string): Promise<ScheduleUpdateView[]> {
    const task = await this.find(this.prisma, auth, id);
    const rows = await this.prisma.scheduleUpdate.findMany({
      where: { taskId: task.id },
      orderBy: { seq: 'desc' },
    });
    return rows.map(updateView);
  }

  async exportRows(
    auth: Authenticated,
    projectId: string,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    const view = await this.view(auth, projectId);
    const d = (v: string | null) => (v ? formatDate(v) : null);
    await this.audit.record({
      event: 'schedule.exported',
      area: 'schedule',
      summary: `Exported the schedule of project ${view.project.code}`,
      entityType: 'project',
      entityId: projectId,
      entityLabel: `${view.project.code} schedule`,
      projectId,
      details: { rows: view.tasks.length },
    });
    return {
      name: `schedule-${view.project.code}`,
      header: [
        'No.',
        'Kind',
        'Name',
        'Block',
        'Planned start',
        'Planned finish',
        'Forecast finish',
        'Actual start',
        'Actual finish',
        'Percent complete',
        'State',
        'Days late',
        'Delay reason',
        'Delay note',
        'Baseline',
      ],
      rows: view.tasks.map((t, n) => [
        String(n + 1),
        SCHEDULE_TASK_KIND_LABELS[t.kind],
        t.name,
        t.blockCode,
        d(t.plannedStart),
        d(t.plannedFinish),
        d(t.forecastFinish),
        d(t.actualStart),
        d(t.actualFinish),
        String(t.percentComplete),
        TASK_STATE_LABELS[t.state],
        String(t.delayDays),
        t.delayReason,
        t.delayNote,
        t.baselineVersion === null ? null : `B${t.baselineVersion}`,
      ]),
    };
  }

  // ---- finding and locking ------------------------------------------------------------------

  /**
   * The task if its project is visible to this user, else 404. With lock, the project row and
   * then the task row are locked (always in that order).
   */
  private async find(db: Db, auth: Authenticated, id: string, lock = false): Promise<TaskRow> {
    if (!UUID.test(id)) throw taskNotFound();
    const seen = await db.scheduleTask.findUnique({ where: { id }, select: { projectId: true } });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw taskNotFound();
    if (lock) {
      await (db as Tx)
        .$queryRaw`SELECT id FROM projects WHERE id = ${seen.projectId}::uuid FOR NO KEY UPDATE`;
      await (db as Tx)
        .$queryRaw`SELECT id FROM schedule_tasks WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const row = await db.scheduleTask.findUnique({ where: { id }, include: WITH_BLOCK });
    if (!row) throw taskNotFound();
    return row;
  }

  /** The task locked for a change: its project must be open and the caller's copy fresh. */
  private async lockTask(
    tx: Tx,
    auth: Authenticated,
    id: string,
    expectedUpdatedAt?: string,
  ): Promise<{ task: TaskRow; project: Project }> {
    const task = await this.find(tx, auth, id, true);
    const project = await tx.project.findUniqueOrThrow({ where: { id: task.projectId } });
    if (project.status === 'COMPLETED') throw projectLocked();
    if (
      expectedUpdatedAt !== undefined &&
      task.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()
    ) {
      throw apiError(
        HttpStatus.CONFLICT,
        SCHEDULE_ERROR_CODES.stale,
        'Someone else changed this task after you opened it. Reload and try again.',
      );
    }
    return { task, project };
  }

  private async checkBlock(db: Db, projectId: string, blockId: string): Promise<void> {
    const block = await db.projectBlock.findFirst({ where: { id: blockId, projectId } });
    if (!block) throw invalid(['blockId: Choose a block of this project.']);
    if (!block.active) throw invalid(['blockId: That block is switched off.']);
  }

  private label(project: Project, name: string): string {
    return `${project.code} ${name}`;
  }

  private async taskView(db: Db, id: string): Promise<ScheduleTaskView> {
    const row = await db.scheduleTask.findUniqueOrThrow({ where: { id }, include: WITH_BLOCK });
    const project = await db.project.findUniqueOrThrow({ where: { id: row.projectId } });
    const [settings, baselines] = await Promise.all([
      scheduleSettingsOf(db),
      db.scheduleBaseline.count({ where: { projectId: row.projectId } }),
    ]);
    return this.picture(project, [row], settings, baselines > 0, this.today()).tasks[0]!;
  }

  // ---- changing -----------------------------------------------------------------------------

  async createTask(auth: Authenticated, req: CreateScheduleTaskRequest): Promise<ScheduleTaskView> {
    await this.access.assertVisible(auth, req.projectId);
    const plannedStart = req.kind === 'milestone' ? req.plannedFinish : req.plannedStart!;
    const problems = plannedDateProblems(req.kind, plannedStart, req.plannedFinish);
    if (problems.length) throw invalid(problems);
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${req.projectId}::uuid FOR NO KEY UPDATE`;
      const project = await tx.project.findUniqueOrThrow({ where: { id: req.projectId } });
      if (project.status === 'COMPLETED') throw projectLocked();
      if (req.blockId) await this.checkBlock(tx, project.id, req.blockId);
      const agg = await tx.scheduleTask.aggregate({
        where: { projectId: project.id },
        _max: { position: true },
        _count: true,
      });
      if (agg._count >= SCHEDULE_MAX_TASKS) {
        throw apiError(
          HttpStatus.CONFLICT,
          SCHEDULE_ERROR_CODES.tooManyTasks,
          `A schedule holds at most ${SCHEDULE_MAX_TASKS} tasks and milestones.`,
        );
      }
      const row = await tx.scheduleTask.create({
        data: {
          projectId: project.id,
          blockId: req.blockId ?? null,
          position: (agg._max.position ?? 0) + 1,
          kind: req.kind === 'task' ? 'TASK' : 'MILESTONE',
          name: req.name,
          notes: req.notes ?? null,
          plannedStart: dateOf(plannedStart),
          plannedFinish: dateOf(req.plannedFinish),
          forecastFinish: dateOf(req.plannedFinish),
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'schedule.taskcreated',
          area: 'schedule',
          summary: `Added the ${req.kind} "${req.name}" to the schedule of project ${project.code}`,
          entityType: 'schedule_task',
          entityId: row.id,
          entityLabel: this.label(project, row.name),
          projectId: project.id,
          details: { kind: req.kind, plannedStart, plannedFinish: req.plannedFinish },
        },
        tx,
      );
      return row.id;
    });
    return this.taskView(this.prisma, id);
  }

  async updateTask(
    auth: Authenticated,
    id: string,
    req: UpdateScheduleTaskRequest,
  ): Promise<ScheduleTaskView> {
    await this.prisma.$transaction(async (tx) => {
      const { task, project } = await this.lockTask(tx, auth, id, req.expectedUpdatedAt);
      const d = datesOf(task);
      let plannedStart = req.plannedStart ?? d.plannedStart;
      const plannedFinish = req.plannedFinish ?? d.plannedFinish;
      if (d.kind === 'milestone') {
        if (req.plannedStart !== undefined && req.plannedStart !== plannedFinish) {
          throw invalid(['A milestone has one date: change the planned finish.']);
        }
        plannedStart = plannedFinish;
      }
      const plannedChanged = plannedStart !== d.plannedStart || plannedFinish !== d.plannedFinish;
      if (plannedChanged && task.baselineVersion !== null) {
        throw apiError(
          HttpStatus.CONFLICT,
          SCHEDULE_ERROR_CODES.plannedLocked,
          `The planned dates are fixed by baseline B${task.baselineVersion}. Record a new forecast instead; the Director can set a new baseline.`,
        );
      }
      const problems = plannedDateProblems(d.kind, plannedStart, plannedFinish);
      if (problems.length) throw invalid(problems);
      if (req.blockId && req.blockId !== task.blockId) {
        await this.checkBlock(tx, project.id, req.blockId);
      }

      let forecastFinish = d.forecastFinish;
      let delayReason = task.delayReason;
      let delayNote = task.delayNote;
      if (plannedFinish !== d.plannedFinish) {
        const moved = forecastAfterPlannedChange(d, plannedFinish);
        forecastFinish = moved.forecastFinish;
        if (!moved.late) {
          delayReason = null;
          delayNote = null;
        } else if (delayReason === null) {
          throw invalid([
            `plannedFinish: This task finished on ${formatDate(finishOf(d))}; the planned finish cannot move before that.`,
          ]);
        }
      }

      const after = {
        name: req.name ?? task.name,
        notes: req.notes === undefined ? task.notes : req.notes,
        blockId: req.blockId === undefined ? task.blockId : req.blockId,
        plannedStart,
        plannedFinish,
        forecastFinish,
      };
      const before = {
        name: task.name,
        notes: task.notes,
        blockId: task.blockId,
        plannedStart: d.plannedStart,
        plannedFinish: d.plannedFinish,
        forecastFinish: d.forecastFinish,
      };
      const changes = diffFields(before, after, [
        'name',
        'notes',
        'blockId',
        'plannedStart',
        'plannedFinish',
        'forecastFinish',
      ]);
      if (changes.length === 0) return;
      await tx.scheduleTask.update({
        where: { id },
        data: {
          name: after.name,
          notes: after.notes,
          blockId: after.blockId,
          plannedStart: dateOf(plannedStart),
          plannedFinish: dateOf(plannedFinish),
          forecastFinish: dateOf(forecastFinish),
          delayReason,
          delayNote,
          updatedAt: this.stamp(task),
        },
      });
      await this.audit.record(
        {
          event: 'schedule.taskupdated',
          area: 'schedule',
          summary: `Changed "${after.name}" in the schedule of project ${project.code}: ${changes.map((c) => c.field).join(', ')}`,
          entityType: 'schedule_task',
          entityId: id,
          entityLabel: this.label(project, after.name),
          projectId: project.id,
          changes,
        },
        tx,
      );
    });
    return this.taskView(this.prisma, id);
  }

  async moveTask(
    auth: Authenticated,
    id: string,
    direction: 'up' | 'down',
  ): Promise<ScheduleTaskView[]> {
    const projectId = await this.prisma.$transaction(async (tx) => {
      const { task, project } = await this.lockTask(tx, auth, id);
      const neighbour = await tx.scheduleTask.findFirst({
        where: {
          projectId: project.id,
          position: direction === 'up' ? { lt: task.position } : { gt: task.position },
        },
        orderBy: { position: direction === 'up' ? 'desc' : 'asc' },
      });
      if (!neighbour) return project.id;
      await tx.$queryRaw`SELECT id FROM schedule_tasks WHERE id = ${neighbour.id}::uuid FOR NO KEY UPDATE`;
      await tx.scheduleTask.update({
        where: { id: task.id },
        data: { position: neighbour.position, updatedAt: this.stamp(task) },
      });
      await tx.scheduleTask.update({
        where: { id: neighbour.id },
        data: { position: task.position, updatedAt: this.stamp(neighbour) },
      });
      await this.audit.record(
        {
          event: 'schedule.taskmoved',
          area: 'schedule',
          summary: `Moved "${task.name}" ${direction} in the schedule of project ${project.code}`,
          entityType: 'schedule_task',
          entityId: task.id,
          entityLabel: this.label(project, task.name),
          projectId: project.id,
          details: { direction },
        },
        tx,
      );
      return project.id;
    });
    return (await this.view(auth, projectId)).tasks;
  }

  async deleteTask(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { task, project } = await this.lockTask(tx, auth, id);
      if (task.baselineVersion !== null) {
        throw apiError(
          HttpStatus.CONFLICT,
          SCHEDULE_ERROR_CODES.deleteRefused,
          `This task is in baseline B${task.baselineVersion}, so it stays on record. It cannot be deleted.`,
        );
      }
      if ((task._count?.updates ?? 0) > 0 || task.actualStart !== null) {
        throw apiError(
          HttpStatus.CONFLICT,
          SCHEDULE_ERROR_CODES.deleteRefused,
          'Progress has been recorded on this task, so it stays on record. It cannot be deleted.',
        );
      }
      await tx.scheduleTask.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'schedule.taskdeleted',
          area: 'schedule',
          summary: `Deleted "${task.name}" from the schedule of project ${project.code}`,
          entityType: 'schedule_task',
          entityId: id,
          entityLabel: this.label(project, task.name),
          projectId: project.id,
        },
        tx,
      );
    });
  }

  async recordProgress(
    auth: Authenticated,
    id: string,
    req: RecordProgressRequest & { expectedUpdatedAt: string },
  ): Promise<ScheduleTaskView> {
    await this.prisma.$transaction(async (tx) => {
      const { task, project } = await this.lockTask(tx, auth, id, req.expectedUpdatedAt);
      const settings = await scheduleSettingsOf(tx);
      const d = datesOf(task);
      const projectActualStart =
        project.actualStart && project.status !== 'PLANNED' ? isoOf(project.actualStart) : null;
      const { next, problems } = applyProgress(
        { ...d, delayReason: task.delayReason, delayNote: task.delayNote },
        req,
        { today: this.today(), projectActualStart, delayReasons: settings.delayReasons },
      );
      if (problems.length) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          SCHEDULE_ERROR_CODES.progressRefused,
          problems.length === 1
            ? problems[0]!.replace(/^\w+: /, '')
            : 'This progress cannot be recorded.',
          problems,
        );
      }
      const now = this.clock.now();
      await tx.scheduleTask.update({
        where: { id },
        data: {
          percentComplete: next.percentComplete,
          actualStart: next.actualStart ? dateOf(next.actualStart) : null,
          actualFinish: next.actualFinish ? dateOf(next.actualFinish) : null,
          forecastFinish: dateOf(next.forecastFinish),
          delayReason: next.delayReason,
          delayNote: next.delayNote,
          lastProgressAt: now,
          updatedAt: this.stamp(task),
        },
      });
      await tx.scheduleUpdate.create({
        data: {
          taskId: id,
          kind: 'progress',
          percentBefore: d.percentComplete,
          percentAfter: next.percentComplete,
          forecastBefore: dateOf(d.forecastFinish),
          forecastAfter: dateOf(next.forecastFinish),
          plannedFinishBefore: dateOf(d.plannedFinish),
          plannedFinishAfter: dateOf(d.plannedFinish),
          actualStart: next.actualStart ? dateOf(next.actualStart) : null,
          actualFinish: next.actualFinish ? dateOf(next.actualFinish) : null,
          delayReason: next.delayReason,
          delayNote: next.delayNote,
          note: req.note ?? null,
          byId: auth.user.id,
          byName: auth.user.displayName,
          createdAt: now,
        },
      });
      const changes = diffFields(
        { ...d, delayReason: task.delayReason, delayNote: task.delayNote },
        { ...d, ...next },
        [
          'percentComplete',
          'actualStart',
          'actualFinish',
          'forecastFinish',
          'delayReason',
          'delayNote',
        ],
      );
      await this.audit.record(
        {
          event: 'schedule.progress',
          area: 'schedule',
          summary: `Recorded progress on "${task.name}" in project ${project.code}: ${next.percentComplete}%, finish ${formatDate(finishOf(next))}`,
          entityType: 'schedule_task',
          entityId: id,
          entityLabel: this.label(project, task.name),
          projectId: project.id,
          changes,
          details: req.note ? { note: req.note } : undefined,
        },
        tx,
      );
    });
    return this.taskView(this.prisma, id);
  }

  // ---- baselines (Q11): proposed by a senior planner or project manager, approved by the Director

  private refuseBaseline(message: string) {
    return apiError(HttpStatus.CONFLICT, SCHEDULE_ERROR_CODES.baselineRefused, message);
  }

  /** The baseline in force (0 when none), read under the project lock. */
  private async currentBaseline(tx: Tx, projectId: string): Promise<number> {
    const last = await tx.scheduleBaseline.findFirst({
      where: { projectId },
      orderBy: { version: 'desc' },
    });
    return last?.version ?? 0;
  }

  /** Locks the project (and refuses a completed one). */
  private async lockOpenProject(tx: Tx, projectId: string): Promise<Project> {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR NO KEY UPDATE`;
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
    if (project.status === 'COMPLETED') throw projectLocked();
    return project;
  }

  async proposeBaseline(auth: Authenticated, req: ProposeBaselineRequest): Promise<ScheduleView> {
    await this.access.assertVisible(auth, req.projectId);
    await this.prisma.$transaction(async (tx) => {
      const project = await this.lockOpenProject(tx, req.projectId);
      const current = await this.currentBaseline(tx, project.id);
      if (current !== req.expectedBaselineVersion) {
        throw apiError(
          HttpStatus.CONFLICT,
          SCHEDULE_ERROR_CODES.stale,
          'A new baseline was set after you opened the schedule. Reload and try again.',
        );
      }
      if (current > 0 && !req.reason) {
        throw invalid(['reason: Say why the schedule is re-baselined.']);
      }
      if ((await tx.scheduleTask.count({ where: { projectId: project.id } })) === 0) {
        throw this.refuseBaseline('Add tasks to the schedule before proposing a baseline.');
      }
      const pending = await tx.scheduleBaselineProposal.findFirst({
        where: { projectId: project.id, status: 'PENDING' },
      });
      if (pending) {
        throw this.refuseBaseline(
          `${pending.proposedByName} has already proposed a baseline; it is waiting for the Director.`,
        );
      }
      const row = await tx.scheduleBaselineProposal.create({
        data: {
          projectId: project.id,
          baseVersion: current,
          reason: req.reason ?? null,
          proposedById: auth.user.id,
          proposedByName: auth.user.displayName,
          proposedAt: this.clock.now(),
        },
      });
      await this.audit.record(
        {
          event: 'schedule.baselineproposed',
          area: 'schedule_baseline',
          summary: `Proposed schedule baseline B${current + 1} of project ${project.code}`,
          entityType: 'schedule_baseline_proposal',
          entityId: row.id,
          entityLabel: `${project.code} baseline B${current + 1}`,
          projectId: project.id,
          details: { reason: req.reason ?? null },
        },
        tx,
      );
    });
    return this.view(auth, req.projectId);
  }

  /** A pending proposal on a project this person can see, locked with its project. */
  private async lockProposal(tx: Tx, auth: Authenticated, id: string) {
    const notFound = () =>
      apiError(
        HttpStatus.NOT_FOUND,
        SCHEDULE_ERROR_CODES.proposalNotFound,
        'There is no such baseline proposal.',
      );
    if (!UUID.test(id)) throw notFound();
    const seen = await tx.scheduleBaselineProposal.findUnique({
      where: { id },
      select: { projectId: true },
    });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw notFound();
    const project = await this.lockOpenProject(tx, seen.projectId);
    await tx.$queryRaw`SELECT id FROM schedule_baseline_proposals WHERE id = ${id}::uuid FOR UPDATE`;
    const proposal = await tx.scheduleBaselineProposal.findUniqueOrThrow({ where: { id } });
    if (proposal.status !== 'PENDING') {
      throw this.refuseBaseline('This proposal has already been decided or withdrawn.');
    }
    return { project, proposal };
  }

  async approveBaseline(
    auth: Authenticated,
    id: string,
    req: ApproveBaselineRequest,
  ): Promise<ScheduleView> {
    const projectId = await this.prisma.$transaction(async (tx) => {
      const { project, proposal } = await this.lockProposal(tx, auth, id);
      if (proposal.proposedById === auth.user.id) {
        throw apiError(
          HttpStatus.FORBIDDEN,
          'APPROVAL_REFUSED',
          'You proposed this baseline, so someone else must approve it.',
        );
      }
      const current = await this.currentBaseline(tx, project.id);
      if (current !== proposal.baseVersion) {
        throw this.refuseBaseline(
          'A newer baseline was set after this proposal. Send it back and propose again.',
        );
      }
      const version = await this.applyBaseline(
        tx,
        auth,
        project,
        current,
        proposal.reason,
        proposal.proposedByName,
      );
      await tx.scheduleBaselineProposal.update({
        where: { id },
        data: {
          status: 'APPROVED',
          decidedById: auth.user.id,
          decidedByName: auth.user.displayName,
          decidedAt: this.clock.now(),
          decisionNote: req.note ?? null,
          baselineVersion: version,
        },
      });
      return project.id;
    });
    return this.view(auth, projectId);
  }

  async rejectBaseline(
    auth: Authenticated,
    id: string,
    req: RejectBaselineRequest,
  ): Promise<ScheduleView> {
    const projectId = await this.prisma.$transaction(async (tx) => {
      const { project, proposal } = await this.lockProposal(tx, auth, id);
      await tx.scheduleBaselineProposal.update({
        where: { id },
        data: {
          status: 'REJECTED',
          decidedById: auth.user.id,
          decidedByName: auth.user.displayName,
          decidedAt: this.clock.now(),
          decisionNote: req.reason,
        },
      });
      await this.audit.record(
        {
          event: 'schedule.baselinerejected',
          area: 'schedule',
          summary: `Sent back the baseline proposed by ${proposal.proposedByName} for project ${project.code}: ${req.reason}`,
          entityType: 'schedule_baseline_proposal',
          entityId: id,
          entityLabel: `${project.code} baseline B${proposal.baseVersion + 1}`,
          projectId: project.id,
        },
        tx,
      );
      return project.id;
    });
    return this.view(auth, projectId);
  }

  async withdrawBaseline(auth: Authenticated, id: string): Promise<ScheduleView> {
    const projectId = await this.prisma.$transaction(async (tx) => {
      const { project, proposal } = await this.lockProposal(tx, auth, id);
      if (proposal.proposedById !== auth.user.id) {
        throw apiError(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN',
          'Only the person who proposed this baseline can withdraw it.',
        );
      }
      await tx.scheduleBaselineProposal.update({
        where: { id },
        data: {
          status: 'WITHDRAWN',
          decidedById: auth.user.id,
          decidedByName: auth.user.displayName,
          decidedAt: this.clock.now(),
        },
      });
      await this.audit.record(
        {
          event: 'schedule.baselinewithdrawn',
          area: 'schedule_baseline',
          summary: `Withdrew the proposed baseline of project ${project.code}`,
          entityType: 'schedule_baseline_proposal',
          entityId: id,
          entityLabel: `${project.code} baseline B${proposal.baseVersion + 1}`,
          projectId: project.id,
        },
        tx,
      );
      return project.id;
    });
    return this.view(auth, projectId);
  }

  /**
   * Sets the next baseline on the schedule as it stands (inside the approval's transaction, with
   * the project locked). The first fixes the plan; later ones move unfinished tasks to their
   * forecasts. Returns the new baseline number.
   */
  private async applyBaseline(
    tx: Tx,
    auth: Authenticated,
    project: Project,
    current: number,
    reason: string | null,
    proposedByName: string,
  ): Promise<number> {
    await tx.$queryRaw`SELECT id FROM schedule_tasks WHERE project_id = ${project.id}::uuid ORDER BY id FOR NO KEY UPDATE`;
    const rows = await tx.scheduleTask.findMany({ where: { projectId: project.id } });
    if (rows.length === 0) throw this.refuseBaseline('The schedule has no tasks to baseline.');
    const version = current + 1;
    await tx.$executeRaw`SELECT set_config('erp.schedule_baseline', 'on', true)`;
    const now = this.clock.now();
    let finish: IsoDate | null = null;
    for (const r of rows) {
      const d = datesOf(r);
      // The first baseline fixes the plan as it stands; later ones move it to the forecasts.
      const next =
        current === 0
          ? { plannedStart: d.plannedStart, plannedFinish: d.plannedFinish }
          : rebaselinedDates(d);
      if (finish === null || next.plannedFinish > finish) finish = next.plannedFinish;
      const moved = next.plannedFinish !== d.plannedFinish || next.plannedStart !== d.plannedStart;
      const done = d.actualFinish !== null;
      await tx.scheduleTask.update({
        where: { id: r.id },
        data: {
          plannedStart: dateOf(next.plannedStart),
          plannedFinish: dateOf(next.plannedFinish),
          baselineVersion: version,
          ...(done || current === 0 ? {} : { delayReason: null, delayNote: null }),
          updatedAt: this.stamp(r),
        },
      });
      if (moved) {
        await tx.scheduleUpdate.create({
          data: {
            taskId: r.id,
            kind: 'baseline',
            percentBefore: d.percentComplete,
            percentAfter: d.percentComplete,
            forecastBefore: dateOf(d.forecastFinish),
            forecastAfter: dateOf(d.forecastFinish),
            plannedFinishBefore: dateOf(d.plannedFinish),
            plannedFinishAfter: dateOf(next.plannedFinish),
            actualStart: r.actualStart,
            actualFinish: r.actualFinish,
            delayReason: null,
            delayNote: null,
            note: `Baseline B${version}${reason ? `: ${reason}` : ''}`,
            byId: auth.user.id,
            byName: auth.user.displayName,
            createdAt: now,
          },
        });
      }
    }
    await tx.$executeRaw`SELECT set_config('erp.schedule_baseline', 'off', true)`;
    await tx.scheduleBaseline.create({
      data: {
        projectId: project.id,
        version,
        reason: reason,
        taskCount: rows.length,
        scheduleFinish: finish ? dateOf(finish) : null,
        setById: auth.user.id,
        setByName: auth.user.displayName,
        proposedByName,
        createdAt: now,
      },
    });
    await this.audit.record(
      {
        event: 'schedule.baselineset',
        area: 'schedule',
        summary: `Approved schedule baseline B${version} of project ${project.code} proposed by ${proposedByName} (${rows.length} tasks, planned finish ${finish ? formatDate(finish) : '-'})`,
        entityType: 'project',
        entityId: project.id,
        entityLabel: `${project.code} schedule`,
        projectId: project.id,
        details: { version, reason: reason, tasks: rows.length },
      },
      tx,
    );
    return version;
  }
}

/** Admin > Settings > Schedule. */
@Injectable()
export class ScheduleSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async view(): Promise<ScheduleSettingsView> {
    const row = await this.prisma.scheduleSettings.findUnique({ where: { id: 1 } });
    return {
      ...(await scheduleSettingsOf(this.prisma)),
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedByName ?? null,
    };
  }

  async update(actor: Authenticated, input: ScheduleSettings): Promise<ScheduleSettingsView> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM schedule_settings WHERE id = 1 FOR UPDATE`;
      const before = await scheduleSettingsOf(tx);
      const data = { ...input, updatedById: actor.user.id, updatedByName: actor.user.displayName };
      await tx.scheduleSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...data },
        update: data,
      });
      const changes = diffFields<ScheduleSettings>(before, input, [
        'delayReasons',
        'dueSoonDays',
        'staleDays',
      ]);
      if (changes.length) {
        await this.audit.record(
          {
            event: 'settings.schedule_updated',
            area: 'settings',
            entityType: 'schedule_settings',
            entityId: '1',
            entityLabel: 'Schedule settings',
            summary: `Changed the schedule settings: ${changes.map((c) => c.field).join(', ')}`,
            changes,
          },
          tx,
        );
      }
    });
    return this.view();
  }
}
