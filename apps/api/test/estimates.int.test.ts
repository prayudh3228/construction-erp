import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { Prisma } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, approveCloseout, createTestApp, deleteCloseouts } from './app';

/**
 * Phase 8: estimate versions (blank, from the approved BOQ, copies), editing a draft, submitting,
 * approval under the dated approval limits (single and chain), returning and withdrawing, the
 * budget baseline by cost code with comparisons, exports, access rules and the database guards.
 */

const PREFIX = 'zz.est.';
const CODE = 'ZZE-';
const ROLE = 'zz_est_all';
// 07-12-2026, 10:00 in India.
const NOW = new Date('2026-12-07T04:30:00.000Z');
const clock = new FakeClock(NOW);
const CHAIN_FROM = new Date('2031-01-01T00:00:00.000Z');

const setClock = (to: Date) => clock.advance(to.getTime() - clock.now().getTime());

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
      displayName: `Estimate Tester ${seq}`,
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
    await tx.estimateApproval.deleteMany({ where: { estimate: { projectId: { in: ids } } } });
    await tx.estimateLine.deleteMany({ where: { estimate: { projectId: { in: ids } } } });
    await tx.estimate.deleteMany({ where: { projectId: { in: ids } } });
    await tx.boqItem.deleteMany({ where: { boq: { projectId: { in: ids } } } });
    await tx.boq.deleteMany({ where: { projectId: { in: ids } } });
    await tx.documentFolder.deleteMany({ where: { projectId: { in: ids } } });
    await tx.costCode.deleteMany({ where: { projectId: { in: ids } } });
    await deleteCloseouts(tx, ids);
    await tx.project.deleteMany({ where: { id: { in: ids } } });
  });
  await prisma.approvalPolicyVersion.deleteMany({
    where: { subject: 'estimate', effectiveFrom: CHAIN_FROM },
  });
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  setClock(NOW);
}

beforeAll(async () => {
  app = await createTestApp({}, { clock });
  prisma = app.get(PrismaService);
  await cleanup();
  await prisma.role.deleteMany({ where: { key: ROLE } });
  // Every estimates action, so one person can raise AND try to approve their own estimate.
  await prisma.role.create({
    data: {
      key: ROLE,
      name: 'ZZ estimates all',
      requiresMfa: false,
      allProjects: true,
      permissions: {
        create: [
          ...['view', 'create', 'edit', 'approve', 'delete', 'export'].map((action) => ({
            module: 'estimates',
            action,
          })),
          { module: 'projects', action: 'view' },
        ],
      },
    },
  });
});

afterEach(cleanup);

afterAll(async () => {
  await cleanup();
  await prisma.role.deleteMany({ where: { key: ROLE } });
  await app.close();
});

async function newProject(planning: Actor) {
  const res = await as(planning)
    .post('/projects', { code: newCode(), name: 'Estimate test', type: 'contract', city: 'Pune' })
    .expect(201);
  return { id: res.body.id as string, code: res.body.code as string };
}

/** Standard cost codes by code (the seeded demo list). */
async function codes(...wanted: string[]): Promise<Record<string, string>> {
  const rows = await prisma.costCode.findMany({
    where: { projectId: null, code: { in: wanted } },
  });
  return Object.fromEntries(rows.map((r) => [r.code, r.id]));
}

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

type Summary = { id: string; updatedAt: string; status: string; total: string; version: number };

async function detail(actor: Actor, id: string) {
  return (await as(actor).get(`/estimates/${id}`).expect(200)).body;
}

/** A draft with priced lines, submitted and approved by the Director: the budget baseline. */
async function approvedEstimate(
  planning: Actor,
  director: Actor,
  projectId: string,
  lines: { code: string; quantity: string; rate: string }[],
) {
  const c = await codes(...lines.map((l) => l.code));
  const draft = (await as(planning).post('/estimates', { projectId, source: 'blank' }).expect(201))
    .body as Summary;
  const added = await as(planning)
    .post(`/estimates/${draft.id}/lines`, {
      expectedUpdatedAt: draft.updatedAt,
      lines: lines.map((l) => ({
        costCodeId: c[l.code],
        description: `Work on ${l.code}`,
        unit: 'cum',
        quantity: l.quantity,
        rate: l.rate,
      })),
    })
    .expect(201);
  const submitted = (
    await as(planning)
      .post(`/estimates/${draft.id}/submit`, { expectedUpdatedAt: added.body.estimateUpdatedAt })
      .expect(201)
  ).body as Summary;
  const approved = (
    await as(director)
      .post(`/estimates/${draft.id}/approve`, { expectedUpdatedAt: submitted.updatedAt })
      .expect(201)
  ).body as Summary;
  expect(approved.status).toBe('approved');
  return approved;
}

describe('editing a draft', () => {
  it('adds, changes and removes lines, keeping amounts and the total exact', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);
    const c = await codes('02.01', '03.01');
    const created = await as(planning)
      .post('/estimates', { projectId: p.id, source: 'blank' })
      .expect(201);
    expect(created.body).toMatchObject({
      version: 1,
      title: 'Estimate V1',
      status: 'draft',
      total: '0',
      lineCount: 0,
      sourceLabel: 'Blank',
    });
    expect((await lastAudit('estimate.created'))?.entityId).toBe(created.body.id);

    // 12.5 cum x ₹5,450.00 = ₹68,125.00; 0.001 x ₹5.00 = 0.5 paise -> 1 paisa (half up).
    const added = await as(planning)
      .post(`/estimates/${created.body.id}/lines`, {
        expectedUpdatedAt: created.body.updatedAt,
        lines: [
          {
            costCodeId: c['03.01'],
            itemRef: '2.1',
            description: 'PCC 1:4:8',
            unit: 'Cu.M.',
            quantity: '12.5',
            rate: '545000',
          },
          {
            costCodeId: c['02.01'],
            description: 'Token excavation',
            unit: 'cum',
            quantity: '0.001',
            rate: '500',
          },
          { costCodeId: null, description: 'Unpriced', unit: 'LS', quantity: '1', rate: null },
        ],
      })
      .expect(201);
    expect(added.body.lines.map((l: { amount: string | null }) => l.amount)).toEqual([
      '6812500',
      '1',
      null,
    ]);
    expect(added.body.lines[0]).toMatchObject({ unit: 'cum', quantity: '12.500', position: 1 });
    expect(added.body.total).toBe('6812501');

    // The old read time is refused.
    await as(planning)
      .patch(`/estimates/${created.body.id}`, {
        title: 'Late',
        expectedUpdatedAt: created.body.updatedAt,
      })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ESTIMATE_CHANGED_SINCE_READ'));

    const first = added.body.lines[0];
    const changed = await as(planning)
      .patch(`/estimates/${created.body.id}/lines/${first.id}`, {
        quantity: '10',
        expectedUpdatedAt: added.body.estimateUpdatedAt,
      })
      .expect(200);
    expect(changed.body.lines[0].amount).toBe('5450000');
    expect(changed.body.total).toBe('5450001');

    // Heading codes cannot be booked to.
    const heading = await codes('02');
    await as(planning)
      .patch(`/estimates/${created.body.id}/lines/${first.id}`, {
        costCodeId: heading['02'],
        expectedUpdatedAt: changed.body.estimateUpdatedAt,
      })
      .expect(400);

    const removed = await as(planning)
      .delete(
        `/estimates/${created.body.id}/lines/${first.id}?expectedUpdatedAt=${encodeURIComponent(changed.body.estimateUpdatedAt)}`,
      )
      .expect(200);
    expect(removed.body.total).toBe('1');
    const d = await detail(planning, created.body.id);
    // The lines after it moved up.
    expect(d.lines.map((l: { position: number }) => l.position)).toEqual([1, 2]);
    expect(d.submitProblems).toEqual(['Line 2: choose a cost code.', 'Line 2: enter the rate.']);
    expect(d.byCostCode.map((g: { code: string | null }) => g.code)).toEqual(['02.01', null]);
    expect(d.approval).toBeNull();
  });

  it('starts from the approved BOQ without its tender rates, and copies earlier versions', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    const c = await codes('02.01', '03.02');
    await as(planning)
      .post('/estimates', { projectId: p.id, source: 'boq' })
      .expect(409)
      .expect((r) => expect(r.body.message).toMatch(/no approved BOQ/));

    const boq = await prisma.boq.create({
      data: { projectId: p.id, revision: 0, title: 'BOQ R0' },
    });
    await prisma.boqItem.createMany({
      data: [
        { boqId: boq.id, position: 1, kind: 'heading', level: 1, description: 'Earthwork' },
        {
          boqId: boq.id,
          position: 2,
          kind: 'item',
          itemRef: '1.1',
          description: 'Excavation',
          unit: 'cum',
          quantity: new Prisma.Decimal('4200'),
          ratePaise: 31000n,
          amountPaise: 130200000n,
          costCodeId: c['02.01'],
        },
        {
          boqId: boq.id,
          position: 3,
          kind: 'item',
          itemRef: '2.1',
          description: 'RCC M25',
          unit: 'cum',
          quantity: new Prisma.Decimal('100.5'),
          costCodeId: c['03.02'],
        },
      ],
    });
    await prisma.boq.update({
      where: { id: boq.id },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });

    const fromBoq = await as(planning)
      .post('/estimates', { projectId: p.id, source: 'boq', title: 'From tender' })
      .expect(201);
    expect(fromBoq.body).toMatchObject({ sourceLabel: 'BOQ R0', lineCount: 2, total: '0' });
    const d = await detail(planning, fromBoq.body.id);
    expect(
      d.lines.map((l: { itemRef: string; quantity: string; rate: string | null }) => [
        l.itemRef,
        l.quantity,
        l.rate,
      ]),
    ).toEqual([
      ['1.1', '4200.000', null],
      ['2.1', '100.500', null],
    ]);

    // One version in progress at a time.
    await as(planning)
      .post('/estimates', { projectId: p.id, source: 'blank' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ESTIMATE_CREATE_REFUSED'));

    // Not ready: no rates.
    const refused = await as(planning)
      .post(`/estimates/${fromBoq.body.id}/submit`, { expectedUpdatedAt: d.updatedAt })
      .expect(409);
    expect(refused.body.details).toEqual([
      'Line 1 (1.1): enter the rate.',
      'Line 2 (2.1): enter the rate.',
    ]);

    let at = d.updatedAt as string;
    for (const [i, rate] of [
      [0, '25000'],
      [1, '700000'],
    ] as const) {
      const r = await as(planning)
        .patch(`/estimates/${fromBoq.body.id}/lines/${d.lines[i].id}`, {
          rate,
          expectedUpdatedAt: at,
        })
        .expect(200);
      at = r.body.estimateUpdatedAt;
    }
    const sub = await as(planning)
      .post(`/estimates/${fromBoq.body.id}/submit`, { expectedUpdatedAt: at })
      .expect(201);
    await as(director)
      .post(`/estimates/${fromBoq.body.id}/approve`, { expectedUpdatedAt: sub.body.updatedAt })
      .expect(201);

    const copy = await as(planning)
      .post('/estimates', {
        projectId: p.id,
        source: 'estimate',
        sourceEstimateId: fromBoq.body.id,
      })
      .expect(201);
    // 4200 x ₹250 = ₹10,50,000; 100.5 x ₹7,000 = ₹7,03,500; total ₹17,53,500.
    expect(copy.body).toMatchObject({
      version: 2,
      sourceLabel: 'Copy of V1',
      lineCount: 2,
      total: '175350000',
      status: 'draft',
    });
  });
});

describe('approval and the budget baseline', () => {
  it('Planning submits, the Director approves, and the new baseline supersedes the old', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    // 02.01: 1000 x ₹300 = ₹3,00,000; 03.02: 50 x ₹7,000 = ₹3,50,000.
    const v1 = await approvedEstimate(planning, director, p.id, [
      { code: '02.01', quantity: '1000', rate: '30000' },
      { code: '03.02', quantity: '50', rate: '700000' },
    ]);
    expect(v1.total).toBe('65000000');
    const approvedAudit = await lastAudit('estimate.approved');
    expect(approvedAudit?.entityId).toBe(v1.id);

    const d1 = await detail(director, v1.id);
    expect(d1.approval).toMatchObject({
      mode: 'single',
      steps: [{ roleNames: ['Director'] }],
      nextRoleNames: [],
      mayApprove: false,
    });
    expect(d1.approval.given).toHaveLength(1);
    expect(d1.estimateDate).toBe('2026-12-07');

    // The budget: headings roll up.
    const b1 = (await as(planning).get(`/budgets?projectId=${p.id}`).expect(200)).body;
    expect(b1.total).toBe('65000000');
    expect(b1.baseline.id).toBe(v1.id);
    expect(b1.rows.map((r: { code: string; amount: string }) => [r.code, r.amount])).toEqual([
      ['02', '30000000'],
      ['02.01', '30000000'],
      ['03', '35000000'],
      ['03.02', '35000000'],
    ]);

    // V2: copy, change, submit; Planning cannot approve; the Director can.
    const v2 = (
      await as(planning)
        .post('/estimates', { projectId: p.id, source: 'estimate', sourceEstimateId: v1.id })
        .expect(201)
    ).body as Summary;
    const d2 = await detail(planning, v2.id);
    const line = d2.lines.find((l: { costCode: string }) => l.costCode === '02.01');
    const ch = await as(planning)
      .patch(`/estimates/${v2.id}/lines/${line.id}`, {
        quantity: '1200',
        expectedUpdatedAt: d2.updatedAt,
      })
      .expect(200);
    const sub = (
      await as(planning)
        .post(`/estimates/${v2.id}/submit`, { expectedUpdatedAt: ch.body.estimateUpdatedAt })
        .expect(201)
    ).body as Summary;
    // Submitted lines are locked.
    await as(planning)
      .patch(`/estimates/${v2.id}/lines/${line.id}`, {
        quantity: '1',
        expectedUpdatedAt: sub.updatedAt,
      })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ESTIMATE_LOCKED'));
    await as(planning)
      .post(`/estimates/${v2.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
      .expect(403);
    const asPlanning = await detail(planning, v2.id);
    expect(asPlanning.approval).toMatchObject({ mayApprove: false, nextRoleNames: ['Director'] });
    expect((await detail(director, v2.id)).approval.mayApprove).toBe(true);

    await as(director)
      .post(`/estimates/${v2.id}/approve`, { expectedUpdatedAt: sub.updatedAt, note: 'OK' })
      .expect(201);
    const list = (await as(planning).get(`/estimates?projectId=${p.id}`).expect(200)).body;
    expect(list.map((e: Summary) => [e.version, e.status])).toEqual([
      [2, 'approved'],
      [1, 'superseded'],
    ]);

    // Compare with V1: 02.01 went up by 200 x ₹300 = ₹60,000.
    const b2 = (await as(planning).get(`/budgets?projectId=${p.id}&compareTo=${v1.id}`).expect(200))
      .body;
    expect(b2.total).toBe('71000000');
    expect(b2.compareTotal).toBe('65000000');
    expect(b2.rows.find((r: { code: string }) => r.code === '02.01')).toMatchObject({
      amount: '36000000',
      compareAmount: '30000000',
      change: '6000000',
    });
    expect(b2.history.map((h: Summary) => h.version)).toEqual([2, 1]);
    await as(planning).get(`/budgets?projectId=${p.id}&compareTo=${v2.id}x`).expect(400);

    const summary = (await as(planning).get('/budgets/summary').expect(200)).body;
    expect(summary.find((s: { projectId: string }) => s.projectId === p.id)).toMatchObject({
      baselineVersion: 2,
      baselineTotal: '71000000',
      pendingVersion: null,
    });

    // The database refuses changes to an approved or superseded version.
    await expect(
      prisma.estimate.update({ where: { id: v2.id }, data: { title: 'Changed' } }),
    ).rejects.toThrow();
    await expect(prisma.estimate.delete({ where: { id: v1.id } })).rejects.toThrow();
    await expect(
      prisma.estimateLine.updateMany({ where: { estimateId: v1.id }, data: { description: 'x' } }),
    ).rejects.toThrow();
    await expect(
      prisma.estimateApproval.deleteMany({ where: { estimateId: v2.id } }),
    ).rejects.toThrow();
  });

  it('returns to draft with a reason, withdraws, and deletes only drafts', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const p = await newProject(planning);
    const c = await codes('02.01');
    const draft = (
      await as(planning).post('/estimates', { projectId: p.id, source: 'blank' }).expect(201)
    ).body as Summary;
    const added = await as(planning)
      .post(`/estimates/${draft.id}/lines`, {
        expectedUpdatedAt: draft.updatedAt,
        lines: [
          { costCodeId: c['02.01'], description: 'Dig', unit: 'cum', quantity: '10', rate: '100' },
        ],
      })
      .expect(201);
    let sub = (
      await as(planning)
        .post(`/estimates/${draft.id}/submit`, { expectedUpdatedAt: added.body.estimateUpdatedAt })
        .expect(201)
    ).body as Summary;
    await as(planning).delete(`/estimates/${draft.id}`).expect(409);
    await as(director)
      .post(`/estimates/${draft.id}/return`, { expectedUpdatedAt: sub.updatedAt, reason: ' ' })
      .expect(400);
    expect((await detail(director, draft.id)).approval).toMatchObject({
      mayApprove: true,
      mayReturn: true,
    });
    expect((await detail(planning, draft.id)).approval).toMatchObject({
      mayApprove: false,
      mayReturn: false,
    });
    // A stale read is refused for approvals too.
    await as(director)
      .post(`/estimates/${draft.id}/approve`, { expectedUpdatedAt: draft.updatedAt })
      .expect(409);
    const back = (
      await as(director)
        .post(`/estimates/${draft.id}/return`, {
          expectedUpdatedAt: sub.updatedAt,
          reason: 'Rates look low',
        })
        .expect(201)
    ).body;
    expect(back).toMatchObject({
      status: 'draft',
      returnReason: 'Rates look low',
      estimateDate: null,
    });

    sub = (
      await as(planning)
        .post(`/estimates/${draft.id}/submit`, { expectedUpdatedAt: back.updatedAt })
        .expect(201)
    ).body;
    expect((await prisma.estimate.findUniqueOrThrow({ where: { id: draft.id } })).round).toBe(2);
    const withdrawn = (
      await as(planning)
        .post(`/estimates/${draft.id}/withdraw`, { expectedUpdatedAt: sub.updatedAt })
        .expect(201)
    ).body;
    expect(withdrawn).toMatchObject({ status: 'draft', returnReason: null });
    expect((await lastAudit('estimate.withdrawn'))?.entityId).toBe(draft.id);

    // Planning has delete on estimates by default.
    await as(planning).delete(`/estimates/${draft.id}`).expect(204);
    expect(await prisma.estimate.count({ where: { id: draft.id } })).toBe(0);
  });

  it('refuses approval by the person who raised it, and follows chain limits step by step', async () => {
    const all = await makeUser(ROLE);
    let planning = await makeUser('planning');
    const p = await newProject(planning);
    const c = await codes('02.01');

    const draft = (
      await as(all).post('/estimates', { projectId: p.id, source: 'blank' }).expect(201)
    ).body as Summary;
    const added = await as(all)
      .post(`/estimates/${draft.id}/lines`, {
        expectedUpdatedAt: draft.updatedAt,
        lines: [
          { costCodeId: c['02.01'], description: 'Dig', unit: 'cum', quantity: '10', rate: '100' },
        ],
      })
      .expect(201);
    const sub = (
      await as(all)
        .post(`/estimates/${draft.id}/submit`, { expectedUpdatedAt: added.body.estimateUpdatedAt })
        .expect(201)
    ).body as Summary;
    // Not the Director's level in the default limits, and their own document.
    await as(all)
      .post(`/estimates/${draft.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('APPROVAL_REFUSED'));
    await as(planning)
      .post(`/estimates/${draft.id}/withdraw`, { expectedUpdatedAt: sub.updatedAt })
      .expect(201);
    await as(all).delete(`/estimates/${draft.id}`).expect(204);

    // Chain limits from 01-01-2031: Planning up to ₹1,000, then the Director.
    await prisma.approvalPolicyVersion.create({
      data: {
        subject: 'estimate',
        effectiveFrom: CHAIN_FROM,
        mode: 'chain',
        selfApproval: false,
        note: 'ZZ test',
        levels: {
          create: [
            { position: 1, roleKey: ROLE, upToPaise: 100000n },
            { position: 2, roleKey: 'director', upToPaise: null },
          ],
        },
      },
    });
    setClock(new Date('2031-01-02T04:30:00.000Z'));
    const other = await makeUser(ROLE);
    // Sessions opened before the clock moved have timed out; the new Planning user needs the project.
    planning = await makeUser('planning');
    const director = await makeUser('director');
    await prisma.projectAssignment.create({ data: { userId: planning.id, projectId: p.id } });
    const v = (
      await as(planning).post('/estimates', { projectId: p.id, source: 'blank' }).expect(201)
    ).body as Summary;
    const a = await as(planning)
      .post(`/estimates/${v.id}/lines`, {
        expectedUpdatedAt: v.updatedAt,
        lines: [
          {
            costCodeId: c['02.01'],
            description: 'Dig',
            unit: 'cum',
            quantity: '100',
            rate: '5000',
          },
        ],
      })
      .expect(201);
    const s = (
      await as(planning)
        .post(`/estimates/${v.id}/submit`, { expectedUpdatedAt: a.body.estimateUpdatedAt })
        .expect(201)
    ).body as Summary;
    // ₹5,000 needs both steps, in order: the Director cannot go first.
    await as(director)
      .post(`/estimates/${v.id}/approve`, { expectedUpdatedAt: s.updatedAt })
      .expect(403);
    const step1 = (
      await as(other)
        .post(`/estimates/${v.id}/approve`, { expectedUpdatedAt: s.updatedAt })
        .expect(201)
    ).body as Summary;
    expect(step1.status).toBe('submitted');
    expect((await lastAudit('estimate.approvalgiven'))?.entityId).toBe(v.id);
    const mid = await detail(director, v.id);
    expect(mid.approval).toMatchObject({
      mode: 'chain',
      nextRoleNames: ['Director'],
      mayApprove: true,
    });
    const done = (
      await as(director)
        .post(`/estimates/${v.id}/approve`, { expectedUpdatedAt: step1.updatedAt })
        .expect(201)
    ).body as Summary;
    expect(done.status).toBe('approved');
  });
});

describe('access, completed projects and export', () => {
  it('hides other projects, keeps Admin out, refuses completed projects and exports CSV', async () => {
    const planning = await makeUser('planning');
    const stranger = await makeUser('planning');
    const admin = await makeUser('admin');
    const director = await makeUser('director');
    const p = await newProject(planning);
    const v1 = await approvedEstimate(planning, director, p.id, [
      { code: '02.01', quantity: '3', rate: '12345' },
    ]);

    await as(stranger).get(`/estimates/${v1.id}`).expect(404);
    await as(stranger).get(`/estimates?projectId=${p.id}`).expect(404);
    await as(stranger).get(`/budgets?projectId=${p.id}`).expect(404);
    const strangerSummary = (await as(stranger).get('/budgets/summary').expect(200)).body;
    expect(strangerSummary.some((s: { projectId: string }) => s.projectId === p.id)).toBe(false);
    await as(admin).get(`/estimates?projectId=${p.id}`).expect(403);

    const csv = await as(planning).get(`/estimates/${v1.id}/export`).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    // 3 x ₹123.45 = ₹370.35
    expect(csv.text).toContain('370.35');
    expect((await lastAudit('estimate.exported'))?.entityId).toBe(v1.id);
    const budgetCsv = await as(director).get(`/budgets/export?projectId=${p.id}`).expect(200);
    expect(budgetCsv.text).toContain('02.01');
    expect((await lastAudit('budget.exported'))?.projectId).toBe(p.id);

    // Another project's version cannot be copied or compared, even when both are visible.
    const q = await newProject(planning);
    await as(planning)
      .post('/estimates', { projectId: q.id, source: 'estimate', sourceEstimateId: v1.id })
      .expect(404);
    await as(planning).get(`/budgets?projectId=${q.id}&compareTo=${v1.id}`).expect(404);

    // A version submitted before completion cannot become the baseline afterwards.
    const c = await codes('02.01');
    const v2 = (
      await as(planning)
        .post('/estimates', { projectId: p.id, source: 'estimate', sourceEstimateId: v1.id })
        .expect(201)
    ).body as Summary;
    const s2 = (
      await as(planning)
        .post(`/estimates/${v2.id}/submit`, { expectedUpdatedAt: v2.updatedAt })
        .expect(201)
    ).body as Summary;
    expect(c['02.01']).toBeDefined();
    await approveCloseout(prisma, p.id);
    await prisma.project.update({ where: { id: p.id }, data: { status: 'COMPLETED' } });
    await as(director)
      .post(`/estimates/${v2.id}/approve`, { expectedUpdatedAt: s2.updatedAt })
      .expect(409)
      .expect((r) => expect(r.body.message).toMatch(/completed/));
    await as(planning)
      .post('/estimates', { projectId: p.id, source: 'blank' })
      .expect(409)
      .expect((r) => expect(r.body.message).toMatch(/completed/));
  });
});
