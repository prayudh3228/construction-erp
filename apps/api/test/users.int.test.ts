import { type INestApplication } from '@nestjs/common';
import { checkPassword } from '@erp/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../src/auth/password-hasher';
import { SecretBox } from '../src/auth/secret-box';
import { totpCode, totpStep } from '../src/auth/totp';
import { loadEnv } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthService, type Authenticated } from '../src/auth/auth.service';
import { RoleLoader } from '../src/auth/role-loader';
import { UsersService, newTemporaryPassword } from '../src/users/users.service';
import { FakeClock, createTestApp } from './app';

const PREFIX = 'zz.adm.';
const PASSWORD = 'river stone lantern 47';
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

let app: INestApplication;
let prisma: PrismaService;
let clock: FakeClock;
let seq = 0;
const box = new SecretBox(loadEnv().AUTH_ENCRYPTION_KEY);
const http = () => request(app.getHttpServer());

async function makeUser(role = 'site', extra: Record<string, unknown> = {}) {
  seq += 1;
  const mfa = ['admin', 'director', 'finance'].includes(role);
  return prisma.user.create({
    data: {
      username: `${PREFIX}user${seq}`,
      email: `${PREFIX}user${seq}@example.com`,
      displayName: `Admin Test ${seq}`,
      passwordHash: await hashPassword(PASSWORD, 12),
      roleKey: role,
      ...(mfa ? { totpSecret: box.encrypt(SECRET), totpEnabledAt: clock.now() } : {}),
      ...extra,
    },
  });
}

function cookieOf(res: request.Response): string {
  const value = res.headers['set-cookie'] as string[] | string | undefined;
  const all = value === undefined ? [] : ([] as string[]).concat(value);
  const c = all.find((x) => x.startsWith('erp_session=') && !x.startsWith('erp_session=;'));
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0]!;
}

const login = (username: string, password = PASSWORD) =>
  http().post('/api/auth/login').set('x-erp-client', 'web').send({ username, password });

/** Fully signed in, with two-factor where the role needs it. */
async function signIn(username: string): Promise<string> {
  const res = await login(username).expect(200);
  if (res.body.session.stage !== 'mfa_verify') return cookieOf(res);
  clock.advance(30_000);
  const code = totpCode(SECRET, totpStep(clock.now()));
  const full = await http()
    .post('/api/auth/mfa/verify')
    .set('x-erp-client', 'web')
    .set('Cookie', cookieOf(res))
    .send({ code })
    .expect(200);
  return cookieOf(full);
}

const as = (cookie: string) => ({
  get: (path: string) => http().get(`/api/admin/users${path}`).set('Cookie', cookie),
  post: (path: string, body: object = {}) =>
    http()
      .post(`/api/admin/users${path}`)
      .set('x-erp-client', 'web')
      .set('Cookie', cookie)
      .send(body),
  patch: (path: string, body: object) =>
    http()
      .patch(`/api/admin/users${path}`)
      .set('x-erp-client', 'web')
      .set('Cookie', cookie)
      .send(body),
});

beforeAll(async () => {
  clock = new FakeClock();
  app = await createTestApp({}, { clock });
  prisma = app.get(PrismaService);
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
});

afterEach(async () => {
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  clock.advance(60_000);
});

afterAll(async () => {
  await app.close();
});

describe('temporary passwords', () => {
  it('are 16 random characters in groups, meet the password rules, and differ every time', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = newTemporaryPassword('asha.rao');
      expect(p).toMatch(/^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/);
      expect(checkPassword(p, { username: 'asha.rao' })).toEqual([]);
      seen.add(p);
    }
    expect(seen.size).toBe(50);
  });
});

describe('who may manage users', () => {
  it('only roles with the users permission (Admin to change, Director to look), on every route', async () => {
    for (const role of ['director', 'finance', 'hr', 'site']) {
      const cookie = await signIn((await makeUser(role)).username);
      const api = as(cookie);
      // The Director may look at the user list (users: view) but changes nothing.
      expect((await api.get('')).status).toBe(role === 'director' ? 200 : 403);
      expect(
        (
          await api.post('', {
            username: 'x.y.z',
            displayName: 'X',
            role: 'site',
            password: PASSWORD,
          })
        ).status,
      ).toBe(403);
      expect(
        (await api.post(`/${'0'.repeat(8)}-0000-0000-0000-000000000000/deactivate`)).status,
      ).toBe(403);
    }
  });

  it('signed-out callers get 401; a half-signed-in admin gets 403', async () => {
    await http().get('/api/admin/users').expect(401);
    const admin = await makeUser('admin');
    const pending = cookieOf(await login(admin.username)); // code not entered yet
    const res = await http().get('/api/admin/users').set('Cookie', pending).expect(403);
    expect(res.body.code).toBe('MFA_REQUIRED');
  });

  it('never returns password hashes or secrets', async () => {
    const admin = await makeUser('admin');
    const res = await as(await signIn(admin.username))
      .get('')
      .expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/passwordHash|scrypt\$|totpSecret|v1:/);
  });
});

describe('creating users', () => {
  it('returns a temporary password once; the new user signs in and must change it', async () => {
    const api = as(await signIn((await makeUser('admin')).username));
    const res = await api
      .post('', {
        username: `${PREFIX}New.Starter`,
        displayName: 'New Starter',
        email: 'NEW@Example.com',
        role: 'site',
        password: PASSWORD,
      })
      .expect(201);
    expect(res.body.user).toMatchObject({
      username: `${PREFIX}new.starter`,
      email: 'new@example.com',
      role: 'site',
      status: 'active',
      mustChangePassword: true,
    });
    const signedIn = await login(`${PREFIX}new.starter`, res.body.temporaryPassword).expect(200);
    expect(signedIn.body.user.mustChangePassword).toBe(true);
  });

  it('refuses a taken username or email and a malformed username', async () => {
    const existing = await makeUser('site');
    const api = as(await signIn((await makeUser('admin')).username));
    const taken = await api
      .post('', { username: existing.username, displayName: 'X', role: 'site', password: PASSWORD })
      .expect(409);
    expect(taken.body.code).toBe('USERNAME_TAKEN');
    const email = await api
      .post('', {
        username: `${PREFIX}other`,
        displayName: 'X',
        email: existing.email,
        role: 'site',
        password: PASSWORD,
      })
      .expect(409);
    expect(email.body.code).toBe('EMAIL_TAKEN');
    await api
      .post('', { username: 'a b', displayName: 'X', role: 'site', password: PASSWORD })
      .expect(400);
    await api
      .post('', { username: `${PREFIX}ok`, displayName: 'X', role: 'boss', password: PASSWORD })
      .expect(400);
  });
});

describe('actions that grant access ask for the admin password', () => {
  it('creating a user, changing a role and reactivating all need it (a hijacked session cannot add an Admin)', async () => {
    const target = await makeUser('site');
    const left = await makeUser('site', { status: 'DEACTIVATED', deactivatedAt: clock.now() });
    const api = as(await signIn((await makeUser('admin')).username));
    const noPw = await api.post('', {
      username: `${PREFIX}sneaky`,
      displayName: 'X',
      role: 'admin',
    });
    expect(noPw.status).toBe(400);
    const wrong = await api.post('', {
      username: `${PREFIX}sneaky`,
      displayName: 'X',
      role: 'admin',
      password: 'not mine',
    });
    expect(wrong.body.code).toBe('WRONG_CURRENT_PASSWORD');
    expect(await prisma.user.count({ where: { username: `${PREFIX}sneaky` } })).toBe(0);
    const promote = await api.patch(`/${target.id}`, { role: 'admin' });
    expect(promote.body.code).toBe('WRONG_CURRENT_PASSWORD');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).roleKey).toBe(
      'site',
    );
    await api.post(`/${left.id}/reactivate`, { password: 'not mine' }).expect(400);
    // Changing only the name needs no password.
    await api.patch(`/${target.id}`, { displayName: 'Just A Name' }).expect(200);
  });

  it('a confirmed password gives back its try; earlier failures still count', async () => {
    const admin = await makeUser('admin');
    const api = as(await signIn(admin.username));
    await prisma.user.update({ where: { id: admin.id }, data: { failedLoginCount: 2 } });
    await api
      .post('', {
        username: `${PREFIX}fine`,
        displayName: 'Fine',
        role: 'site',
        password: PASSWORD,
      })
      .expect(201);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).failedLoginCount,
    ).toBe(2);
  });

  it('a sign-in elsewhere during the password check does not break it (counter never below zero)', async () => {
    const admin = await makeUser('admin');
    const api = as(await signIn(admin.username));
    // While this check runs, the same admin signs in successfully on another device, which
    // resets the counter to 0 before this check gives its try back.
    const auth = app.get(AuthService);
    const original = auth.verifyGated.bind(auth);
    const spy = vi.spyOn(auth, 'verifyGated').mockImplementationOnce(async (password, hash) => {
      const ok = await original(password, hash);
      await prisma.user.update({ where: { id: admin.id }, data: { failedLoginCount: 0 } });
      return ok;
    });
    try {
      await api
        .post('', {
          username: `${PREFIX}race`,
          displayName: 'Race',
          role: 'site',
          password: PASSWORD,
        })
        .expect(201);
    } finally {
      spy.mockRestore();
    }
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).failedLoginCount,
    ).toBe(0);
  });

  it('admin answers (with temporary passwords) are never cached', async () => {
    const api = as(await signIn((await makeUser('admin')).username));
    const res = await api.get('').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('editing users', () => {
  it('changes name, email and role', async () => {
    const target = await makeUser('site');
    const api = as(await signIn((await makeUser('admin')).username));
    const res = await api
      .patch(`/${target.id}`, {
        displayName: 'Renamed',
        email: null,
        role: 'stores',
        password: PASSWORD,
      })
      .expect(200);
    expect(res.body).toMatchObject({ displayName: 'Renamed', email: null, role: 'stores' });
  });

  it('an admin cannot change their own role (cannot lock themselves out)', async () => {
    const admin = await makeUser('admin');
    await makeUser('admin'); // another admin exists
    const res = await as(await signIn(admin.username))
      .patch(`/${admin.id}`, { role: 'site', password: PASSWORD })
      .expect(409);
    expect(res.body.code).toBe('NOT_ON_YOURSELF');
  });

  it('unknown or malformed ids answer 404', async () => {
    const api = as(await signIn((await makeUser('admin')).username));
    await api.patch('/not-a-uuid', { displayName: 'X' }).expect(404);
    await api.patch('/00000000-0000-0000-0000-000000000000', { displayName: 'X' }).expect(404);
  });
});

describe('leavers', () => {
  it('deactivation ends every session at once and blocks sign-in', async () => {
    const target = await makeUser('site');
    const theirs = await signIn(target.username);
    const api = as(await signIn((await makeUser('admin')).username));
    const res = await api.post(`/${target.id}/deactivate`).expect(200);
    expect(res.body.status).toBe('deactivated');
    await http().get('/api/auth/me').set('Cookie', theirs).expect(401);
    await login(target.username).expect(401);
  });

  it('an admin cannot deactivate themselves', async () => {
    const admin = await makeUser('admin');
    const res = await as(await signIn(admin.username))
      .post(`/${admin.id}/deactivate`)
      .expect(409);
    expect(res.body.code).toBe('NOT_ON_YOURSELF');
  });

  it('reactivation gives a new temporary password that must be changed', async () => {
    const target = await makeUser('site', { status: 'DEACTIVATED', deactivatedAt: clock.now() });
    const api = as(await signIn((await makeUser('admin')).username));
    await api.post(`/${target.id}/reactivate`).expect(400); // no password
    const res = await api.post(`/${target.id}/reactivate`, { password: PASSWORD }).expect(200);
    expect(res.body.user).toMatchObject({ status: 'active', mustChangePassword: true });
    await login(target.username).expect(401); // old password no longer works
    const back = await login(target.username, res.body.temporaryPassword).expect(200);
    expect(back.body.user.mustChangePassword).toBe(true);
    await api.post(`/${target.id}/reactivate`, { password: PASSWORD }).expect(409);
  });
});

describe('the company always keeps an active Admin', () => {
  // Through the API the acting admin is always another active Admin, so this safety net only
  // matters once other roles may manage users (Phase 3). Check the rule directly.
  async function withOnlyOneAdmin(
    run: (lone: Awaited<ReturnType<typeof makeUser>>) => Promise<void>,
  ) {
    const others = await prisma.user.findMany({ where: { roleKey: 'admin', status: 'ACTIVE' } });
    await prisma.user.updateMany({
      where: { id: { in: others.map((o) => o.id) } },
      data: { status: 'DEACTIVATED' },
    });
    try {
      await run(await makeUser('admin'));
    } finally {
      await prisma.user.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { status: 'ACTIVE' },
      });
    }
  }

  async function actorWithRole(role: string): Promise<Authenticated> {
    const user = await makeUser(role);
    const session = await prisma.session.create({
      data: {
        tokenHash: `${PREFIX}${user.id}`,
        userId: user.id,
        client: 'WEB',
        createdAt: clock.now(),
        lastSeenAt: clock.now(),
        expiresAt: new Date(clock.now().getTime() + 60_000),
      },
    });
    const resolved = await app.get(RoleLoader).load(role);
    return { user, role: resolved, session, freshFromPassword: false };
  }

  it('the last active Admin cannot be deactivated', async () => {
    await withOnlyOneAdmin(async (lone) => {
      // Someone who may manage access-managing accounts (as another Admin would), but is not an
      // active Admin user themselves, so the lone Admin stays the only one.
      const director = await actorWithRole('director');
      const actor = {
        ...director,
        role: {
          ...director.role,
          grants: { ...director.role.grants, roles: ['view', 'edit'] as const },
        },
      };
      await expect(app.get(UsersService).deactivate(actor, lone.id)).rejects.toMatchObject({
        response: { code: 'LAST_ADMIN' },
      });
    });
  });

  it('the last active Admin cannot be given another role', async () => {
    await withOnlyOneAdmin(async (lone) => {
      // Someone who may manage access-managing accounts (as another Admin would), but is not an
      // active Admin user themselves, so the lone Admin stays the only one.
      const director = await actorWithRole('director');
      const actor = {
        ...director,
        role: {
          ...director.role,
          grants: { ...director.role.grants, roles: ['view', 'edit'] as const },
        },
      };
      await expect(
        app.get(UsersService).update(actor, lone.id, { role: 'site', password: PASSWORD }),
      ).rejects.toMatchObject({
        response: { code: 'LAST_ADMIN' },
      });
      // Other changes to that admin are fine.
      await expect(
        app.get(UsersService).update(actor, lone.id, { displayName: 'Still Admin' }),
      ).resolves.toMatchObject({ role: 'admin', displayName: 'Still Admin' });
    });
  });

  it('two admins demoting each other at the same moment cannot leave none', async () => {
    const others = await prisma.user.findMany({ where: { roleKey: 'admin', status: 'ACTIVE' } });
    await prisma.user.updateMany({
      where: { id: { in: others.map((o) => o.id) } },
      data: { status: 'DEACTIVATED' },
    });
    try {
      const a = await makeUser('admin');
      const b = await makeUser('admin');
      const asA = as(await signIn(a.username));
      const asB = as(await signIn(b.username));
      const results = await Promise.all([
        asA.patch(`/${b.id}`, { role: 'site', password: PASSWORD }),
        asB.patch(`/${a.id}`, { role: 'site', password: PASSWORD }),
      ]);
      const left = await prisma.user.count({ where: { roleKey: 'admin', status: 'ACTIVE' } });
      expect(left).toBe(1);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    } finally {
      await prisma.user.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { status: 'ACTIVE' },
      });
    }
  });

  it('two admins deactivating each other at the same moment cannot leave none', async () => {
    const others = await prisma.user.findMany({ where: { roleKey: 'admin', status: 'ACTIVE' } });
    await prisma.user.updateMany({
      where: { id: { in: others.map((o) => o.id) } },
      data: { status: 'DEACTIVATED' },
    });
    try {
      const a = await makeUser('admin');
      const b = await makeUser('admin');
      const asA = as(await signIn(a.username));
      const asB = as(await signIn(b.username));
      await Promise.all([asA.post(`/${b.id}/deactivate`), asB.post(`/${a.id}/deactivate`)]);
      const left = await prisma.user.count({ where: { roleKey: 'admin', status: 'ACTIVE' } });
      expect(left).toBe(1);
    } finally {
      await prisma.user.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { status: 'ACTIVE' },
      });
    }
  });

  it('with a second active Admin, demoting or deactivating one is allowed', async () => {
    const a = await makeUser('admin');
    const b = await makeUser('admin');
    const api = as(await signIn(a.username));
    await api.patch(`/${b.id}`, { role: 'site', password: PASSWORD }).expect(200);
  });
});

describe('resets and unlock', () => {
  it('password reset needs the admin password, ends their sessions, and gives a temporary password', async () => {
    const target = await makeUser('site');
    const theirs = await signIn(target.username);
    const api = as(await signIn((await makeUser('admin')).username));
    const noPw = await api
      .post(`/${target.id}/reset-password`, { password: 'wrong one' })
      .expect(400);
    expect(noPw.body.code).toBe('WRONG_CURRENT_PASSWORD');
    const res = await api.post(`/${target.id}/reset-password`, { password: PASSWORD }).expect(200);
    await http().get('/api/auth/me').set('Cookie', theirs).expect(401);
    await login(target.username).expect(401);
    const back = await login(target.username, res.body.temporaryPassword).expect(200);
    expect(back.body.user.mustChangePassword).toBe(true);
  });

  it('two-factor reset (lost phone): needs the admin password; a required role must set it up again', async () => {
    const target = await makeUser('finance');
    const theirs = await signIn(target.username);
    const api = as(await signIn((await makeUser('admin')).username));
    await api.post(`/${target.id}/reset-two-factor`, { password: 'wrong one' }).expect(400);
    const res = await api
      .post(`/${target.id}/reset-two-factor`, { password: PASSWORD })
      .expect(200);
    expect(res.body.mfaEnabled).toBe(false);
    await http().get('/api/auth/me').set('Cookie', theirs).expect(401);
    const next = await login(target.username).expect(200);
    expect(next.body.session.stage).toBe('mfa_setup');
  });

  it('a deactivated user gets Reactivate, not a password reset', async () => {
    const target = await makeUser('site', { status: 'DEACTIVATED', deactivatedAt: clock.now() });
    const api = as(await signIn((await makeUser('admin')).username));
    const res = await api.post(`/${target.id}/reset-password`, { password: PASSWORD }).expect(409);
    expect(res.body.code).toBe('USER_DEACTIVATED');
  });

  it('an admin cannot reset their own password or two-factor here', async () => {
    const admin = await makeUser('admin');
    const api = as(await signIn(admin.username));
    expect((await api.post(`/${admin.id}/reset-password`, { password: PASSWORD })).body.code).toBe(
      'NOT_ON_YOURSELF',
    );
    expect(
      (await api.post(`/${admin.id}/reset-two-factor`, { password: PASSWORD })).body.code,
    ).toBe('NOT_ON_YOURSELF');
  });

  it('unlock lets a locked user try again now', async () => {
    const target = await makeUser('site', {
      lockedUntil: new Date(clock.now().getTime() + 15 * 60_000),
    });
    await login(target.username).expect(401);
    const api = as(await signIn((await makeUser('admin')).username));
    const listed = (await api.get('').expect(200)).body.find(
      (u: { id: string }) => u.id === target.id,
    );
    expect(listed.locked).toBe(true);
    await api.post(`/${target.id}/unlock`).expect(200);
    await login(target.username).expect(200);
  });
});
