import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, approveCloseout, createTestApp, deleteCloseouts } from './app';

/**
 * Project master, blocks and cost codes (Phase 5): validation, assignment (404 for projects
 * outside it), status changes, stale edits, deletes, CSV exports and the audit trail.
 */

const PREFIX = 'zz.projects.';
const CODE = 'ZZP-';
const COST = 'Z9'; // standard test cost codes start with this
// 01-12-2026, 10:00 in India.
const clock = new FakeClock(new Date('2026-12-01T04:30:00.000Z'));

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
      displayName: `Projects Tester ${seq}`,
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
  return `${CODE}${String(Date.now() % 100000)}${n}`.slice(0, 12);
}

const PROJECT = {
  name: 'Test Towers',
  type: 'contract',
  city: 'Pune',
  stateCode: '27',
  clientName: 'Demo Client',
  estimatedStart: '2026-12-15',
  estimatedCompletion: '2028-03-31',
};

async function cleanup() {
  const projects = await prisma.project.findMany({
    where: { code: { startsWith: CODE } },
    select: { id: true },
  });
  const ids = projects.map((p) => p.id);
  // Children before headings.
  for (const level of [4, 3, 2, 1]) {
    const rows = await prisma.costCode.findMany({
      where: { OR: [{ projectId: { in: ids } }, { code: { startsWith: COST } }] },
    });
    const at = rows.filter((r) => r.code.split('.').length === level).map((r) => r.id);
    await prisma.costCode.deleteMany({ where: { id: { in: at } } });
  }
  await prisma.projectBlock.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.numberCounter.deleteMany({ where: { scopeKey: { in: ids } } });
  await prisma.documentFolder.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.$transaction((tx) => deleteCloseouts(tx, ids));
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
}

beforeAll(async () => {
  app = await createTestApp({}, { clock });
  prisma = app.get(PrismaService);
  await cleanup();
});

afterEach(cleanup);

afterAll(async () => {
  await app.close();
});

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

describe('creating projects', () => {
  it('Planning creates a planned project, is assigned to it, and it is audited', async () => {
    const planning = await makeUser('planning');
    const code = newCode();
    const res = await as(planning).post('/projects', { ...PROJECT, code: code.toLowerCase() });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      code,
      status: 'planned',
      type: 'contract',
      stateCode: '27',
      estimatedStart: '2026-12-15',
      estimatedCompletion: '2028-03-31',
      actualStart: null,
      blockCount: 0,
    });
    const assigned = await prisma.projectAssignment.findUnique({
      where: { userId_projectId: { userId: planning.id, projectId: res.body.id } },
    });
    expect(assigned).not.toBeNull();
    // It shows in their switcher list too.
    const mine = await as(planning).get('/access/projects');
    expect(mine.body.map((p: { code: string }) => p.code)).toContain(code);
    expect(mine.body.find((p: { code: string }) => p.code === code)).toMatchObject({
      estimatedCompletion: '2028-03-31',
    });
    const event = await lastAudit('project.created');
    expect(event).toMatchObject({
      entityId: res.body.id,
      projectId: res.body.id,
      actorId: planning.id,
    });
  });

  it('refuses a repeated code (any case), a bad code and a reversed date range', async () => {
    const planning = await makeUser('planning');
    const code = newCode();
    expect((await as(planning).post('/projects', { ...PROJECT, code })).status).toBe(201);
    const again = await as(planning).post('/projects', { ...PROJECT, code: code.toLowerCase() });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PROJECT_CODE_TAKEN');
    const bad = await as(planning).post('/projects', { ...PROJECT, code: 'A B' });
    expect(bad.status).toBe(400);
    const reversed = await as(planning).post('/projects', {
      ...PROJECT,
      code: newCode(),
      estimatedStart: '2027-01-02',
      estimatedCompletion: '2027-01-01',
    });
    expect(reversed.status).toBe(400);
    expect(reversed.body.details.join()).toMatch(/estimatedCompletion/);
  });

  it('Finance and Site may not create projects (403)', async () => {
    for (const role of ['finance', 'site']) {
      const user = await makeUser(role);
      const res = await as(user).post('/projects', { ...PROJECT, code: newCode() });
      expect(res.status, role).toBe(403);
    }
  });

  it('the database refuses a code change even past the API', async () => {
    const director = await makeUser('director');
    const { body } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    await expect(
      prisma.project.update({ where: { id: body.id }, data: { code: newCode() } }),
    ).rejects.toThrow(/cannot be changed/);
  });
});

describe('who sees which project', () => {
  it('an unassigned user gets 404 for the project, its blocks and its cost codes', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const site = await makeUser('site');
    for (const path of [
      `/projects/${p.id}`,
      `/projects/${p.id}/blocks`,
      `/cost-codes?projectId=${p.id}`,
    ]) {
      const res = await as(site).get(path);
      expect(res.status, path).toBe(404);
    }
    expect((await as(site).get('/projects')).body.map((x: { id: string }) => x.id)).not.toContain(
      p.id,
    );
    // Assigned: visible.
    await prisma.projectAssignment.create({ data: { userId: site.id, projectId: p.id } });
    expect((await as(site).get(`/projects/${p.id}`)).status).toBe(200);
    // Malformed id: 404, not 500.
    expect((await as(site).get('/projects/not-a-uuid')).status).toBe(404);
  });

  it('a Planning user cannot edit a project outside their assignment (404)', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const planning = await makeUser('planning');
    const res = await as(planning).patch(`/projects/${p.id}`, {
      name: 'Taken over',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(res.status).toBe(404);
  });
});

describe('editing projects', () => {
  it('saves changes with a before/after audit record, and refuses a stale edit', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    clock.advance(1000);
    const res = await as(planning).patch(`/projects/${p.id}`, {
      name: 'Test Towers II',
      clientName: '',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Test Towers II', clientName: null });
    const event = await lastAudit('project.updated');
    expect(event!.changes).toEqual([
      { field: 'name', from: 'Test Towers', to: 'Test Towers II' },
      { field: 'clientName', from: 'Demo Client', to: null },
    ]);
    // The old version again: someone else saved in between.
    const stale = await as(planning).patch(`/projects/${p.id}`, {
      name: 'Overwrite',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('PROJECT_CHANGED_SINCE_READ');
  });

  it('checks the date order against the saved date when only one is sent', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const res = await as(planning).patch(`/projects/${p.id}`, {
      estimatedCompletion: '2026-12-01',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(res.status).toBe(400);
  });

  it('changes the type only while planned', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const typed = await as(director).patch(`/projects/${p.id}`, {
      type: 'development',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(typed.status).toBe(200);
    expect(typed.body.type).toBe('development');
    const started = await as(director).post(`/projects/${p.id}/status`, {
      status: 'active',
      expectedUpdatedAt: typed.body.updatedAt,
    });
    expect(started.status).toBe(201);
    const locked = await as(director).patch(`/projects/${p.id}`, {
      type: 'contract',
      expectedUpdatedAt: started.body.updatedAt,
    });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('PROJECT_TYPE_LOCKED');
  });

  it('an edit that changes nothing writes no audit record', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const before = await prisma.auditEvent.count({ where: { entityId: p.id } });
    const res = await as(planning).patch(`/projects/${p.id}`, {
      name: 'Test Towers',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(res.status).toBe(200);
    expect(await prisma.auditEvent.count({ where: { entityId: p.id } })).toBe(before);
  });
});

describe('status changes', () => {
  it('Planning cannot change status (no approve); the Director can', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const refused = await as(planning).post(`/projects/${p.id}/status`, {
      status: 'active',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(refused.status).toBe(403);
    const director = await makeUser('director');
    const started = await as(director).post(`/projects/${p.id}/status`, {
      status: 'active',
      date: '2026-11-28',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ status: 'active', actualStart: '2026-11-28' });
    const event = await lastAudit('project.status_changed');
    expect(event).toMatchObject({ entityId: p.id, action: 'approve' });
  });

  it('walks a project through hold, resume, complete and reopen with the rules', async () => {
    const director = await makeUser('director');
    let { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const move = (status: string, extra: object = {}) =>
      as(director).post(`/projects/${p.id}/status`, {
        status,
        expectedUpdatedAt: p.updatedAt,
        ...extra,
      });

    // Planned cannot jump to completed.
    expect((await move('completed')).body.code).toBe('PROJECT_STATUS_CHANGE_REFUSED');
    // Future date refused (today is 01-12-2026 in India).
    expect((await move('active', { date: '2026-12-02' })).status).toBe(409);
    p = (await move('active')).body;
    expect(p.actualStart).toBe('2026-12-01');
    // On hold needs a reason.
    expect((await move('on_hold')).status).toBe(409);
    clock.advance(1000);
    p = (await move('on_hold', { reason: 'Client stop notice' })).body;
    expect(p).toMatchObject({ status: 'on_hold', statusNote: 'Client stop notice' });
    clock.advance(1000);
    p = (await move('active')).body;
    expect(p).toMatchObject({ status: 'active', actualStart: '2026-12-01', statusNote: null });
    clock.advance(1000);
    // Phase 32: completion needs an approved closeout.
    expect((await move('completed')).body.code).toBe('PROJECT_CLOSURE_REQUIRED');
    await approveCloseout(prisma, p.id);
    p = (await move('completed')).body;
    expect(p).toMatchObject({ status: 'completed', actualCompletion: '2026-12-01' });
    // A started project keeps its estimated dates.
    const cleared = await as(director).patch(`/projects/${p.id}`, {
      estimatedStart: null,
      expectedUpdatedAt: p.updatedAt,
    });
    expect(cleared.status).toBe(400);
    clock.advance(1000);
    expect((await move('active')).status).toBe(409); // reopen needs a reason
    p = (await move('active', { reason: 'Snag works' })).body;
    expect(p).toMatchObject({ status: 'active', actualCompletion: null });
  });

  it('refuses to start a project without its estimated dates', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', {
      ...PROJECT,
      code: newCode(),
      estimatedCompletion: null,
    });
    const res = await as(director).post(`/projects/${p.id}/status`, {
      status: 'active',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/estimated start and completion/);
  });

  it('two people changing the status at once: one wins, the other is told to reload', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const results = await Promise.all([
      as(director).post(`/projects/${p.id}/status`, {
        status: 'active',
        expectedUpdatedAt: p.updatedAt,
      }),
      as(director).post(`/projects/${p.id}/status`, {
        status: 'on_hold',
        reason: 'Funding',
        expectedUpdatedAt: p.updatedAt,
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe('deleting projects', () => {
  it('needs the delete permission, which no built-in role has', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    expect((await as(director).delete(`/projects/${p.id}`)).status).toBe(403);
  });

  it('deletes a planned project with its blocks and own codes; refuses started ones and ones with numbers', async () => {
    await prisma.role.upsert({
      where: { key: 'zz_proj_del' },
      create: {
        key: 'zz_proj_del',
        name: 'zz Project deleter',
        description: 'test',
        allProjects: true,
        requiresMfa: false,
        permissions: {
          create: ['view', 'create', 'edit', 'approve', 'delete'].map((action) => ({
            module: 'projects',
            action,
          })),
        },
      },
      update: {},
    });
    try {
      const deleter = await makeUser('zz_proj_del');
      const director = await makeUser('director');
      const planning = await makeUser('planning');
      const { body: p } = await as(deleter).post('/projects', { ...PROJECT, code: newCode() });
      await as(deleter).post(`/projects/${p.id}/blocks`, {
        code: 'A',
        name: 'Tower A',
        kind: 'tower',
      });
      await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' });
      await prisma.projectAssignment.create({ data: { userId: planning.id, projectId: p.id } });
      expect(
        (
          await as(planning).post('/cost-codes', {
            projectId: p.id,
            code: `${COST}.01`,
            name: 'Own',
          })
        ).status,
      ).toBe(201);
      expect((await as(deleter).delete(`/projects/${p.id}`)).status).toBe(204);
      expect(await prisma.project.findUnique({ where: { id: p.id } })).toBeNull();
      expect(await lastAudit('project.deleted')).toMatchObject({ entityId: p.id });

      const { body: started } = await as(director).post('/projects', {
        ...PROJECT,
        code: newCode(),
      });
      await as(director).post(`/projects/${started.id}/status`, {
        status: 'active',
        expectedUpdatedAt: started.updatedAt,
      });
      const refused = await as(deleter).delete(`/projects/${started.id}`);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('PROJECT_DELETE_REFUSED');

      const { body: numbered } = await as(director).post('/projects', {
        ...PROJECT,
        code: newCode(),
      });
      await prisma.numberCounter.create({
        data: { seriesKey: 'indent', period: '2026-27', scopeKey: numbered.id, lastValue: 1n },
      });
      expect((await as(deleter).delete(`/projects/${numbered.id}`)).body.message).toMatch(
        /numbers/,
      );
    } finally {
      await prisma.user.deleteMany({ where: { roleKey: 'zz_proj_del' } });
      await prisma.role.delete({ where: { key: 'zz_proj_del' } });
    }
  });
});

describe('blocks', () => {
  it('adds, orders, changes and deletes blocks; codes are unique per project', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const a = await as(planning).post(`/projects/${p.id}/blocks`, {
      code: 't1',
      name: 'Tower 1',
      kind: 'tower',
    });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ code: 'T1', sortOrder: 0, active: true });
    const b = await as(planning).post(`/projects/${p.id}/blocks`, {
      code: 'T2',
      name: 'Tower 2',
      kind: 'tower',
    });
    expect(b.body.sortOrder).toBe(1);
    const dup = await as(planning).post(`/projects/${p.id}/blocks`, {
      code: 'T1',
      name: 'Again',
      kind: 'tower',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('BLOCK_CODE_TAKEN');
    const off = await as(planning).patch(`/projects/${p.id}/blocks/${a.body.id}`, {
      active: false,
    });
    expect(off.body.active).toBe(false);
    expect((await lastAudit('project.block_updated'))!.changes).toEqual([
      { field: 'active', from: true, to: false },
    ]);
    const list = await as(planning).get(`/projects/${p.id}/blocks`);
    expect(list.body.map((x: { code: string }) => x.code)).toEqual(['T1', 'T2']);
    expect((await as(planning).get(`/projects/${p.id}`)).body.blockCount).toBe(2);
    expect((await as(planning).delete(`/projects/${p.id}/blocks/${b.body.id}`)).status).toBe(204);
    // A block id from another project is not found under this one.
    const { body: other } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    expect(
      (await as(planning).patch(`/projects/${other.id}/blocks/${a.body.id}`, { name: 'X' })).status,
    ).toBe(404);
  });

  it('Site can see blocks of its projects but not change them', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const site = await makeUser('site');
    await prisma.projectAssignment.create({ data: { userId: site.id, projectId: p.id } });
    expect((await as(site).get(`/projects/${p.id}/blocks`)).status).toBe(200);
    expect(
      (await as(site).post(`/projects/${p.id}/blocks`, { code: 'X', name: 'X', kind: 'other' }))
        .status,
    ).toBe(403);
  });
});

describe('cost codes', () => {
  it('builds the standard list under headings, sorted, with bookable leaves', async () => {
    const planning = await makeUser('planning');
    expect(
      (await as(planning).post('/cost-codes', { code: `${COST}.01`, name: 'Orphan' })).body.code,
    ).toBe('COST_CODE_BAD_PARENT');
    const head = await as(planning).post('/cost-codes', {
      code: COST.toLowerCase(),
      name: 'Test heading',
    });
    expect(head.status).toBe(201);
    expect(head.body).toMatchObject({
      code: COST,
      level: 1,
      hasChildren: false,
      usable: true,
      projectId: null,
    });
    await as(planning).post('/cost-codes', { code: `${COST}.10`, name: 'Ten', unit: 'cum' });
    const two = await as(planning).post('/cost-codes', { code: `${COST}.2`, name: 'Two' });
    expect(two.body.parentId).toBe(head.body.id);
    const dup = await as(planning).post('/cost-codes', { code: COST, name: 'Again' });
    expect(dup.body.code).toBe('COST_CODE_TAKEN');
    const list = (await as(planning).get('/cost-codes')).body as {
      code: string;
      usable: boolean;
    }[];
    const mine = list.filter((c) => c.code.startsWith(COST));
    expect(mine.map((c) => c.code)).toEqual([COST, `${COST}.2`, `${COST}.10`]);
    expect(mine.map((c) => c.usable)).toEqual([false, true, true]);
    expect(await lastAudit('costcode.created')).toMatchObject({ area: 'cost_codes' });
  });

  it('project codes sit under standard headings, never repeat a standard code, and stay in their project', async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const { body: q } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' });
    const own = await as(planning).post('/cost-codes', {
      projectId: p.id,
      code: `${COST}.50`,
      name: 'Only here',
    });
    expect(own.status).toBe(201);
    expect(own.body.projectId).toBe(p.id);
    // The same code in another project is fine; as a standard code it is not.
    expect(
      (await as(planning).post('/cost-codes', { projectId: q.id, code: `${COST}.50`, name: 'Q' }))
        .status,
    ).toBe(201);
    const std = await as(planning).post('/cost-codes', { code: `${COST}.50`, name: 'Std' });
    expect(std.status).toBe(409);
    expect(std.body.message).toMatch(/already uses/);
    // A project code may not repeat a standard code.
    await as(planning).post('/cost-codes', { code: `${COST}.60`, name: 'Std 60' });
    expect(
      (await as(planning).post('/cost-codes', { projectId: p.id, code: `${COST}.60`, name: 'X' }))
        .status,
    ).toBe(409);
    // P's list: the standard codes plus only P's own.
    const pList = (await as(planning).get(`/cost-codes?projectId=${p.id}`)).body as {
      code: string;
      projectId: string | null;
      hasChildren: boolean;
    }[];
    const fifty = pList.filter((c) => c.code === `${COST}.50`);
    expect(fifty).toHaveLength(1);
    expect(fifty[0]!.projectId).toBe(p.id);
    expect(pList.find((c) => c.code === COST)!.hasChildren).toBe(true);
    const ownOnly = (await as(planning).get(`/cost-codes?projectId=${p.id}&own=true`)).body;
    expect(ownOnly.map((c: { code: string }) => c.code)).toEqual([`${COST}.50`]);
    // The standard heading cannot be deleted while project codes sit under it.
    const head = pList.find((c) => c.code === COST) as unknown as { id: string };
    const del = await as(planning).delete(`/cost-codes/${head.id}`);
    expect(del.status).toBe(409);
    expect(del.body.code).toBe('COST_CODE_HAS_CHILDREN');
  });

  it('switching a heading off makes the codes under it unbookable; edits are audited', async () => {
    const planning = await makeUser('planning');
    const head = (await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' }))
      .body;
    await as(planning).post('/cost-codes', { code: `${COST}.01`, name: 'Leaf' });
    const off = await as(planning).patch(`/cost-codes/${head.id}`, {
      active: false,
      name: 'Old heading',
    });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ active: false, name: 'Old heading' });
    const leaf = (
      (await as(planning).get('/cost-codes')).body as { code: string; usable: boolean }[]
    ).find((c) => c.code === `${COST}.01`);
    expect(leaf!.usable).toBe(false);
    expect((await lastAudit('costcode.updated'))!.changes).toEqual([
      { field: 'name', from: 'Test heading', to: 'Old heading' },
      { field: 'active', from: true, to: false },
    ]);
  });

  it('a project code is hidden (404) from people who cannot see its project', async () => {
    const director = await makeUser('director');
    const { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const planning = await makeUser('planning');
    await prisma.projectAssignment.create({ data: { userId: planning.id, projectId: p.id } });
    await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' });
    const own = (
      await as(planning).post('/cost-codes', { projectId: p.id, code: `${COST}.01`, name: 'Own' })
    ).body;
    const outsider = await makeUser('planning');
    expect((await as(outsider).patch(`/cost-codes/${own.id}`, { name: 'Mine now' })).status).toBe(
      404,
    );
    expect((await as(outsider).delete(`/cost-codes/${own.id}`)).status).toBe(404);
    expect(
      (await as(outsider).post('/cost-codes', { projectId: p.id, code: `${COST}.02`, name: 'X' }))
        .status,
    ).toBe(404);
  });

  it('Finance reads cost codes but cannot add them; Director cannot add either (view and approve only)', async () => {
    const finance = await makeUser('finance');
    expect((await as(finance).get('/cost-codes')).status).toBe(200);
    expect((await as(finance).post('/cost-codes', { code: COST, name: 'X' })).status).toBe(403);
    const director = await makeUser('director');
    expect((await as(director).post('/cost-codes', { code: COST, name: 'X' })).status).toBe(403);
  });

  it('the database refuses a code that does not fit its heading, even past the API', async () => {
    const head = await prisma.costCode.create({ data: { code: COST, name: 'Heading' } });
    await expect(
      prisma.costCode.create({ data: { code: 'Z8.01', name: 'Wrong', parentId: head.id } }),
    ).rejects.toThrow(/does not fit/);
    await expect(
      prisma.costCode.create({ data: { code: `${COST}.02`, name: 'No heading' } }),
    ).rejects.toThrow(/needs its heading/);
    await expect(
      prisma.costCode.create({ data: { code: COST, name: 'Duplicate standard' } }),
    ).rejects.toThrow();
  });
});

describe('CSV exports', () => {
  it('exports only visible projects, guards formulas, and records the export', async () => {
    const director = await makeUser('director');
    const code = newCode();
    await as(director).post('/projects', { ...PROJECT, code, clientName: '=HYPERLINK("x")' });
    const res = await as(director).get('/projects/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    expect(res.text).toContain(code);
    expect(res.text).toContain('15-12-2026');
    expect(res.text).not.toMatch(/,=HYPERLINK/);
    expect(await lastAudit('project.exported')).toMatchObject({ actorId: director.id });
    // Site has no export.
    const site = await makeUser('site');
    expect((await as(site).get('/projects/export')).status).toBe(403);
  });

  it('exports cost codes for Planning', async () => {
    const planning = await makeUser('planning');
    await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' });
    const res = await as(planning).get('/cost-codes/export');
    expect(res.status).toBe(200);
    expect(res.text).toContain(`${COST},Test heading`);
    expect(await lastAudit('costcode.exported')).toMatchObject({ actorId: planning.id });
  });
});

describe('review follow-ups', () => {
  it('a clash with a hidden project does not name that project', async () => {
    const director = await makeUser('director');
    const { body: hidden } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    const planning = await makeUser('planning');
    await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' });
    await prisma.costCode.create({
      data: {
        projectId: hidden.id,
        code: `${COST}.70`,
        name: 'Hidden',
        parentId: (await prisma.costCode.findFirst({ where: { code: COST, projectId: null } }))!.id,
      },
    });
    const res = await as(planning).post('/cost-codes', { code: `${COST}.70`, name: 'Std' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(`Cannot add it: a project already uses ${COST}.70.`);
    expect(res.body.message).not.toContain(hidden.code);
    // Once assigned to that project, they are told which project it is.
    await prisma.projectAssignment.create({ data: { userId: planning.id, projectId: hidden.id } });
    const named = await as(planning).post('/cost-codes', { code: `${COST}.70`, name: 'Std' });
    expect(named.body.message).toContain(hidden.code);
  });

  it('refuses a code under a switched-off heading', async () => {
    const planning = await makeUser('planning');
    const head = (await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' }))
      .body;
    await as(planning).patch(`/cost-codes/${head.id}`, { active: false });
    const res = await as(planning).post('/cost-codes', { code: `${COST}.01`, name: 'Under off' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('COST_CODE_BAD_PARENT');
  });

  it('refuses deleting a standard heading with standard codes under it; deletes a leaf', async () => {
    const planning = await makeUser('planning');
    const head = (await as(planning).post('/cost-codes', { code: COST, name: 'Test heading' }))
      .body;
    const leaf = (await as(planning).post('/cost-codes', { code: `${COST}.01`, name: 'Leaf' }))
      .body;
    expect((await as(planning).delete(`/cost-codes/${head.id}`)).body.code).toBe(
      'COST_CODE_HAS_CHILDREN',
    );
    expect((await as(planning).delete(`/cost-codes/${leaf.id}`)).status).toBe(204);
    expect(await lastAudit('costcode.deleted')).toMatchObject({ entityId: leaf.id });
  });

  it('own=true needs a project; bad and NUL input answer 400, not 500', async () => {
    const planning = await makeUser('planning');
    expect((await as(planning).get('/cost-codes?own=true')).status).toBe(400);
    expect((await as(planning).get('/cost-codes?projectId=nope')).status).toBe(400);
    const nul = await as(planning).post('/projects', {
      ...PROJECT,
      code: newCode(),
      name: 'A\u0000B',
    });
    expect(nul.status).toBe(400);
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    for (const body of [{ name: '' }, { name: null }, { city: '  ' }]) {
      const res = await as(planning).patch(`/projects/${p.id}`, {
        ...body,
        expectedUpdatedAt: p.updatedAt,
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("a block can't be deleted through another project's id", async () => {
    const planning = await makeUser('planning');
    const { body: p } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const { body: q } = await as(planning).post('/projects', { ...PROJECT, code: newCode() });
    const block = (
      await as(planning).post(`/projects/${p.id}/blocks`, { code: 'A', name: 'A', kind: 'tower' })
    ).body;
    expect((await as(planning).delete(`/projects/${q.id}/blocks/${block.id}`)).status).toBe(404);
    expect(await prisma.projectBlock.findUnique({ where: { id: block.id } })).not.toBeNull();
  });

  it('a later status change cannot be dated before the actual start', async () => {
    const director = await makeUser('director');
    let { body: p } = await as(director).post('/projects', { ...PROJECT, code: newCode() });
    p = (
      await as(director).post(`/projects/${p.id}/status`, {
        status: 'active',
        date: '2026-11-20',
        expectedUpdatedAt: p.updatedAt,
      })
    ).body;
    const res = await as(director).post(`/projects/${p.id}/status`, {
      status: 'on_hold',
      reason: 'Rain',
      date: '2026-11-19',
      expectedUpdatedAt: p.updatedAt,
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/before the day the project started/);
  });
});
