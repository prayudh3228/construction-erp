import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, createTestApp } from './app';

/**
 * Phase 10: indents. Drafts raised by Site, Stores or Purchase (others' drafts only with edit),
 * the budget check against the approved estimate and other live indents, the over-budget rule
 * (top approver, warn, block), numbering at first submission, approval under the dated indent
 * limits, return, reject, withdraw, cancel, export, access rules and the database guards.
 */

const PREFIX = 'zz.ind.';
const CODE = 'ZZI-';
// 08-12-2026, 10:00 in India.
const NOW = new Date('2026-12-08T04:30:00.000Z');
const clock = new FakeClock(NOW);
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
      displayName: `Indent Tester ${seq}`,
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
    await tx.indentApproval.deleteMany({ where: { indent: { projectId: { in: ids } } } });
    await tx.indentLine.deleteMany({ where: { indent: { projectId: { in: ids } } } });
    await tx.indent.deleteMany({ where: { projectId: { in: ids } } });
    await tx.estimateApproval.deleteMany({ where: { estimate: { projectId: { in: ids } } } });
    await tx.estimateLine.deleteMany({ where: { estimate: { projectId: { in: ids } } } });
    await tx.estimate.deleteMany({ where: { projectId: { in: ids } } });
    await tx.numberCounter.deleteMany({ where: { scopeKey: { in: ids } } });
    await tx.issuedNumber.deleteMany({ where: { number: { startsWith: `IND/${CODE}` } } });
    await tx.projectBlock.deleteMany({ where: { projectId: { in: ids } } });
    await tx.documentFolder.deleteMany({ where: { projectId: { in: ids } } });
    await tx.costCode.deleteMany({ where: { projectId: { in: ids } } });
    await tx.project.deleteMany({ where: { id: { in: ids } } });
  });
  await prisma.purchaseSettings.update({
    where: { id: 1 },
    data: { indentOverBudget: 'top_approver' },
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

interface Team {
  planning: Actor;
  director: Actor;
  site: Actor;
  purchase: Actor;
}

async function team(): Promise<Team> {
  return {
    planning: await makeUser('planning'),
    director: await makeUser('director'),
    site: await makeUser('site'),
    purchase: await makeUser('purchase'),
  };
}

/** A project made by Planning, with the given people assigned. */
async function newProject(planning: Actor, assign: Actor[] = []) {
  const res = await as(planning)
    .post('/projects', { code: newCode(), name: 'Indent test', type: 'contract', city: 'Pune' })
    .expect(201);
  const id = res.body.id as string;
  if (assign.length) {
    await prisma.projectAssignment.createMany({
      data: assign.map((a) => ({ userId: a.id, projectId: id })),
    });
  }
  return { id, code: res.body.code as string };
}

/** Standard cost codes by code (the seeded demo list). */
async function codes(...wanted: string[]): Promise<Record<string, string>> {
  const rows = await prisma.costCode.findMany({ where: { projectId: null, code: { in: wanted } } });
  return Object.fromEntries(rows.map((r) => [r.code, r.id]));
}

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

/** An approved estimate (the budget baseline): one line per code, quantity 1 at the rate. */
async function baseline(t: Team, projectId: string, budget: Record<string, string>) {
  const c = await codes(...Object.keys(budget));
  const draft = (
    await as(t.planning).post('/estimates', { projectId, source: 'blank' }).expect(201)
  ).body;
  const added = await as(t.planning)
    .post(`/estimates/${draft.id}/lines`, {
      expectedUpdatedAt: draft.updatedAt,
      lines: Object.entries(budget).map(([code, rate]) => ({
        costCodeId: c[code],
        description: `Budget ${code}`,
        unit: 'LS',
        quantity: '1',
        rate,
      })),
    })
    .expect(201);
  const submitted = (
    await as(t.planning)
      .post(`/estimates/${draft.id}/submit`, { expectedUpdatedAt: added.body.estimateUpdatedAt })
      .expect(201)
  ).body;
  await as(t.director)
    .post(`/estimates/${draft.id}/approve`, { expectedUpdatedAt: submitted.updatedAt })
    .expect(201);
}

type Line = { code: string; quantity: string; rate: string | null; description?: string };

async function draftIndent(by: Actor, projectId: string, lines: Line[], extra: object = {}) {
  const c = await codes(...lines.map((l) => l.code));
  const res = await as(by)
    .post('/indents', {
      projectId,
      requiredBy: '2026-12-20',
      purpose: 'Slab casting',
      lines: lines.map((l) => ({
        costCodeId: c[l.code] ?? null,
        description: l.description ?? `Material for ${l.code}`,
        unit: 'bags',
        quantity: l.quantity,
        rate: l.rate,
      })),
      ...extra,
    })
    .expect(201);
  return res.body as { id: string; updatedAt: string; total: string; status: string };
}

async function detail(actor: Actor, id: string) {
  return (await as(actor).get(`/indents/${id}`).expect(200)).body;
}

async function submit(actor: Actor, id: string, status: number, reason?: string) {
  const d = await detail(actor, id);
  return as(actor)
    .post(`/indents/${id}/submit`, {
      expectedUpdatedAt: d.updatedAt,
      ...(reason ? { overBudgetReason: reason } : {}),
    })
    .expect(status);
}

describe('raising and editing a draft', () => {
  it('saves lines with exact amounts; the raiser and Purchase edit it, others cannot', async () => {
    const t = await team();
    const otherSite = await makeUser('site');
    const outsider = await makeUser('site');
    const p = await newProject(t.planning, [t.site, t.purchase, otherSite]);
    // 250 bags x ₹385.00 = ₹96,250.00; 2.375 x ₹62,450.50 = ₹1,48,319.94 (half up).
    const draft = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '250', rate: '38500' },
      { code: '03.01', quantity: '2.375', rate: '6245050' },
    ]);
    expect(draft).toMatchObject({ status: 'draft', number: null, total: '24456994' });
    expect((await lastAudit('indent.created'))?.entityId).toBe(draft.id);

    const d = await detail(t.purchase, draft.id);
    expect(d.lines.map((l: { amount: string }) => l.amount)).toEqual(['9625000', '14831994']);
    expect(d.lines[0].unit).toBe('bag');
    expect(d.can).toMatchObject({ edit: true, submit: true, delete: true, cancel: false });

    // Purchase (indents edit) changes a line; the total follows.
    const changed = await as(t.purchase)
      .patch(`/indents/${draft.id}/lines/${d.lines[0].id}`, {
        expectedUpdatedAt: d.updatedAt,
        quantity: '300',
      })
      .expect(200);
    expect(changed.body.total).toBe(String(300n * 38500n + 14831994n));

    // Another Site engineer on the project sees it but may not change it.
    const theirs = await detail(otherSite, draft.id);
    expect(theirs.can.edit).toBe(false);
    const refused = await as(otherSite)
      .patch(`/indents/${draft.id}`, {
        expectedUpdatedAt: changed.body.indentUpdatedAt,
        priority: 'urgent',
      })
      .expect(403);
    expect(refused.body.code).toBe('INDENT_NOT_YOURS');
    await as(otherSite).delete(`/indents/${draft.id}`).expect(403);
    // Someone not on the project does not see it at all.
    await as(outsider).get(`/indents/${draft.id}`).expect(404);
    expect((await as(outsider).get(`/indents`).expect(200)).body).toEqual([]);

    // A stale write is refused.
    await as(t.site)
      .patch(`/indents/${draft.id}`, { expectedUpdatedAt: d.updatedAt, priority: 'urgent' })
      .expect(409);

    // Remove a line: positions close up.
    const fresh = await detail(t.site, draft.id);
    await as(t.site)
      .delete(
        `/indents/${draft.id}/lines/${fresh.lines[0].id}?expectedUpdatedAt=${fresh.updatedAt}`,
      )
      .expect(200);
    const after = await detail(t.site, draft.id);
    expect(after.lines.map((l: { position: number }) => l.position)).toEqual([1]);
    expect(after.total).toBe('14831994');

    // The raiser deletes a draft never submitted.
    await as(t.site).delete(`/indents/${draft.id}`).expect(204);
    expect((await lastAudit('indent.deleted'))?.entityId).toBe(draft.id);
  });

  it('checks dates, blocks, cost codes and the project state', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site]);
    const other = await newProject(t.planning, [t.site]);
    const block = await prisma.projectBlock.create({
      data: { projectId: other.id, code: 'T1', name: 'Tower 1', kind: 'tower' },
    });
    const c = await codes('03', '03.01');
    const base = { projectId: p.id, requiredBy: '2026-12-20' };
    const bad = await as(t.site)
      .post('/indents', {
        ...base,
        requiredBy: '2026-12-07',
        blockId: block.id,
        lines: [
          { costCodeId: c['03'], description: 'Cement', unit: 'bag', quantity: '1', rate: '1' },
        ],
      })
      .expect(400);
    expect(bad.body.details).toEqual([
      'requiredBy: Choose today or a later date.',
      'blockId: There is no such block in this project.',
      'lines.0.costCodeId: This cost code is a heading or switched off; use a code under it.',
    ]);
    await as(t.site)
      .post('/indents', { ...base, requiredBy: '2029-12-20' })
      .expect(400);
    // Another person's role without indents create: 403 at the door.
    await as(t.planning).post('/indents', base).expect(403);

    // Draft with problems shows them; submit refuses with the same list.
    const draft = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '0', rate: null }]);
    const d = await detail(t.site, draft.id);
    expect(d.submitProblems).toEqual([
      'Line 1: enter a quantity above zero.',
      'Line 1: enter the estimated rate.',
    ]);
    const refused = await submit(t.site, draft.id, 409);
    expect(refused.body.code).toBe('INDENT_SUBMIT_REFUSED');

    // A project on hold takes no new indents.
    await prisma.project.update({ where: { id: p.id }, data: { status: 'ON_HOLD' } });
    const held = await as(t.site).post('/indents', base).expect(409);
    expect(held.body.code).toBe('INDENT_CREATE_REFUSED');
  });
});

describe('budget check and approval', () => {
  it('numbers at submission and routes within budget to Planning (up to ₹5 lakh)', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site]);
    // Budget for PCC: ₹10,00,000.
    await baseline(t, p.id, { '03.01': '100000000' });
    // ₹4,00,000 of cement.
    const draft = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '1000', rate: '40000' },
    ]);
    const live = await detail(t.planning, draft.id);
    expect(live.budget).toMatchObject({
      hasBaseline: true,
      overBudget: false,
      amountsVisible: true,
    });
    expect(live.budget.rows[0]).toMatchObject({
      code: '03.01',
      budget: '100000000',
      committed: '0',
      thisIndent: '40000000',
      remaining: '60000000',
      status: 'within',
    });
    // Site cannot read budget amounts (no estimates view), only the status.
    const siteView = await detail(t.site, draft.id);
    expect(siteView.budget.amountsVisible).toBe(false);
    expect(siteView.budget.rows[0]).toMatchObject({
      budget: null,
      committed: null,
      remaining: null,
      thisIndent: '40000000',
      status: 'within',
    });

    const submitted = (await submit(t.site, draft.id, 201)).body;
    expect(submitted).toMatchObject({
      status: 'submitted',
      overBudget: false,
      indentDate: '2026-12-08',
    });
    expect(submitted.number).toBe(`IND/${p.code}/2026-27/0001`);
    const audit = await lastAudit('indent.submitted');
    expect(audit?.details).toMatchObject({
      overBudget: false,
      steps: [['planning', 'senior_planner', 'project_manager', 'director']],
    });

    // Lines are locked now, also in the database.
    const d = await detail(t.planning, draft.id);
    expect(d.approval).toMatchObject({
      amount: '40000000',
      routeAmount: '40000000',
      topApproverForBudget: false,
      nextRoleNames: ['Planning', 'Senior planner', 'Project manager', 'Director'],
      mayApprove: true,
      mayDecide: true,
    });
    await as(t.site)
      .patch(`/indents/${draft.id}/lines/${d.lines[0].id}`, {
        expectedUpdatedAt: d.updatedAt,
        quantity: '1',
      })
      .expect(409);
    await expect(
      prisma.indentLine.update({ where: { id: d.lines[0].id }, data: { remarks: 'sneaky' } }),
    ).rejects.toThrow(/cannot change/);

    // The raiser (Site) holds no approve; Planning approves.
    await as(t.site)
      .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: d.updatedAt })
      .expect(403);
    const approved = await as(t.planning)
      .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: d.updatedAt, note: 'OK' })
      .expect(201);
    expect(approved.body).toMatchObject({ status: 'approved' });
    expect((await lastAudit('indent.approved'))?.entityId).toBe(draft.id);
    // Approved: the database refuses to move it anywhere but cancelled.
    await expect(
      prisma.indent.update({ where: { id: draft.id }, data: { status: 'DRAFT' } }),
    ).rejects.toThrow(/only be cancelled/);

    // The next indent of the project counts the approved one as committed: ₹7,00,000 more is
    // over the ₹6,00,000 left by ₹1,00,000.
    const next = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '1000', rate: '70000' },
    ]);
    const check = (await detail(t.planning, next.id)).budget.rows[0];
    expect(check).toMatchObject({
      committed: '40000000',
      thisIndent: '70000000',
      remaining: '-10000000',
      status: 'over',
    });
  });

  it('sends an over-budget indent to the top approver, with a reason', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site]);
    // No approved estimate: every code is "no budget".
    const draft = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '10', rate: '38500' },
    ]);
    const d = await detail(t.site, draft.id);
    expect(d.budget).toMatchObject({ hasBaseline: false, overBudget: true });
    expect(d.budget.rows[0].status).toBe('no_budget');
    expect(d.overBudgetRule).toBe('top_approver');

    const noReason = await submit(t.site, draft.id, 409);
    expect(noReason.body.details).toEqual(['overBudgetReason: Say why it is needed.']);
    const submitted = (await submit(t.site, draft.id, 201, 'Budget revision pending')).body;
    expect(submitted.overBudget).toBe(true);

    const view = await detail(t.planning, submitted.id);
    expect(view.approval).toMatchObject({
      amount: '385000',
      routeAmount: String(250_000_000n + 1n),
      topApproverForBudget: true,
      nextRoleNames: ['Director'],
      mayApprove: false,
      mayDecide: false,
    });
    expect(view.overBudgetReason).toBe('Budget revision pending');
    expect(view.budgetAtSubmit.overBudget).toBe(true);
    // ₹3,850 is inside Planning's ₹5 lakh, but over budget it needs the Director.
    await as(t.planning)
      .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: view.updatedAt })
      .expect(403);
    await as(t.director)
      .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: view.updatedAt })
      .expect(201);
  });

  it('senior planners and project managers approve within their limits (Q12)', async () => {
    const t = await team();
    const senior = await makeUser('senior_planner');
    const pm = await makeUser('project_manager');
    const p = await newProject(t.planning, [t.site, senior, pm]);
    await baseline(t, p.id, { '03.01': '500000000' });
    // ₹8,00,000: over Planning's ₹5 lakh, inside the Senior planner's ₹10 lakh.
    const eight = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '1', rate: '80000000' },
    ]);
    await submit(t.site, eight.id, 201);
    const d8 = await detail(senior, eight.id);
    expect(d8.approval).toMatchObject({
      nextRoleNames: ['Senior planner', 'Project manager', 'Director'],
      mayApprove: true,
    });
    await as(t.planning)
      .post(`/indents/${eight.id}/approve`, { expectedUpdatedAt: d8.updatedAt })
      .expect(403);
    await as(senior)
      .post(`/indents/${eight.id}/approve`, { expectedUpdatedAt: d8.updatedAt })
      .expect(201);
    // ₹20,00,000: only the Project manager or the Director.
    const twenty = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '1', rate: '200000000' },
    ]);
    await submit(t.site, twenty.id, 201);
    const d20 = await detail(pm, twenty.id);
    expect(d20.approval.nextRoleNames).toEqual(['Project manager', 'Director']);
    await as(senior)
      .post(`/indents/${twenty.id}/approve`, { expectedUpdatedAt: d20.updatedAt })
      .expect(403);
    const ok = await as(pm)
      .post(`/indents/${twenty.id}/approve`, { expectedUpdatedAt: d20.updatedAt })
      .expect(201);
    expect(ok.body.status).toBe('approved');
    // ₹25,00,000 is inside the Project manager's limit, but only ₹22 lakh of the ₹50 lakh
    // budget is left, so it goes to the Director.
    const over = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '1', rate: '250000000' },
    ]);
    await submit(t.site, over.id, 201, 'Extra floor');
    expect((await detail(pm, over.id)).approval).toMatchObject({
      nextRoleNames: ['Director'],
      topApproverForBudget: true,
      mayApprove: false,
    });
  });

  it('lists the material list for anyone who can see indents', async () => {
    const t = await team();
    const hr = await makeUser('hr');
    const res = await as(t.site).get('/materials').expect(200);
    expect(res.body.length).toBeGreaterThan(20);
    expect(res.body).toContainEqual(
      expect.objectContaining({
        name: 'Cement OPC 53 grade',
        unit: 'bag',
        category: 'Cement and concrete',
      }),
    );
    await as(hr).get('/materials').expect(403);
  });

  it('follows the over-budget setting: warn keeps the normal route, block refuses', async () => {
    const t = await team();
    const admin = await makeUser('admin');
    const p = await newProject(t.planning, [t.site]);
    await as(t.site).put('/admin/settings/purchase', { indentOverBudget: 'warn' }).expect(403);
    const set = await as(admin)
      .put('/admin/settings/purchase', { indentOverBudget: 'warn' })
      .expect(200);
    expect(set.body).toMatchObject({ indentOverBudget: 'warn' });
    expect((await lastAudit('settings.purchase_updated'))?.changes).toEqual([
      { field: 'indentOverBudget', from: 'top_approver', to: 'warn' },
    ]);

    const warned = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '1', rate: '100' }]);
    await submit(t.site, warned.id, 201, 'Urgent pour');
    const w = await detail(t.planning, warned.id);
    expect(w.approval).toMatchObject({ topApproverForBudget: false, mayApprove: true });

    await as(admin).put('/admin/settings/purchase', { indentOverBudget: 'block' }).expect(200);
    const blocked = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '1', rate: '100' },
    ]);
    expect((await detail(t.site, blocked.id)).submitProblems).toEqual([
      'The indent is over budget, and over-budget indents cannot be submitted (Admin > Settings > Purchase).',
    ]);
    const refused = await submit(t.site, blocked.id, 409, 'Please');
    expect(refused.body.message).toContain('cannot be submitted');
  });
});

describe('returning, rejecting, withdrawing and cancelling', () => {
  it('keeps the number through a return and resubmission; reject is final', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase]);
    await baseline(t, p.id, { '03.01': '100000000' });
    const draft = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '1', rate: '1000' }]);
    const first = (await submit(t.site, draft.id, 201)).body;

    // Withdraw by the submitter, before any approval.
    await as(t.site)
      .post(`/indents/${draft.id}/withdraw`, { expectedUpdatedAt: first.updatedAt })
      .expect(201);
    const again = (await submit(t.site, draft.id, 201)).body;
    expect(again.number).toBe(first.number);

    // Planning returns it with a reason; the number stays, it cannot be deleted now.
    await as(t.planning)
      .post(`/indents/${draft.id}/return`, { expectedUpdatedAt: again.updatedAt, reason: ' ' })
      .expect(400);
    const returned = (
      await as(t.planning)
        .post(`/indents/${draft.id}/return`, {
          expectedUpdatedAt: again.updatedAt,
          reason: 'Use 43 grade',
        })
        .expect(201)
    ).body;
    expect(returned).toMatchObject({
      status: 'draft',
      number: first.number,
      reason: 'Use 43 grade',
    });
    const del = await as(t.site).delete(`/indents/${draft.id}`).expect(409);
    expect(del.body.message).toContain('Cancel it instead');

    const third = (await submit(t.site, draft.id, 201)).body;
    expect(third.number).toBe(first.number);
    const rejected = (
      await as(t.planning)
        .post(`/indents/${draft.id}/reject`, {
          expectedUpdatedAt: third.updatedAt,
          reason: 'Not needed',
        })
        .expect(201)
    ).body;
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'Not needed' });
    expect(rejected.closedByName).toMatch(/Indent Tester/);
    await as(t.purchase)
      .post(`/indents/${draft.id}/cancel`, { expectedUpdatedAt: rejected.updatedAt, reason: 'x' })
      .expect(409);
    await expect(
      prisma.indent.update({ where: { id: draft.id }, data: { purpose: 'changed' } }),
    ).rejects.toThrow(/rejected or cancelled/);
    // A rejected indent commits nothing.
    const next = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '1', rate: '1' }]);
    expect((await detail(t.planning, next.id)).budget.rows[0].committed).toBe('0');
  });

  it('no withdrawal after a first approval; cancelling an approved indent frees its budget', async () => {
    // Sessions expire with a jump in time, so everyone signs in after it.
    setClock(new Date('2031-02-03T04:30:00.000Z'));
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase]);
    await baseline(t, p.id, { '03.01': '100000000' });
    // Chain from 2031: Planning then Director for every amount.
    await prisma.approvalPolicyVersion.create({
      data: {
        subject: 'indent',
        effectiveFrom: new Date('2031-01-01T00:00:00.000Z'),
        mode: 'chain',
        selfApproval: false,
        levels: {
          create: [
            { position: 1, roleKey: 'planning', upToPaise: 100_000_000n },
            { position: 2, roleKey: 'director', upToPaise: null },
          ],
        },
      },
    });
    try {
      const draft = await draftIndent(
        t.site,
        p.id,
        [{ code: '03.01', quantity: '1', rate: '150000000' }],
        { requiredBy: '2031-02-10' },
      );
      // ₹15,00,000 over the ₹10,00,000 budget, chain mode: every level signs.
      const sub = (await submit(t.site, draft.id, 201, 'Extra floor')).body;
      expect(sub.number).toBe(`IND/${p.code}/2030-31/0001`);
      const one = (
        await as(t.planning)
          .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
          .expect(201)
      ).body;
      expect(one.status).toBe('submitted');
      const w = await as(t.site)
        .post(`/indents/${draft.id}/withdraw`, { expectedUpdatedAt: one.updatedAt })
        .expect(409);
      expect(w.body.message).toContain('already approved part');
      const done = (
        await as(t.director)
          .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: one.updatedAt })
          .expect(201)
      ).body;
      expect(done.status).toBe('approved');

      // Site may not cancel an approved indent; Purchase may, with the reason.
      await as(t.site)
        .post(`/indents/${draft.id}/cancel`, { expectedUpdatedAt: done.updatedAt, reason: 'x' })
        .expect(403);
      const cancelled = (
        await as(t.purchase)
          .post(`/indents/${draft.id}/cancel`, {
            expectedUpdatedAt: done.updatedAt,
            reason: 'Design changed',
          })
          .expect(201)
      ).body;
      expect(cancelled).toMatchObject({ status: 'cancelled', reason: 'Design changed' });
      expect((await lastAudit('indent.cancelled'))?.entityId).toBe(draft.id);
      const next = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '1', rate: '1' }], {
        requiredBy: '2031-02-10',
      });
      expect((await detail(t.planning, next.id)).budget.rows[0].committed).toBe('0');
    } finally {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        // Replica mode skips the cascade, so the levels go first (no orphan levels left).
        const where = { subject: 'indent', effectiveFrom: new Date('2031-01-01T00:00:00.000Z') };
        await tx.approvalLevel.deleteMany({ where: { version: where } });
        await tx.approvalPolicyVersion.deleteMany({ where });
      });
    }
  });
});

describe('lists, export and access', () => {
  it('lists across visible projects with filters and exports one row per line', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase]);
    const q = await newProject(t.planning, [t.purchase]);
    const a = await draftIndent(t.site, p.id, [
      { code: '03.01', quantity: '2', rate: '100', description: 'Cement, "OPC" 53' },
      { code: '02.01', quantity: '1', rate: null },
    ]);
    await draftIndent(t.purchase, q.id, [{ code: '03.01', quantity: '1', rate: '5' }]);

    const mine = (await as(t.site).get('/indents').expect(200)).body;
    expect(mine.map((i: { id: string }) => i.id)).toEqual([a.id]);
    expect(mine[0]).toMatchObject({ projectCode: p.code, lineCount: 2, total: '200' });
    const all = (await as(t.purchase).get('/indents').expect(200)).body;
    expect(all).toHaveLength(2);
    expect((await as(t.purchase).get(`/indents?projectId=${q.id}`).expect(200)).body).toHaveLength(
      1,
    );
    expect((await as(t.purchase).get('/indents?status=approved').expect(200)).body).toHaveLength(0);
    await as(t.site).get(`/indents?projectId=${q.id}`).expect(404);

    await as(t.site).get(`/indents/export?projectId=${p.id}`).expect(403);
    const csv = await as(t.purchase).get(`/indents/export?projectId=${p.id}`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.trim().split(/\r?\n/);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"Cement, ""OPC"" 53"');
    expect(lines[2]).toContain('02.01');
    expect((await lastAudit('indent.exported'))?.projectId).toBe(p.id);

    // Roles without indents view are refused at the door.
    const finance = await makeUser('finance');
    await as(finance).get('/indents').expect(403);
  });
});

describe('edge cases', () => {
  it('refuses stale and unseen requests; after a change of limits an approver can still return it', async () => {
    const t = await team();
    const outsider = await makeUser('planning');
    const p = await newProject(t.planning, [t.site]);
    await baseline(t, p.id, { '03.01': '100000000' });
    const draft = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '1', rate: '100' }]);
    const stale = draft.updatedAt;
    await as(t.site)
      .patch(`/indents/${draft.id}`, { expectedUpdatedAt: stale, purpose: 'Changed' })
      .expect(200);
    await as(t.site).post(`/indents/${draft.id}/submit`, { expectedUpdatedAt: stale }).expect(409);
    const sub = (await submit(t.site, draft.id, 201)).body;
    // Not on the project: the indent does not exist for them.
    await as(outsider)
      .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
      .expect(404);

    // New limits from today replace the ones the indent was routed by.
    const today = new Date('2026-12-08T00:00:00.000Z');
    await prisma.approvalPolicyVersion.create({
      data: {
        subject: 'indent',
        effectiveFrom: today,
        mode: 'single',
        selfApproval: false,
        levels: { create: [{ position: 1, roleKey: 'director', upToPaise: null }] },
      },
    });
    try {
      const refused = await as(t.planning)
        .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
        .expect(409);
      expect(refused.body.message).toContain('approval limits for indents changed');
      expect((await detail(t.planning, draft.id)).approval.mayDecide).toBe(true);
      const back = await as(t.planning)
        .post(`/indents/${draft.id}/return`, {
          expectedUpdatedAt: sub.updatedAt,
          reason: 'Limits changed',
        })
        .expect(201);
      expect(back.body).toMatchObject({ status: 'draft', number: sub.number });
    } finally {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        const where = { subject: 'indent', effectiveFrom: today };
        await tx.approvalLevel.deleteMany({ where: { version: where } });
        await tx.approvalPolicyVersion.deleteMany({ where });
      });
    }
  });

  it('the database refuses an empty submission and approvals outside the current round', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site]);
    const empty = await draftIndent(t.site, p.id, []);
    await expect(
      prisma.indent.update({
        where: { id: empty.id },
        data: {
          status: 'SUBMITTED',
          number: `IND/${p.code}/X`,
          indentDate: new Date(),
          submittedAt: new Date(),
          approvalPolicyId: empty.id,
          routeAmountPaise: 0n,
          overBudget: false,
          budgetCheck: {},
        },
      }),
    ).rejects.toThrow(/at least one line/);
    const draft = await draftIndent(t.site, p.id, [{ code: '03.01', quantity: '1', rate: '1' }]);
    await submit(t.site, draft.id, 201, 'No budget yet');
    await expect(
      prisma.indentApproval.create({
        data: {
          indentId: draft.id,
          round: 7,
          step: 1,
          userId: t.director.id,
          userName: 'x',
          roleKey: 'director',
          roleName: 'Director',
        },
      }),
    ).rejects.toThrow(/current round/);
  });
});
