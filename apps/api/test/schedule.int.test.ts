import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, approveCloseout, createTestApp, deleteCloseouts } from './app';

/**
 * Phase 9: schedule tasks and milestones, planned and forecast dates, progress with delay
 * reasons, baselines (Director), alerts, the all-projects summary, export, settings, access rules
 * and the database guards.
 */

const PREFIX = 'zz.sch.';
const CODE = 'ZZS-';
// 07-12-2026, 10:00 in India.
const NOW = new Date('2026-12-07T04:30:00.000Z');
const clock = new FakeClock(NOW);
const setClock = (to: Date) => clock.advance(to.getTime() - clock.now().getTime());
/** 10:00 in India on a date. */
const onDay = (iso: string) => new Date(`${iso}T04:30:00.000Z`);

let app: INestApplication;
let prisma: PrismaService;
let seq = 0;
const http = () => request(app.getHttpServer());

interface Actor {
  id: string;
  token: string;
}

async function makeUser(role: string): Promise<Actor> {
  seq += 1;
  const user = await prisma.user.create({
    data: {
      username: `${PREFIX}${Date.now()}.${seq}`,
      displayName: `Schedule Tester ${seq}`,
      passwordHash: await hashPassword('river stone lantern 47', 12),
      roleKey: role,
      totpEnabledAt: new Date(),
    },
  });
  const { token } = await app.get(AuthService).openSession(user, 'mobile', {});
  return { id: user.id, token };
}

function as(actor: Actor) {
  const auth = (r: request.Test) =>
    r.set('Authorization', `Bearer ${actor.token}`).set('x-erp-client', 'mobile');
  return {
    get: (path: string) => auth(http().get(`/api${path}`)),
    post: (path: string, body: object) => auth(http().post(`/api${path}`)).send(body),
    patch: (path: string, body: object) => auth(http().patch(`/api${path}`)).send(body),
    put: (path: string, body: object) => auth(http().put(`/api${path}`)).send(body),
    delete: (path: string) => auth(http().delete(`/api${path}`)),
  };
}

let n = 0;
function newCode(): string {
  n += 1;
  return `${CODE}${String(Date.now() % 10000)}${n}`.slice(0, 12);
}

async function cleanup() {
  const ids = (
    await prisma.project.findMany({ where: { code: { startsWith: CODE } }, select: { id: true } })
  ).map((p) => p.id);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    await tx.scheduleUpdate.deleteMany({ where: { task: { projectId: { in: ids } } } });
    await tx.scheduleTask.deleteMany({ where: { projectId: { in: ids } } });
    await tx.scheduleBaseline.deleteMany({ where: { projectId: { in: ids } } });
    await tx.projectBlock.deleteMany({ where: { projectId: { in: ids } } });
    await tx.documentFolder.deleteMany({ where: { projectId: { in: ids } } });
    await deleteCloseouts(tx, ids);
    await tx.project.deleteMany({ where: { id: { in: ids } } });
  });
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  setClock(NOW);
}

beforeAll(async () => {
  app = await createTestApp({}, { clock });
  prisma = app.get(PrismaService);
  await cleanup();
});

afterEach(cleanup);

afterAll(async () => {
  await cleanup();
  await app.close();
});

async function newProject(planning: Actor, over: object = {}) {
  const res = await as(planning)
    .post('/projects', {
      code: newCode(),
      name: 'Schedule test',
      type: 'contract',
      city: 'Pune',
      estimatedStart: '2026-12-01',
      estimatedCompletion: '2027-03-31',
      ...over,
    })
    .expect(201);
  return {
    id: res.body.id as string,
    code: res.body.code as string,
    updatedAt: res.body.updatedAt as string,
  };
}

async function startProject(director: Actor, p: { id: string }, date = '2026-12-01') {
  const fresh = await prisma.project.findUniqueOrThrow({ where: { id: p.id } });
  await as(director)
    .post(`/projects/${p.id}/status`, {
      status: 'active',
      date,
      expectedUpdatedAt: fresh.updatedAt.toISOString(),
    })
    .expect(201);
}

interface Task {
  id: string;
  updatedAt: string;
  position: number;
  plannedStart: string;
  plannedFinish: string;
  forecastFinish: string;
  percentComplete: number;
  state: string;
  delayDays: number;
  delayReason: string | null;
  baselineVersion: number | null;
  alerts: { kind: string }[];
}

async function addTask(actor: Actor, projectId: string, body: object): Promise<Task> {
  const res = await as(actor).post('/schedule/tasks', { projectId, kind: 'task', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Task;
}

/** A senior planner (assigned to the project) proposes the next baseline; the Director approves. */
async function setBaseline(director: Actor, projectId: string, version: number, reason?: string) {
  const proposer = await makeUser('senior_planner');
  await prisma.projectAssignment.create({ data: { userId: proposer.id, projectId } });
  const proposed = await as(proposer).post('/schedule/baseline-proposals', {
    projectId,
    expectedBaselineVersion: version,
    ...(reason ? { reason } : {}),
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const res = await as(director).post(
    `/schedule/baseline-proposals/${proposed.body.pendingBaseline.id}/approve`,
    {},
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res;
}

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

describe('building a schedule', () => {
  it('adds tasks and milestones, keeps their order, edits planned dates and deletes', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);

    const bad = await as(planning).post('/schedule/tasks', {
      projectId: p.id,
      kind: 'task',
      name: 'Footings',
      plannedStart: '2026-12-10',
      plannedFinish: '2026-12-05',
    });
    expect(bad.status).toBe(400);

    const a = await addTask(planning, p.id, {
      name: 'Excavation',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-10',
    });
    expect(a).toMatchObject({
      position: 1,
      forecastFinish: '2026-12-10',
      state: 'not_started',
      baselineVersion: null,
      delayDays: 0,
    });
    // Not started and planned to start on 01-12: today (07-12) it is a late start.
    expect(a.alerts.map((x) => x.kind)).toEqual(['late_start']);
    const m = await addTask(planning, p.id, {
      kind: 'milestone',
      name: 'Plinth complete',
      plannedFinish: '2027-01-15',
      plannedStart: '2026-12-01', // ignored for a milestone
    });
    expect(m).toMatchObject({
      position: 2,
      plannedStart: '2027-01-15',
      plannedFinish: '2027-01-15',
    });
    const c = await addTask(planning, p.id, {
      name: 'Columns',
      plannedStart: '2026-12-11',
      plannedFinish: '2027-01-10',
    });
    expect((await lastAudit('schedule.taskcreated'))?.entityId).toBe(c.id);

    // Move "Columns" above the milestone.
    const moved = await as(planning)
      .post(`/schedule/tasks/${c.id}/move`, { direction: 'up' })
      .expect(201);
    expect(moved.body.map((t: Task) => t.id)).toEqual([a.id, c.id, m.id]);
    // Moving the first one up changes nothing.
    await as(planning).post(`/schedule/tasks/${a.id}/move`, { direction: 'up' }).expect(201);

    // Planned finish moves, and an on-time forecast moves with it.
    const fresh = (await as(planning).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    const cNow = fresh.tasks.find((t: Task) => t.id === c.id) as Task;
    const edited = await as(planning)
      .patch(`/schedule/tasks/${c.id}`, {
        plannedFinish: '2027-01-20',
        name: 'Columns and beams',
        expectedUpdatedAt: cNow.updatedAt,
      })
      .expect(200);
    expect(edited.body).toMatchObject({
      plannedFinish: '2027-01-20',
      forecastFinish: '2027-01-20',
      name: 'Columns and beams',
    });
    // A stale copy is refused.
    const stale = await as(planning).patch(`/schedule/tasks/${c.id}`, {
      name: 'Again',
      expectedUpdatedAt: cNow.updatedAt,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('SCHEDULE_CHANGED_SINCE_READ');
    // A milestone keeps one date.
    const two = await as(planning).patch(`/schedule/tasks/${m.id}`, {
      plannedStart: '2027-01-01',
      expectedUpdatedAt: (
        await prisma.scheduleTask.findUniqueOrThrow({ where: { id: m.id } })
      ).updatedAt.toISOString(),
    });
    expect(two.status).toBe(400);

    const view = (await as(planning).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    expect(view.completion).toMatchObject({
      scheduleFinish: '2027-01-20',
      forecastCompletion: '2027-01-20',
      // Planned completion is the project's estimated completion (31-03-2027): 70 days early.
      delayDays: -70,
      taskCount: 3,
      doneCount: 0,
      progressPercent: 0,
    });
    expect(view.baseline).toBeNull();
    expect(view.delayReasons).toContain('Rain or weather');

    await as(planning).delete(`/schedule/tasks/${a.id}`).expect(204);
    expect((await lastAudit('schedule.taskdeleted'))?.entityId).toBe(a.id);
    await as(planning).delete(`/schedule/tasks/${a.id}`).expect(404);
  });

  it('takes only an active block of the same project', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);
    const other = await newProject(planning);
    const block = await as(planning)
      .post(`/projects/${other.id}/blocks`, { code: 'T1', name: 'Tower 1', kind: 'tower' })
      .expect(201);
    const res = await as(planning).post('/schedule/tasks', {
      projectId: p.id,
      kind: 'task',
      name: 'Raft',
      blockId: block.body.id,
      plannedStart: '2026-12-10',
      plannedFinish: '2026-12-20',
    });
    expect(res.status).toBe(400);
    const own = await as(planning)
      .post(`/projects/${p.id}/blocks`, { code: 'T1', name: 'Tower 1', kind: 'tower' })
      .expect(201);
    const ok = await addTask(planning, p.id, {
      name: 'Raft',
      blockId: own.body.id,
      plannedStart: '2026-12-10',
      plannedFinish: '2026-12-20',
    });
    expect(ok).toMatchObject({ blockCode: 'T1' });
  });
});

describe('progress, forecasts and delay reasons', () => {
  it('records progress once the project has started, with reasons for delays and a history', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    const t = await addTask(planning, p.id, {
      name: 'Excavation',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-10',
    });

    const early = await as(planning).post(`/schedule/tasks/${t.id}/progress`, {
      percentComplete: 20,
      actualStart: '2026-12-02',
      expectedUpdatedAt: t.updatedAt,
    });
    expect(early.status).toBe(400);
    expect(early.body.code).toBe('SCHEDULE_PROGRESS_REFUSED');
    expect(early.body.message).toMatch(/started the project/);

    await startProject(director, p);
    const started = await as(planning)
      .post(`/schedule/tasks/${t.id}/progress`, {
        percentComplete: 20,
        actualStart: '2026-12-02',
        note: 'Started with two excavators',
        expectedUpdatedAt: t.updatedAt,
      })
      .expect(201);
    expect(started.body).toMatchObject({ state: 'in_progress', percentComplete: 20, alerts: [] });

    const noReason = await as(planning).post(`/schedule/tasks/${t.id}/progress`, {
      forecastFinish: '2026-12-14',
      expectedUpdatedAt: started.body.updatedAt,
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.message).toMatch(/delay reason/);
    const notInList = await as(planning).post(`/schedule/tasks/${t.id}/progress`, {
      forecastFinish: '2026-12-14',
      delayReason: 'Aliens',
      expectedUpdatedAt: started.body.updatedAt,
    });
    expect(notInList.status).toBe(400);

    const late = await as(planning)
      .post(`/schedule/tasks/${t.id}/progress`, {
        percentComplete: 45,
        forecastFinish: '2026-12-14',
        delayReason: 'Rain or weather',
        delayNote: 'Unseasonal rain for two days',
        expectedUpdatedAt: started.body.updatedAt,
      })
      .expect(201);
    expect(late.body).toMatchObject({ delayDays: 4, delayReason: 'Rain or weather' });
    expect(late.body.alerts.map((a: { kind: string }) => a.kind)).toEqual(['slipped']);
    const audit = await lastAudit('schedule.progress');
    expect(audit?.entityId).toBe(t.id);

    // The stale copy is refused.
    const stale = await as(planning).post(`/schedule/tasks/${t.id}/progress`, {
      percentComplete: 50,
      expectedUpdatedAt: started.body.updatedAt,
    });
    expect(stale.status).toBe(409);

    // Project picture: forecast completion stays inside the planned completion.
    let view = (await as(planning).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    expect(view.completion).toMatchObject({
      forecastCompletion: '2026-12-14',
      progressPercent: 45,
    });
    // Started, tasks exist, no baseline: an info alert for the project.
    expect(view.alerts.map((a: { kind: string }) => a.kind)).toEqual(['no_baseline', 'slipped']);

    // Days later: the forecast has passed -> overdue.
    setClock(onDay('2026-12-16'));
    const later = await makeUser('planning');
    await prisma.projectAssignment.create({ data: { userId: later.id, projectId: p.id } });
    view = (await as(later).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    expect(view.tasks[0].alerts.map((a: { kind: string }) => a.kind)).toEqual(['overdue']);
    // Recording progress now needs a new forecast (and, since it moves, the reason again).
    const needForecast = await as(later).post(`/schedule/tasks/${t.id}/progress`, {
      percentComplete: 80,
      expectedUpdatedAt: late.body.updatedAt,
    });
    expect(needForecast.status).toBe(400);
    expect(needForecast.body.message).toMatch(/new forecast/);
    const done = await as(later)
      .post(`/schedule/tasks/${t.id}/progress`, {
        actualFinish: '2026-12-15',
        delayReason: 'Labour shortage',
        expectedUpdatedAt: late.body.updatedAt,
      })
      .expect(201);
    expect(done.body).toMatchObject({
      state: 'done',
      percentComplete: 100,
      forecastFinish: '2026-12-15',
      delayDays: 5,
      alerts: [],
    });

    // Reopening needs a remark.
    const reopen = await as(later).post(`/schedule/tasks/${t.id}/progress`, {
      actualFinish: null,
      percentComplete: 90,
      forecastFinish: '2026-12-18',
      delayReason: 'Site condition',
      expectedUpdatedAt: done.body.updatedAt,
    });
    expect(reopen.status).toBe(400);
    expect(reopen.body.message).toMatch(/reopened/);

    const history = (await as(later).get(`/schedule/tasks/${t.id}/history`).expect(200)).body;
    expect(history.map((h: { percentAfter: number }) => h.percentAfter)).toEqual([100, 45, 20]);
    expect(history[2]).toMatchObject({
      kind: 'progress',
      note: 'Started with two excavators',
      byName: expect.stringMatching(/Schedule Tester/),
    });
    expect(history[1]).toMatchObject({
      forecastBefore: '2026-12-10',
      forecastAfter: '2026-12-14',
      delayReason: 'Rain or weather',
    });

    // A task with progress stays on record.
    const del = await as(later).delete(`/schedule/tasks/${t.id}`);
    expect(del.status).toBe(409);
    expect(del.body.code).toBe('SCHEDULE_DELETE_REFUSED');
  });

  it('refuses future actual dates and a start before the project', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    await startProject(director, p, '2026-12-03');
    const t = await addTask(planning, p.id, {
      name: 'Pile caps',
      plannedStart: '2026-12-05',
      plannedFinish: '2026-12-20',
    });
    const future = await as(planning).post(`/schedule/tasks/${t.id}/progress`, {
      percentComplete: 10,
      actualStart: '2026-12-08',
      expectedUpdatedAt: t.updatedAt,
    });
    expect(future.status).toBe(400);
    const before = await as(planning).post(`/schedule/tasks/${t.id}/progress`, {
      percentComplete: 10,
      actualStart: '2026-12-02',
      expectedUpdatedAt: t.updatedAt,
    });
    expect(before.status).toBe(400);
    expect(before.body.message).toMatch(/03-12-2026/);
  });

  it('flags stale tasks and milestones due soon, as the settings say', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    await startProject(director, p);
    const t = await addTask(planning, p.id, {
      name: 'Brickwork',
      plannedStart: '2026-12-01',
      plannedFinish: '2027-02-28',
    });
    await as(planning)
      .post(`/schedule/tasks/${t.id}/progress`, {
        percentComplete: 5,
        actualStart: '2026-12-01',
        expectedUpdatedAt: t.updatedAt,
      })
      .expect(201);
    const m = await addTask(planning, p.id, {
      kind: 'milestone',
      name: 'Slab cast',
      plannedFinish: '2026-12-30',
    });
    expect(m.alerts).toEqual([]);

    // 15 days with no progress (setting 14) and the milestone 7 days away (setting 7).
    setClock(onDay('2026-12-23'));
    const viewer = await makeUser('site');
    await prisma.projectAssignment.create({ data: { userId: viewer.id, projectId: p.id } });
    const view = (await as(viewer).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    const kinds = (id: string) =>
      view.tasks.find((x: Task) => x.id === id).alerts.map((a: { kind: string }) => a.kind);
    expect(kinds(t.id)).toEqual(['no_update']);
    expect(kinds(m.id)).toEqual(['due_soon']);

    const alerts = (await as(viewer).get(`/schedule/alerts?projectId=${p.id}`).expect(200)).body;
    expect(alerts.map((a: { kind: string }) => a.kind).sort()).toEqual([
      'due_soon',
      'no_baseline',
      'no_update',
    ]);
    expect(alerts[0]).toMatchObject({ projectCode: p.code });
  });
});

describe('baselines', () => {
  it('a senior planner proposes, the Director approves; planned dates are then fixed', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const senior = await makeUser('senior_planner');
    const p = await newProject(planning);
    await prisma.projectAssignment.create({ data: { userId: senior.id, projectId: p.id } });

    const empty = await as(senior).post('/schedule/baseline-proposals', {
      projectId: p.id,
      expectedBaselineVersion: 0,
    });
    expect(empty.status).toBe(409);
    expect(empty.body.code).toBe('SCHEDULE_BASELINE_REFUSED');

    const a = await addTask(planning, p.id, {
      name: 'Excavation',
      plannedStart: '2026-12-08',
      plannedFinish: '2026-12-20',
    });
    const b = await addTask(planning, p.id, {
      kind: 'milestone',
      name: 'Handover',
      plannedFinish: '2027-03-31',
    });

    // Plain Planning and the Director cannot propose; only a senior planner or project manager.
    await as(planning)
      .post('/schedule/baseline-proposals', { projectId: p.id, expectedBaselineVersion: 0 })
      .expect(403);
    await as(director)
      .post('/schedule/baseline-proposals', { projectId: p.id, expectedBaselineVersion: 0 })
      .expect(403);
    const proposed = await as(senior)
      .post('/schedule/baseline-proposals', { projectId: p.id, expectedBaselineVersion: 0 })
      .expect(201);
    expect(proposed.body.pendingBaseline).toMatchObject({
      version: 1,
      mayApprove: false,
      mayWithdraw: true,
    });
    expect(proposed.body.baseline).toBeNull();
    expect(proposed.body.alerts.map((x: { kind: string }) => x.kind)).toContain('baseline_pending');
    expect((await lastAudit('schedule.baselineproposed'))?.projectId).toBe(p.id);
    // One pending proposal at a time.
    const second = await as(senior).post('/schedule/baseline-proposals', {
      projectId: p.id,
      expectedBaselineVersion: 0,
    });
    expect(second.status).toBe(409);
    // The proposer cannot approve; Planning cannot approve.
    const id = proposed.body.pendingBaseline.id as string;
    await as(senior).post(`/schedule/baseline-proposals/${id}/approve`, {}).expect(403);
    await as(planning).post(`/schedule/baseline-proposals/${id}/approve`, {}).expect(403);

    const directorView = (await as(director).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    expect(directorView.pendingBaseline).toMatchObject({ mayApprove: true, mayWithdraw: false });
    const b1 = await as(director)
      .post(`/schedule/baseline-proposals/${id}/approve`, { note: 'Agreed' })
      .expect(201);
    expect(b1.body.baseline).toMatchObject({
      version: 1,
      taskCount: 2,
      scheduleFinish: '2027-03-31',
      reason: null,
      proposedByName: expect.stringMatching(/Schedule Tester/),
    });
    expect(b1.body.pendingBaseline).toBeNull();
    expect(b1.body.tasks.every((t: Task) => t.baselineVersion === 1)).toBe(true);
    expect((await lastAudit('schedule.baselineset'))?.entityId).toBe(p.id);
    // Decided once.
    const twice = await as(director).post(`/schedule/baseline-proposals/${id}/approve`, {});
    expect(twice.status).toBe(409);
    await expect(
      prisma.scheduleBaselineProposal.update({ where: { id }, data: { decisionNote: 'x' } }),
    ).rejects.toThrow(/decided/);

    // A proposal made against B0 is stale now.
    const stale = await as(senior).post('/schedule/baseline-proposals', {
      projectId: p.id,
      expectedBaselineVersion: 0,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('SCHEDULE_CHANGED_SINCE_READ');

    // Planned dates are fixed now (API and database), names still change.
    const aNow = b1.body.tasks.find((t: Task) => t.id === a.id) as Task;
    const locked = await as(planning).patch(`/schedule/tasks/${a.id}`, {
      plannedFinish: '2026-12-25',
      expectedUpdatedAt: aNow.updatedAt,
    });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('SCHEDULE_PLANNED_DATES_LOCKED');
    await as(planning)
      .patch(`/schedule/tasks/${a.id}`, {
        name: 'Excavation (all blocks)',
        expectedUpdatedAt: aNow.updatedAt,
      })
      .expect(200);
    await expect(
      prisma.scheduleTask.update({
        where: { id: a.id },
        data: { plannedFinish: new Date('2026-12-25') },
      }),
    ).rejects.toThrow(/baseline/);
    await expect(prisma.scheduleTask.delete({ where: { id: b.id } })).rejects.toThrow(/baseline/);
    const del = await as(planning).delete(`/schedule/tasks/${b.id}`);
    expect(del.status).toBe(409);

    // Slip: forecast 10 days late with a reason; a task added after the baseline is still free.
    const slipped = await as(planning)
      .post(`/schedule/tasks/${a.id}/progress`, {
        forecastFinish: '2026-12-30',
        delayReason: 'Drawings or design not ready',
        expectedUpdatedAt: (
          await prisma.scheduleTask.findUniqueOrThrow({ where: { id: a.id } })
        ).updatedAt.toISOString(),
      })
      .expect(201);
    expect(slipped.body.delayDays).toBe(10);
    const c = await addTask(planning, p.id, {
      name: 'Late addition',
      plannedStart: '2027-01-01',
      plannedFinish: '2027-01-31',
    });
    expect(c.baselineVersion).toBeNull();
    await as(planning)
      .patch(`/schedule/tasks/${c.id}`, {
        plannedFinish: '2027-02-10',
        expectedUpdatedAt: c.updatedAt,
      })
      .expect(200);

    // Re-baselining needs a reason, moves planned to the forecast and clears the reason.
    const noReason = await as(senior).post('/schedule/baseline-proposals', {
      projectId: p.id,
      expectedBaselineVersion: 1,
    });
    expect(noReason.status).toBe(400);
    const b2 = await setBaseline(director, p.id, 1, 'Revised drawings issued');
    expect(b2.body.baseline).toMatchObject({
      version: 2,
      reason: 'Revised drawings issued',
      taskCount: 3,
    });
    expect(b2.body.baselines.map((x: { version: number }) => x.version)).toEqual([2, 1]);
    const a2 = b2.body.tasks.find((t: Task) => t.id === a.id) as Task;
    // Not started: start and finish both move 10 days.
    expect(a2).toMatchObject({
      plannedStart: '2026-12-18',
      plannedFinish: '2026-12-30',
      delayDays: 0,
      delayReason: null,
      baselineVersion: 2,
    });
    const history = (await as(planning).get(`/schedule/tasks/${a.id}/history`).expect(200)).body;
    expect(history[0]).toMatchObject({
      kind: 'baseline',
      plannedFinishBefore: '2026-12-20',
      plannedFinishAfter: '2026-12-30',
      note: 'Baseline B2: Revised drawings issued',
    });
  });

  it('sends a proposal back with a reason, lets only its proposer withdraw, and hides other projects', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const pm = await makeUser('project_manager');
    const other = await makeUser('senior_planner');
    const outsider = await makeUser('senior_planner');
    const p = await newProject(planning);
    for (const u of [pm, other]) {
      await prisma.projectAssignment.create({ data: { userId: u.id, projectId: p.id } });
    }
    await addTask(planning, p.id, {
      kind: 'milestone',
      name: 'Handover',
      plannedFinish: '2027-03-31',
    });

    // Unassigned: the project is hidden.
    await as(outsider)
      .post('/schedule/baseline-proposals', { projectId: p.id, expectedBaselineVersion: 0 })
      .expect(404);

    const first = await as(pm)
      .post('/schedule/baseline-proposals', {
        projectId: p.id,
        expectedBaselineVersion: 0,
        reason: 'Plan agreed with client',
      })
      .expect(201);
    const id1 = first.body.pendingBaseline.id as string;
    expect(first.body.pendingBaseline.reason).toBe('Plan agreed with client');
    // A rejection needs a reason; the proposer cannot reject their own.
    await as(director).post(`/schedule/baseline-proposals/${id1}/reject`, {}).expect(400);
    await as(pm).post(`/schedule/baseline-proposals/${id1}/reject`, { reason: 'x' }).expect(403);
    const rejected = await as(director)
      .post(`/schedule/baseline-proposals/${id1}/reject`, { reason: 'Handover date too early' })
      .expect(201);
    expect(rejected.body.pendingBaseline).toBeNull();
    expect(rejected.body.baseline).toBeNull();
    expect(rejected.body.lastRejection).toMatchObject({ reason: 'Handover date too early' });
    expect((await lastAudit('schedule.baselinerejected'))?.projectId).toBe(p.id);

    // Propose again; another planner cannot withdraw it, the proposer can.
    const second = await as(pm)
      .post('/schedule/baseline-proposals', { projectId: p.id, expectedBaselineVersion: 0 })
      .expect(201);
    const id2 = second.body.pendingBaseline.id as string;
    expect(
      (await as(other).get(`/schedule?projectId=${p.id}`).expect(200)).body.pendingBaseline,
    ).toMatchObject({ mayWithdraw: false, mayApprove: false });
    const notMine = await as(other).post(`/schedule/baseline-proposals/${id2}/withdraw`, {});
    expect(notMine.status).toBe(403);
    const withdrawn = await as(pm)
      .post(`/schedule/baseline-proposals/${id2}/withdraw`, {})
      .expect(201);
    expect(withdrawn.body.pendingBaseline).toBeNull();
    expect((await lastAudit('schedule.baselinewithdrawn'))?.projectId).toBe(p.id);
    // A withdrawn proposal cannot be approved.
    const late = await as(director).post(`/schedule/baseline-proposals/${id2}/approve`, {});
    expect(late.status).toBe(409);
    const missing = await as(director).post(
      '/schedule/baseline-proposals/00000000-0000-0000-0000-000000000000/approve',
      {},
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('SCHEDULE_PROPOSAL_NOT_FOUND');
  });

  it('fixes the plan as it stands at the first baseline, keeping a recorded delay', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    const t = await addTask(planning, p.id, {
      name: 'Raft',
      plannedStart: '2026-12-08',
      plannedFinish: '2026-12-20',
    });
    // Forecasts can move while the project is planned.
    await as(planning)
      .post(`/schedule/tasks/${t.id}/progress`, {
        forecastFinish: '2026-12-26',
        delayReason: 'Statutory approval pending',
        expectedUpdatedAt: t.updatedAt,
      })
      .expect(201);
    const b1 = await setBaseline(director, p.id, 0);
    expect(b1.body.tasks[0]).toMatchObject({
      plannedFinish: '2026-12-20',
      forecastFinish: '2026-12-26',
      delayDays: 6,
      delayReason: 'Statutory approval pending',
      baselineVersion: 1,
    });
    expect(b1.body.baseline.scheduleFinish).toBe('2026-12-20');
  });

  it('still edits a task whose block was switched off later', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);
    const block = await as(planning)
      .post(`/projects/${p.id}/blocks`, { code: 'T1', name: 'Tower 1', kind: 'tower' })
      .expect(201);
    const t = await addTask(planning, p.id, {
      name: 'Raft',
      blockId: block.body.id,
      plannedStart: '2026-12-08',
      plannedFinish: '2026-12-20',
    });
    await prisma.projectBlock.update({ where: { id: block.body.id }, data: { active: false } });
    await as(planning)
      .patch(`/schedule/tasks/${t.id}`, {
        name: 'Raft, tower 1',
        blockId: block.body.id,
        expectedUpdatedAt: t.updatedAt,
      })
      .expect(200);
  });

  it('keeps history and baselines append-only and the delay rule in the database', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    await startProject(director, p);
    const t = await addTask(planning, p.id, {
      name: 'Raft',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-31',
    });
    await as(planning)
      .post(`/schedule/tasks/${t.id}/progress`, {
        percentComplete: 10,
        actualStart: '2026-12-01',
        expectedUpdatedAt: t.updatedAt,
      })
      .expect(201);
    await setBaseline(director, p.id, 0);
    await expect(
      prisma.scheduleUpdate.updateMany({ where: { taskId: t.id }, data: { note: 'x' } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.scheduleBaseline.deleteMany({ where: { projectId: p.id } }),
    ).rejects.toThrow(/append-only/);
    // A late forecast without a reason, or 100% without a finish date, is refused by the database.
    await expect(
      prisma.scheduleTask.update({
        where: { id: t.id },
        data: { forecastFinish: new Date('2027-01-05') },
      }),
    ).rejects.toThrow(/schedule_tasks_delay_check/);
    await expect(
      prisma.scheduleTask.update({ where: { id: t.id }, data: { percentComplete: 100 } }),
    ).rejects.toThrow(/schedule_tasks_done_check/);
  });
});

describe('access, completed projects, summary, export and settings', () => {
  it('lets Site view only, hides unassigned projects, keeps Admin out and freezes completed projects', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);
    const t = await addTask(planning, p.id, {
      name: 'Excavation',
      plannedStart: '2026-12-08',
      plannedFinish: '2026-12-20',
    });

    const site = await makeUser('site');
    await as(site).get(`/schedule?projectId=${p.id}`).expect(404);
    await prisma.projectAssignment.create({ data: { userId: site.id, projectId: p.id } });
    await as(site).get(`/schedule?projectId=${p.id}`).expect(200);
    await as(site)
      .post('/schedule/tasks', {
        projectId: p.id,
        kind: 'milestone',
        name: 'X',
        plannedFinish: '2026-12-31',
      })
      .expect(403);
    await as(site)
      .post(`/schedule/tasks/${t.id}/progress`, {
        percentComplete: 5,
        expectedUpdatedAt: t.updatedAt,
      })
      .expect(403);

    const outsider = await makeUser('planning');
    await as(outsider).get(`/schedule/tasks/${t.id}/history`).expect(404);
    await as(outsider).delete(`/schedule/tasks/${t.id}`).expect(404);
    const admin = await makeUser('admin');
    await as(admin).get(`/schedule?projectId=${p.id}`).expect(403);

    // Summary: Planning sees its project; the outsider does not.
    const summary = (await as(planning).get('/schedule/summary').expect(200)).body;
    expect(summary.find((r: { projectId: string }) => r.projectId === p.id)).toMatchObject({
      code: p.code,
      plannedCompletion: '2027-03-31',
      forecastCompletion: '2026-12-20',
      taskCount: 1,
      baselineVersion: null,
    });
    const outsiderSummary = (await as(outsider).get('/schedule/summary').expect(200)).body;
    expect(
      outsiderSummary.find((r: { projectId: string }) => r.projectId === p.id),
    ).toBeUndefined();

    // Export (Planning has export; Site does not).
    const csv = await as(planning).get(`/schedule/export?projectId=${p.id}`).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Planned start');
    expect(csv.text).toContain('08-12-2026');
    expect((await lastAudit('schedule.exported'))?.projectId).toBe(p.id);
    await as(site).get(`/schedule/export?projectId=${p.id}`).expect(403);

    // Completed: frozen, and no alerts.
    await approveCloseout(prisma, p.id);
    await prisma.project.update({ where: { id: p.id }, data: { status: 'COMPLETED' } });
    const frozen = await as(planning).patch(`/schedule/tasks/${t.id}`, {
      name: 'Y',
      expectedUpdatedAt: t.updatedAt,
    });
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe('SCHEDULE_LOCKED');
    await as(planning)
      .post('/schedule/tasks', {
        projectId: p.id,
        kind: 'milestone',
        name: 'X',
        plannedFinish: '2026-12-31',
      })
      .expect(409);
    const pm = await makeUser('project_manager');
    await prisma.projectAssignment.create({ data: { userId: pm.id, projectId: p.id } });
    await as(pm)
      .post('/schedule/baseline-proposals', { projectId: p.id, expectedBaselineVersion: 0 })
      .expect(409);
    const view = (await as(planning).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    expect(view.locked).toBe(true);
    expect(view.alerts).toEqual([]);
  });

  it('changes the delay reasons and alert windows (Admin), audited, and uses them', async () => {
    const admin = await makeUser('admin');
    const before = (await as(admin).get('/admin/settings/schedule').expect(200)).body;
    expect(before).toMatchObject({ dueSoonDays: 7, staleDays: 14 });
    try {
      const bad = await as(admin).put('/admin/settings/schedule', { ...before, delayReasons: [] });
      expect(bad.status).toBe(400);
      const saved = await as(admin)
        .put('/admin/settings/schedule', {
          delayReasons: ['Monsoon', 'Other'],
          dueSoonDays: 10,
          staleDays: 7,
        })
        .expect(200);
      expect(saved.body).toMatchObject({ delayReasons: ['Monsoon', 'Other'], dueSoonDays: 10 });
      expect((await lastAudit('settings.schedule_updated'))?.summary).toMatch(/delayReasons/);

      const planning = await makeUser('planning');
      await as(planning).get('/admin/settings/schedule').expect(403);
      const p = await newProject(planning);
      const t = await addTask(planning, p.id, {
        name: 'Raft',
        plannedStart: '2026-12-08',
        plannedFinish: '2026-12-20',
      });
      await as(planning)
        .post(`/schedule/tasks/${t.id}/progress`, {
          forecastFinish: '2026-12-24',
          delayReason: 'Rain or weather',
          expectedUpdatedAt: t.updatedAt,
        })
        .expect(400);
      await as(planning)
        .post(`/schedule/tasks/${t.id}/progress`, {
          forecastFinish: '2026-12-24',
          delayReason: 'Monsoon',
          expectedUpdatedAt: t.updatedAt,
        })
        .expect(201);
    } finally {
      await prisma.scheduleSettings.update({
        where: { id: 1 },
        data: {
          delayReasons: before.delayReasons,
          dueSoonDays: before.dueSoonDays,
          staleDays: before.staleDays,
        },
      });
    }
  });
});

describe('demo data', () => {
  it('seeds PRJ-001 with a baselined schedule whose handover is forecast late', async () => {
    const director = await makeUser('director');
    const p = await prisma.project.findUnique({ where: { code: 'PRJ-001' } });
    if (!p) return; // not seeded in this database
    const view = (await as(director).get(`/schedule?projectId=${p.id}`).expect(200)).body;
    expect(view.baseline).toMatchObject({ version: 1, setByName: 'Demo Director', taskCount: 8 });
    expect(view.completion).toMatchObject({
      forecastCompletion: '2027-04-10',
      delayDays: 10,
      doneCount: 4,
    });
    const kinds = view.alerts.map((a: { kind: string }) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(['completion_late', 'slipped', 'late_start']));
  });
});
