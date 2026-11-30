import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './app';

/**
 * The audit log (Phase 4): append-only in the database, sign-in and admin actions recorded with
 * the change in the same transaction, nothing secret stored, search, paging and CSV export.
 */

const PREFIX = 'zz.audit.';
const ROLE_PREFIX = 'zz_audit_';
const PASSWORD = 'river stone lantern 47';

/** JSON of database rows (the sequence number is a bigint). */
const jsonOf = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x));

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
      username: `${PREFIX}${Date.now()}.${seq}`,
      displayName: `Audit Tester ${seq}`,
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
  };
}

function login(username: string, password = PASSWORD) {
  return http()
    .post('/api/auth/login')
    .set('x-erp-client', 'mobile')
    .set('User-Agent', 'audit-test-agent')
    .send({ username, password });
}

/** Events about one item, oldest first. */
async function eventsFor(entityId: string) {
  return prisma.auditEvent.findMany({ where: { entityId }, orderBy: { seq: 'asc' } });
}

async function cleanUp() {
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  await prisma.role.deleteMany({ where: { key: { startsWith: ROLE_PREFIX } } });
}

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  await cleanUp();
});

beforeEach(cleanUp);

afterAll(async () => {
  await cleanUp();
  await app.close();
});

describe('append-only', () => {
  it('the database refuses to change, delete or empty audit rows', async () => {
    await app.get(AuditService).record({
      event: 'audit.exported',
      area: 'audit_log',
      actor: null,
      summary: 'zz append-only probe',
    });
    const row = await prisma.auditEvent.findFirstOrThrow({
      where: { summary: 'zz append-only probe' },
      orderBy: { seq: 'desc' },
    });
    await expect(
      prisma.$executeRaw`UPDATE audit_events SET summary = 'changed' WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.$executeRaw`DELETE FROM audit_events WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRaw`TRUNCATE audit_events`).rejects.toThrow(/append-only/);
    await expect(prisma.auditEvent.deleteMany({})).rejects.toThrow();
    expect((await prisma.auditEvent.findUnique({ where: { id: row.id } }))?.summary).toBe(
      'zz append-only probe',
    );
  });
});

describe('sign-in events', () => {
  it('records failures with the reason, the lock, and the successful sign-in', async () => {
    const hr = await makeUser('hr', { mfa: false });
    for (let i = 0; i < 5; i++) await login(hr.username, 'wrong password here').expect(401);
    await login(hr.username).expect(401); // locked now, even with the right password

    const events = await eventsFor(hr.id);
    const failed = events.filter((e) => e.event === 'auth.sign_in_failed');
    expect(failed.map((e) => (e.details as { reason: string }).reason)).toEqual([
      'wrong_password',
      'wrong_password',
      'wrong_password',
      'wrong_password',
      'wrong_password',
      'locked',
    ]);
    expect(events.filter((e) => e.event === 'auth.account_locked')).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      action: 'sign_in_failed',
      area: 'auth',
      actorId: hr.id,
      actorUsername: hr.username,
      actorRole: 'hr',
      ipAddress: expect.stringMatching(/127\.0\.0\.1/),
      userAgent: 'audit-test-agent',
    });

    await prisma.user.update({
      where: { id: hr.id },
      data: { lockedUntil: null, failedLoginCount: 0 },
    });
    const ok = await login(hr.username).expect(200);
    const signedIn = await prisma.auditEvent.findFirstOrThrow({
      where: { actorId: hr.id, event: 'auth.signed_in' },
    });
    expect(signedIn).toMatchObject({ action: 'sign_in', sessionId: expect.any(String) });
    expect(signedIn.details).toEqual({ client: 'mobile', stage: 'full' });

    await http()
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${ok.body.token}`)
      .set('x-erp-client', 'mobile')
      .expect(204);
    expect(
      await prisma.auditEvent.count({ where: { actorId: hr.id, event: 'auth.signed_out' } }),
    ).toBe(1);
  });

  it('an unknown username is recorded without the name typed (it may be a password)', async () => {
    const typed = `zz.not.a.user.${Date.now()}`;
    const before = new Date();
    await login(typed).expect(401);
    const rows = await prisma.auditEvent.findMany({
      where: { event: 'auth.sign_in_failed', occurredAt: { gte: before }, actorId: null },
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    for (const row of rows) expect(jsonOf(row)).not.toContain(typed);
    expect(rows.some((r) => (r.details as { reason: string }).reason === 'unknown_account')).toBe(
      true,
    );
  });
});

describe('admin actions', () => {
  it('records user changes with before and after, and nothing for a refused change', async () => {
    const admin = await makeUser('admin');
    const created = await as(admin)
      .post('/admin/users', {
        username: `${PREFIX}new${Date.now()}`,
        displayName: 'New Starter',
        role: 'stores',
        password: PASSWORD,
      })
      .expect(201);
    const id = created.body.user.id as string;
    const temporary = created.body.temporaryPassword as string;

    // Wrong admin password: refused, so neither the role nor the audit log changes.
    await as(admin)
      .patch(`/admin/users/${id}`, { role: 'purchase', password: 'not my password' })
      .expect(400);
    await as(admin)
      .patch(`/admin/users/${id}`, {
        role: 'purchase',
        displayName: 'New Buyer',
        password: PASSWORD,
      })
      .expect(200);
    await as(admin).post(`/admin/users/${id}/deactivate`, {}).expect(200);
    const reset = await as(admin)
      .post(`/admin/users/${id}/reactivate`, { password: PASSWORD })
      .expect(200);

    const events = await eventsFor(id);
    expect(events.map((e) => e.event)).toEqual([
      'user.created',
      'user.updated',
      'user.deactivated',
      'user.reactivated',
    ]);
    expect(events[1]!.changes).toEqual([
      { field: 'name', from: 'New Starter', to: 'New Buyer' },
      { field: 'role', from: 'stores', to: 'purchase' },
    ]);
    expect(events[1]!).toMatchObject({ actorId: admin.id, area: 'users', entityType: 'user' });
    expect(events[2]!.summary).toContain('leaver');

    // Temporary passwords and hashes are never written to the audit log.
    const all = jsonOf(events);
    expect(all).not.toContain(temporary);
    expect(all).not.toContain(reset.body.temporaryPassword);
    expect(all).not.toMatch(/scrypt\$/);
  });

  it('records project assignment changes by project code', async () => {
    const admin = await makeUser('admin');
    const site = await makeUser('site');
    const project = await prisma.project.findFirstOrThrow({ orderBy: { code: 'asc' } });
    await as(admin)
      .put(`/admin/users/${site.id}/projects`, { projectIds: [project.id], password: PASSWORD })
      .expect(200);
    const [event] = await eventsFor(site.id);
    expect(event).toMatchObject({ event: 'user.projects_changed' });
    expect(event!.details).toEqual({ added: [project.code], removed: [] });
  });

  it('records role permission changes, flagging sensitive grants', async () => {
    const admin = await makeUser('admin');
    const key = `${ROLE_PREFIX}${Date.now() % 100000}`;
    await as(admin)
      .post('/admin/roles', {
        key,
        name: 'Audit test role',
        description: '',
        allProjects: false,
        requiresMfa: true,
        grants: { stock: ['view'] },
        password: PASSWORD,
      })
      .expect(201);
    await as(admin)
      .patch(`/admin/roles/${key}`, {
        grants: { stock: ['view', 'create'], payroll: ['view'] },
        password: PASSWORD,
      })
      .expect(200);
    const events = await eventsFor(key);
    expect(events.map((e) => e.event)).toEqual(['role.created', 'role.updated']);
    expect(events[1]!.changes).toEqual([
      {
        field: 'permissions added',
        from: null,
        to: expect.arrayContaining([expect.stringMatching(/Payroll/)]),
      },
    ]);
    expect(events[1]!.details).toEqual({ sensitiveAdded: true });
    expect(events[1]!.summary).toContain('sensitive');
  });
});

describe('attribution and rollback', () => {
  it('records each of many parallel requests against the right person', async () => {
    const admins = await Promise.all([makeUser('admin'), makeUser('admin'), makeUser('admin')]);
    const targets = await Promise.all(admins.map(() => makeUser('stores')));
    await Promise.all(
      targets.flatMap((t, i) =>
        Array.from({ length: 3 }, () =>
          as(admins[i]!).post(`/admin/users/${t.id}/unlock`, {}).expect(200),
        ),
      ),
    );
    for (const [i, t] of targets.entries()) {
      const rows = await eventsFor(t.id);
      expect(rows).toHaveLength(3);
      for (const r of rows) expect(r.actorId).toBe(admins[i]!.id);
    }
  });

  it('a change that fails records nothing', async () => {
    const admin = await makeUser('admin');
    const key = `${ROLE_PREFIX}dup${Date.now() % 100000}`;
    const body = {
      key,
      name: 'Duplicate',
      description: '',
      allProjects: false,
      requiresMfa: true,
      grants: { stock: ['view'] },
      password: PASSWORD,
    };
    await as(admin).post('/admin/roles', body).expect(201);
    await as(admin)
      .post('/admin/roles', { ...body, name: 'Second' })
      .expect(409);
    expect((await eventsFor(key)).map((e) => e.event)).toEqual(['role.created']);
  });
});

describe('searching and exporting', () => {
  it('filters, pages without gaps or repeats, and needs the audit permission', async () => {
    const admin = await makeUser('admin');
    const hr = await makeUser('hr', { mfa: false });
    for (let i = 0; i < 5; i++) await login(hr.username, 'wrong password here').expect(401);

    const page1 = await as(admin)
      .get(`/admin/audit?entityId=${hr.id}&action=sign_in_failed&limit=2`)
      .expect(200);
    expect(page1.body.events).toHaveLength(2);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await as(admin)
      .get(
        `/admin/audit?entityId=${hr.id}&action=sign_in_failed&limit=2&before=${page1.body.nextCursor}`,
      )
      .expect(200);
    const page3 = await as(admin)
      .get(
        `/admin/audit?entityId=${hr.id}&action=sign_in_failed&limit=2&before=${page2.body.nextCursor}`,
      )
      .expect(200);
    expect(page3.body.nextCursor).toBeNull();
    const ids = [...page1.body.events, ...page2.body.events, ...page3.body.events].map(
      (e: { id: string }) => e.id,
    );
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(page1.body.events[0]).toMatchObject({
      eventLabel: 'Sign-in failed',
      actor: { username: hr.username, role: 'hr' },
    });

    const words = await as(admin)
      .get(`/admin/audit?q=${encodeURIComponent(hr.username)}&limit=200`)
      .expect(200);
    expect(words.body.events.length).toBeGreaterThanOrEqual(5);

    const one = await as(admin).get(`/admin/audit/${ids[0]}`).expect(200);
    expect(one.body.id).toBe(ids[0]);
    await as(admin).get('/admin/audit/00000000-0000-0000-0000-000000000000').expect(404);
    await as(admin).get('/admin/audit?from=2026-12-01&to=2026-11-01').expect(400);
    await as(admin).get('/admin/audit?area=nowhere').expect(400);
    await as(admin).get('/admin/audit?before=abc').expect(400);

    // Finance has no audit permission; the Director may view and export.
    const finance = await makeUser('finance');
    await as(finance).get('/admin/audit').expect(403);
    const director = await makeUser('director');
    await as(director).get(`/admin/audit?entityId=${hr.id}`).expect(200);
  });

  it('exports CSV for Excel, defuses formulas, and records the export', async () => {
    const admin = await makeUser('admin');
    // A display name a spreadsheet would run as a formula.
    const target = await makeUser('stores');
    await prisma.user.update({
      where: { id: target.id },
      data: { displayName: '=HYPERLINK("x")' },
    });
    await as(admin).post(`/admin/users/${target.id}/unlock`, {}).expect(200);

    const res = await as(admin).get(`/admin/audit/export?entityId=${target.id}`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    const lines = res.text.slice(1).trim().split('\r\n');
    expect(lines[0]).toMatch(/^When \(IST\),Who,Username/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2},/);
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"") (`); // entity label starts with the name
    expect(lines[1]).not.toMatch(/,=HYPERLINK/);

    const recorded = await prisma.auditEvent.findFirstOrThrow({
      where: { actorId: admin.id, event: 'audit.exported' },
    });
    expect(recorded.details).toEqual({ filters: { entityId: target.id }, rows: 1 });
  });
});
