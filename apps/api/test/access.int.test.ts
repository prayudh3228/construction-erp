import { type INestApplication } from '@nestjs/common';
import { SYSTEM_ROLE_KEYS, getSystemRole } from '@erp/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './app';

/** Project assignment, the Roles screen's API, and access changes taking effect at once. */

const PREFIX = 'zz.access.';
const ROLE_PREFIX = 'zz_';
const CODE_PREFIX = 'ZZ-ACC-';
const PASSWORD = 'river stone lantern 47';

let app: INestApplication;
let prisma: PrismaService;
let seq = 0;
const http = () => request(app.getHttpServer());

interface Actor {
  id: string;
  username: string;
  token: string;
}

async function makeUser(role: string, opts: { mfa?: boolean } = {}): Promise<Actor> {
  seq += 1;
  const user = await prisma.user.create({
    data: {
      username: `${PREFIX}${seq}`,
      displayName: `Access ${seq}`,
      passwordHash: await hashPassword(PASSWORD, 12),
      roleKey: role,
      totpEnabledAt: opts.mfa === false ? null : new Date(),
    },
  });
  const { token } = await app.get(AuthService).openSession(user, 'mobile', {});
  return { id: user.id, username: user.username, token };
}

function as(actor: Actor) {
  const auth = (r: request.Test) =>
    r.set('Authorization', `Bearer ${actor.token}`).set('x-erp-client', 'mobile');
  return {
    get: (path: string) => auth(http().get(`/api${path}`)),
    post: (path: string, body: object) => auth(http().post(`/api${path}`)).send(body),
    patch: (path: string, body: object) => auth(http().patch(`/api${path}`)).send(body),
    put: (path: string, body: object) => auth(http().put(`/api${path}`)).send(body),
    delete: (path: string, body: object) => auth(http().delete(`/api${path}`)).send(body),
  };
}

async function makeProjects(n: number) {
  const made = [];
  for (let i = 0; i < n; i++) {
    seq += 1;
    made.push(
      await prisma.project.create({
        data: {
          code: `${CODE_PREFIX}${seq}`,
          name: `Test project ${seq}`,
          type: i % 2 ? 'DEVELOPMENT' : 'CONTRACT',
          status: 'ACTIVE',
          city: 'Testpur',
        },
      }),
    );
  }
  return made;
}

async function cleanUp() {
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  await prisma.documentFolder.deleteMany({
    where: { project: { code: { startsWith: CODE_PREFIX } } },
  });
  await prisma.project.deleteMany({ where: { code: { startsWith: CODE_PREFIX } } });
  await prisma.role.deleteMany({ where: { key: { startsWith: ROLE_PREFIX } } });
}

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  await cleanUp();
});

afterEach(cleanUp);

afterAll(async () => {
  await app.close();
});

const testCodes = (body: { code: string }[]) =>
  body.map((p) => p.code).filter((c) => c.startsWith(CODE_PREFIX));

describe('who am I: access in /api/auth/me', () => {
  it('carries the role name, permissions, departments and project scope', async () => {
    const site = await makeUser('site');
    const me = (await as(site).get('/auth/me').expect(200)).body.user;
    expect(me.role).toBe('site');
    expect(me.roleName).toBe('Site');
    expect(me.access.allProjects).toBe(false);
    expect(me.access.permissions.site_reports).toEqual([
      'view',
      'create',
      'edit',
      'delete',
      'export',
    ]);
    expect(me.access.permissions.payroll).toBeUndefined();
    expect(me.access.departments).toEqual([
      'planning',
      'execution',
      'purchase',
      'stores',
      'equipment',
      'finance',
      'hr',
      'quality',
      'safety',
    ]);

    const admin = await makeUser('admin');
    const a = (await as(admin).get('/auth/me').expect(200)).body.user;
    expect(a.access.allProjects).toBe(true);
    expect(a.access.departments).toEqual(['admin']);
    expect(a.access.permissions.payroll).toBeUndefined();
  });
});

describe('project assignment', () => {
  it('a department user sees only assigned projects; others are "not found"', async () => {
    const [p1, p2, p3] = await makeProjects(3);
    const site = await makeUser('site');
    await prisma.projectAssignment.createMany({
      data: [p1!, p2!].map((p) => ({ userId: site.id, projectId: p.id })),
    });

    const list = await as(site).get('/access/projects').expect(200);
    expect(testCodes(list.body)).toEqual([p1!.code, p2!.code]);
    expect(list.body[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        type: expect.any(String),
        status: 'active',
      }),
    );

    await as(site).get(`/access/projects/${p1!.id}`).expect(200);
    const hidden = await as(site).get(`/access/projects/${p3!.id}`).expect(404);
    expect(hidden.body.code).toBe('PROJECT_NOT_FOUND');
    // An id that does not exist, or is not an id at all, gets the very same answer.
    const missing = await as(site).get('/access/projects/00000000-0000-0000-0000-000000000000');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(hidden.body);
    expect((await as(site).get('/access/projects/not-an-id')).body).toEqual(hidden.body);
  });

  it('Admin and Director see every project without assignments', async () => {
    const made = await makeProjects(2);
    for (const role of ['admin', 'director']) {
      const u = await makeUser(role);
      const list = await as(u).get('/access/projects').expect(200);
      expect(testCodes(list.body)).toEqual(made.map((p) => p.code));
    }
  });

  it('a user with no assignments sees no projects', async () => {
    await makeProjects(1);
    const hr = await makeUser('hr');
    expect(testCodes((await as(hr).get('/access/projects').expect(200)).body)).toEqual([]);
  });

  it('an admin assigns projects with their password; the user sees them on the next request', async () => {
    const [p1, p2] = await makeProjects(2);
    const admin = await makeUser('admin');
    const site = await makeUser('site');

    const noPassword = await as(admin).put(`/admin/users/${site.id}/projects`, {
      projectIds: [p1!.id],
    });
    expect(noPassword.status).toBe(400);
    const wrong = await as(admin).put(`/admin/users/${site.id}/projects`, {
      projectIds: [p1!.id],
      password: 'not the password at all',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('WRONG_CURRENT_PASSWORD');
    expect(testCodes((await as(site).get('/access/projects')).body)).toEqual([]);

    const res = await as(admin)
      .put(`/admin/users/${site.id}/projects`, {
        projectIds: [p1!.id, p2!.id, p1!.id],
        password: PASSWORD,
      })
      .expect(200);
    expect(res.body).toEqual({ userId: site.id, allProjects: false, projectIds: [p1!.id, p2!.id] });
    expect(testCodes((await as(site).get('/access/projects')).body)).toEqual([p1!.code, p2!.code]);

    // Replacing the list removes what is left out.
    await as(admin)
      .put(`/admin/users/${site.id}/projects`, { projectIds: [p2!.id], password: PASSWORD })
      .expect(200);
    expect(testCodes((await as(site).get('/access/projects')).body)).toEqual([p2!.code]);
    const read = await as(admin).get(`/admin/users/${site.id}/projects`).expect(200);
    expect(read.body.projectIds).toEqual([p2!.id]);
  });

  it('refuses unknown projects, changes to yourself, and unknown users', async () => {
    const admin = await makeUser('admin');
    const site = await makeUser('site');
    const unknown = await as(admin).put(`/admin/users/${site.id}/projects`, {
      projectIds: ['00000000-0000-0000-0000-000000000000'],
      password: PASSWORD,
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe('PROJECT_NOT_FOUND');
    const self = await as(admin).put(`/admin/users/${admin.id}/projects`, {
      projectIds: [],
      password: PASSWORD,
    });
    expect(self.status).toBe(409);
    expect(self.body.code).toBe('NOT_ON_YOURSELF');
    await as(admin).get('/admin/users/00000000-0000-0000-0000-000000000000/projects').expect(404);
  });

  it('someone who can manage users but not see every project only touches the projects they see', async () => {
    const [mine, theirs] = await makeProjects(2);
    await prisma.role.create({
      data: {
        key: `${ROLE_PREFIX}user_desk`,
        name: 'User desk',
        requiresMfa: true,
        allProjects: false,
        permissions: {
          create: [
            { module: 'users', action: 'view' },
            { module: 'users', action: 'edit' },
          ],
        },
      },
    });
    const desk = await makeUser(`${ROLE_PREFIX}user_desk`);
    await prisma.projectAssignment.create({ data: { userId: desk.id, projectId: mine!.id } });
    const site = await makeUser('site');
    await prisma.projectAssignment.create({ data: { userId: site.id, projectId: theirs!.id } });

    // Cannot hand out a project they cannot see themselves...
    const refused = await as(desk).put(`/admin/users/${site.id}/projects`, {
      projectIds: [theirs!.id],
      password: PASSWORD,
    });
    expect(refused.status).toBe(400);
    // ...and setting the list leaves the assignment they cannot see alone.
    await as(desk)
      .put(`/admin/users/${site.id}/projects`, { projectIds: [mine!.id], password: PASSWORD })
      .expect(200);
    expect(testCodes((await as(site).get('/access/projects')).body)).toEqual([
      mine!.code,
      theirs!.code,
    ]);
  });
});

describe('user desk limits', () => {
  it('a user desk cannot take over accounts that manage access, or hand out such a role', async () => {
    const [mine, theirs] = await makeProjects(2);
    await prisma.role.create({
      data: {
        key: `${ROLE_PREFIX}user_desk`,
        name: 'User desk',
        requiresMfa: true,
        permissions: {
          create: [
            { module: 'users', action: 'view' },
            { module: 'users', action: 'create' },
            { module: 'users', action: 'edit' },
          ],
        },
      },
    });
    const desk = await makeUser(`${ROLE_PREFIX}user_desk`);
    const admin = await makeUser('admin');
    const site = await makeUser('site');
    for (const [path, body] of [
      [`/admin/users/${admin.id}/reset-password`, { password: PASSWORD }],
      [`/admin/users/${admin.id}/reset-two-factor`, { password: PASSWORD }],
      [`/admin/users/${admin.id}/deactivate`, {}],
      [`/admin/users/${admin.id}/reactivate`, { password: PASSWORD }],
    ] as const) {
      const res = await as(desk).post(path, body);
      expect(res.status, path).toBe(403);
    }
    const promote = await as(desk).patch(`/admin/users/${site.id}`, {
      role: 'admin',
      password: PASSWORD,
    });
    expect(promote.status).toBe(403);
    const create = await as(desk).post('/admin/users', {
      username: `${PREFIX}sneaky`,
      displayName: 'Sneaky',
      role: 'admin',
      password: PASSWORD,
    });
    expect(create.status).toBe(403);
    // Ordinary accounts are fine.
    await as(desk)
      .post(`/admin/users/${site.id}/reset-password`, { password: PASSWORD })
      .expect(200);

    // Reading someone's projects shows only the projects the desk can see itself.
    await prisma.projectAssignment.createMany({
      data: [
        { userId: desk.id, projectId: mine!.id },
        { userId: site.id, projectId: mine!.id },
        { userId: site.id, projectId: theirs!.id },
      ],
    });
    const read = await as(desk).get(`/admin/users/${site.id}/projects`).expect(200);
    expect(read.body.projectIds).toEqual([mine!.id]);
  });
});

describe('roles admin', () => {
  const customRole = (key = `${ROLE_PREFIX}site_lead`) => ({
    key,
    name: 'Site lead',
    description: 'Site engineer who also approves indents.',
    allProjects: false,
    requiresMfa: false,
    grants: { site_reports: ['view', 'create'], indents: ['view', 'approve'] },
    password: PASSWORD,
  });

  it('lists every built-in role with its permissions and active users', async () => {
    const admin = await makeUser('admin');
    const res = await as(admin).get('/admin/roles').expect(200);
    const keys = res.body.map((r: { key: string }) => r.key);
    expect(keys.slice(0, SYSTEM_ROLE_KEYS.length)).toEqual([...SYSTEM_ROLE_KEYS]);
    const director = res.body.find((r: { key: string }) => r.key === 'director');
    expect(director.system).toBe(true);
    expect(director.grants).toEqual(getSystemRole('director').grants);
    const adminRole = res.body.find((r: { key: string }) => r.key === 'admin');
    expect(adminRole.userCount).toBeGreaterThanOrEqual(1);
    const one = await as(admin).get('/admin/roles/finance').expect(200);
    expect(one.body.name).toBe('Finance');
    expect((await as(admin).get('/admin/roles/zz_nope').expect(404)).body.code).toBe(
      'ROLE_NOT_FOUND',
    );
  });

  it('adds a role (password needed); users can be given it; the key must be new', async () => {
    const admin = await makeUser('admin');
    const { password: _p, ...withoutPassword } = customRole();
    expect((await as(admin).post('/admin/roles', withoutPassword)).status).toBe(400);
    const created = await as(admin).post('/admin/roles', customRole()).expect(201);
    expect(created.body).toEqual(
      expect.objectContaining({
        key: `${ROLE_PREFIX}site_lead`,
        system: false,
        userCount: 0,
        grants: { site_reports: ['view', 'create'], indents: ['view', 'approve'] },
      }),
    );
    const again = await as(admin).post('/admin/roles', customRole()).expect(409);
    expect(again.body.code).toBe('ROLE_KEY_TAKEN');

    // The new role is offered in the user dialogs and can be given.
    const options = await as(admin).get('/admin/users/role-options').expect(200);
    expect(options.body.map((o: { key: string }) => o.key)).toContain(`${ROLE_PREFIX}site_lead`);
    const user = await as(admin)
      .post('/admin/users', {
        username: `${PREFIX}lead`,
        displayName: 'Lead',
        role: `${ROLE_PREFIX}site_lead`,
        password: PASSWORD,
      })
      .expect(201);
    expect(user.body.user.roleName).toBe('Site lead');
    // An unknown role is refused.
    const bad = await as(admin).post('/admin/users', {
      username: `${PREFIX}nobody`,
      displayName: 'Nobody',
      role: 'zz_no_such_role',
      password: PASSWORD,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('ROLE_NOT_FOUND');
  });

  it('refuses actions a module does not offer and the guard rails', async () => {
    const admin = await makeUser('admin');
    const badAction = await as(admin).post('/admin/roles', {
      ...customRole(),
      grants: { dashboard: ['delete'] },
    });
    expect(badAction.status).toBe(400);
    expect(badAction.body.details).toEqual(['grants: dashboard: delete is not offered']);

    const noMfa = await as(admin).post('/admin/roles', {
      ...customRole(),
      grants: { users: ['view', 'edit'] },
    });
    expect(noMfa.status).toBe(400);
    expect(noMfa.body.code).toBe('INVALID_ROLE');

    const stripAdmin = await as(admin).patch('/admin/roles/admin', {
      grants: { users: ['view'], roles: ['view', 'edit'] },
      password: PASSWORD,
    });
    expect(stripAdmin.status).toBe(400);
    expect(stripAdmin.body.details).toContain(
      'Admin must keep Users: Create, so access can always be managed.',
    );
    const financeMfa = await as(admin).patch('/admin/roles/finance', {
      requiresMfa: false,
      password: PASSWORD,
    });
    expect(financeMfa.status).toBe(400);
    expect(financeMfa.body.details).toContain(
      'Two-factor sign-in is always required for Admin, Director and Finance.',
    );
  });

  it('a change to a role applies on the very next request of everyone holding it', async () => {
    const admin = await makeUser('admin');
    await as(admin).post('/admin/roles', customRole()).expect(201);
    const lead = await makeUser(`${ROLE_PREFIX}site_lead`);
    await as(lead).get('/admin/users').expect(403);

    // Renaming needs no password; access changes do.
    await as(admin)
      .patch(`/admin/roles/${ROLE_PREFIX}site_lead`, { name: 'Senior site lead' })
      .expect(200);
    const noPw = await as(admin).patch(`/admin/roles/${ROLE_PREFIX}site_lead`, {
      grants: { users: ['view'] },
    });
    expect(noPw.status).toBe(400);
    await as(admin)
      .patch(`/admin/roles/${ROLE_PREFIX}site_lead`, {
        grants: { users: ['view'] },
        password: PASSWORD,
      })
      .expect(200);
    await as(lead).get('/admin/users').expect(200);
    expect((await as(lead).get('/auth/me')).body.user.roleName).toBe('Senior site lead');

    // Requiring two-factor sends a holder without it to set it up before anything else.
    const noApp = await makeUser(`${ROLE_PREFIX}site_lead`, { mfa: false });
    await as(noApp).get('/admin/users').expect(200);
    await as(admin)
      .patch(`/admin/roles/${ROLE_PREFIX}site_lead`, { requiresMfa: true, password: PASSWORD })
      .expect(200);
    const held = await as(noApp).get('/admin/users').expect(403);
    expect(held.body.code).toBe('MFA_REQUIRED');

    // "All projects" switched on: every project at once.
    const made = await makeProjects(2);
    expect(testCodes((await as(lead).get('/access/projects')).body)).toEqual([]);
    await as(admin)
      .patch(`/admin/roles/${ROLE_PREFIX}site_lead`, { allProjects: true, password: PASSWORD })
      .expect(200);
    expect(testCodes((await as(lead).get('/access/projects')).body)).toEqual(
      made.map((p) => p.code),
    );
  });

  it('nobody takes role management away from their own role', async () => {
    await prisma.role.create({
      data: {
        key: `${ROLE_PREFIX}access_desk`,
        name: 'Access desk',
        requiresMfa: true,
        permissions: {
          create: [
            { module: 'roles', action: 'view' },
            { module: 'roles', action: 'edit' },
          ],
        },
      },
    });
    const desk = await makeUser(`${ROLE_PREFIX}access_desk`);
    const res = await as(desk).patch(`/admin/roles/${ROLE_PREFIX}access_desk`, {
      grants: { roles: ['view'] },
      password: PASSWORD,
    });
    expect(res.status).toBe(409);
  });

  it('nobody adds access to their own role; another admin has to', async () => {
    const admin = await makeUser('admin');
    const res = await as(admin).patch('/admin/roles/admin', {
      grants: { ...getSystemRole('admin').grants, payroll: ['view'] },
      password: PASSWORD,
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/own role/);
    // Removing something from your own role (within the rules) is allowed.
    const { audit_log: _a, ...fewer } = getSystemRole('admin').grants;
    await as(admin).patch('/admin/roles/admin', { grants: fewer, password: PASSWORD }).expect(200);
    await as(admin)
      .patch('/admin/roles/admin', { grants: getSystemRole('admin').grants, password: PASSWORD })
      .expect(409);
    // Put it back as another admin would.
    const other = await makeUser('director');
    expect(other).toBeTruthy();
    await prisma.rolePermission.createMany({
      data: [
        { roleKey: 'admin', module: 'audit_log', action: 'view' },
        { roleKey: 'admin', module: 'audit_log', action: 'export' },
      ],
      skipDuplicates: true,
    });
  });

  it('deletes only added roles that nobody holds, with the password', async () => {
    const admin = await makeUser('admin');
    const sys = await as(admin).delete('/admin/roles/site', { password: PASSWORD });
    expect(sys.status).toBe(409);
    expect(sys.body.code).toBe('SYSTEM_ROLE');

    await as(admin).post('/admin/roles', customRole()).expect(201);
    const holder = await makeUser(`${ROLE_PREFIX}site_lead`);
    // A leaver still holds it, for the record.
    await prisma.user.update({ where: { id: holder.id }, data: { status: 'DEACTIVATED' } });
    const inUse = await as(admin).delete(`/admin/roles/${ROLE_PREFIX}site_lead`, {
      password: PASSWORD,
    });
    expect(inUse.status).toBe(409);
    expect(inUse.body.code).toBe('ROLE_IN_USE');

    await prisma.user.delete({ where: { id: holder.id } });
    expect((await as(admin).delete(`/admin/roles/${ROLE_PREFIX}site_lead`, {})).status).toBe(400);
    await as(admin)
      .delete(`/admin/roles/${ROLE_PREFIX}site_lead`, { password: PASSWORD })
      .expect(204);
    await as(admin).get(`/admin/roles/${ROLE_PREFIX}site_lead`).expect(404);
  });

  it('the Director may look at roles but change nothing', async () => {
    const director = await makeUser('director');
    await as(director).get('/admin/roles').expect(200);
    const res = await as(director).post('/admin/roles', customRole());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    expect((await as(director).patch('/admin/roles/hr', { name: 'X' })).status).toBe(403);
  });
});
