import { type INestApplication } from '@nestjs/common';
import { APPROVAL_SUBJECTS, type Paise } from '@erp/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Authenticated, AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { SessionPolicy } from '../src/auth/session-policy';
import { PrismaService } from '../src/prisma/prisma.service';
import { ApprovalRulesService } from '../src/settings/approval-rules.service';
import { NumberingService } from '../src/settings/numbering.service';
import { FakeClock, createTestApp } from './app';

/**
 * Company settings (Phase 4): profile, branding, session timeouts, numbering series and the
 * approval-limit rules engine. Settings are put back after each test (one shared database).
 */

const PREFIX = 'zz.settings.';
const ROLE_PREFIX = 'zz_set_';
const PASSWORD = 'river stone lantern 47';
// 26-11-2026, 10:00 in India.
const clock = new FakeClock(new Date('2026-11-26T04:30:00.000Z'));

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

async function makeUser(role: string): Promise<Actor> {
  seq += 1;
  const user = await prisma.user.create({
    data: {
      username: `${PREFIX}${Date.now()}.${seq}`,
      displayName: `Settings Tester ${seq}`,
      passwordHash: await hashPassword(PASSWORD, 12),
      roleKey: role,
      totpEnabledAt: new Date(),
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

/** An Authenticated for calling services directly. */
async function authOf(actor: Actor): Promise<Authenticated> {
  return app.get(AuthService).authenticate(actor.token);
}

const L = (rupees: number) => (BigInt(rupees) * 100n) as Paise;

// Settings rows as they were before the tests, put back afterwards.
let saved: {
  profile: unknown;
  branding: unknown;
  security: unknown;
  series: unknown[];
};

// Series no seeded document uses yet (indents are seeded from Phase 10).
const TEST_SERIES = ['work_order', 'site_fund_voucher', 'credit_note'];

async function restore() {
  await prisma.companyProfile.deleteMany({});
  if (saved.profile) await prisma.companyProfile.create({ data: saved.profile as never });
  await prisma.branding.deleteMany({});
  if (saved.branding) await prisma.branding.create({ data: saved.branding as never });
  await prisma.securitySettings.deleteMany({});
  if (saved.security) await prisma.securitySettings.create({ data: saved.security as never });
  await app.get(SessionPolicy).ensureFresh(true);
  await prisma.issuedNumber.deleteMany({ where: { seriesKey: { in: TEST_SERIES } } });
  await prisma.numberCounter.deleteMany({ where: { seriesKey: { in: TEST_SERIES } } });
  for (const s of saved.series as { key: string }[]) {
    await prisma.numberSeries.update({ where: { key: s.key }, data: s as never });
  }
  await prisma.approvalPolicyVersion.deleteMany({
    where: { effectiveFrom: { gt: new Date('2026-11-25T00:00:00.000Z') } },
  });
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  await prisma.documentFolder.deleteMany({ where: { project: { code: { startsWith: 'ZZS-' } } } });
  await prisma.project.deleteMany({ where: { code: { startsWith: 'ZZS-' } } });
  await prisma.role.deleteMany({ where: { key: { startsWith: ROLE_PREFIX } } });
}

beforeAll(async () => {
  app = await createTestApp({}, { clock });
  prisma = app.get(PrismaService);
  saved = {
    profile: await prisma.companyProfile.findUnique({ where: { id: 1 } }),
    branding: await prisma.branding.findUnique({ where: { id: 1 } }),
    security: await prisma.securitySettings.findUnique({ where: { id: 1 } }),
    series: await prisma.numberSeries.findMany({ where: { key: { in: TEST_SERIES } } }),
  };
  await prisma.approvalPolicyVersion.deleteMany({
    where: { effectiveFrom: { gt: new Date('2026-11-25T00:00:00.000Z') } },
  });
});

afterEach(restore);

afterAll(async () => {
  await app.close();
});

const PROFILE = {
  legalName: 'Demo Builders Private Limited',
  tradeName: 'Demo Builders',
  addressLine1: '1 Demo Road',
  addressLine2: '',
  city: 'New Delhi',
  stateCode: '07',
  pinCode: '110001',
  gstin: '07abcde1234f1z2',
  pan: 'ABCDE1234F',
  tan: '',
  cin: '',
  phone: '',
  email: '',
  website: '',
};

describe('defaults from the migration', () => {
  it('has a numbering series for every document type and the starting approval limits', async () => {
    const { DOCUMENT_TYPES, DEFAULT_APPROVAL_POLICIES, DEFAULT_APPROVAL_EFFECTIVE_FROM } =
      await import('@erp/shared');
    const series = await prisma.numberSeries.findMany();
    for (const d of DOCUMENT_TYPES) {
      expect(
        series.find((s) => s.key === d.key),
        d.key,
      ).toBeDefined();
    }
    for (const subject of APPROVAL_SUBJECTS) {
      const first = await prisma.approvalPolicyVersion.findUniqueOrThrow({
        where: {
          subject_effectiveFrom: {
            subject: subject.key,
            effectiveFrom: new Date(`${DEFAULT_APPROVAL_EFFECTIVE_FROM}T00:00:00.000Z`),
          },
        },
        include: { levels: { orderBy: { position: 'asc' } } },
      });
      const expected = DEFAULT_APPROVAL_POLICIES[subject.key]!;
      expect(first.mode, subject.key).toBe(expected.mode);
      expect(first.levels.map((l) => [l.roleKey, l.upToPaise])).toEqual(
        expected.levels.map((l) => [l.roleKey, l.upTo]),
      );
    }
  });
});

describe('company profile', () => {
  it('saves, normalises and records each changed field', async () => {
    await prisma.companyProfile.deleteMany({});
    const admin = await makeUser('admin');
    expect((await as(admin).get('/admin/settings/company').expect(200)).body).toEqual({
      profile: null,
    });
    const first = await as(admin).put('/admin/settings/company', PROFILE).expect(200);
    expect(first.body).toMatchObject({
      gstin: '07ABCDE1234F1Z2',
      tan: null,
      updatedBy: expect.stringContaining('Settings Tester'),
    });
    await as(admin)
      .put('/admin/settings/company', { ...PROFILE, city: 'Delhi' })
      .expect(200);
    const events = await prisma.auditEvent.findMany({
      where: { entityType: 'company_profile', actorId: admin.id },
      orderBy: { seq: 'asc' },
    });
    expect(events.map((e) => e.summary)).toEqual([
      'Saved the company profile for the first time',
      'Changed the company profile: city',
    ]);
    expect(events[1]!.changes).toEqual([{ field: 'city', from: 'New Delhi', to: 'Delhi' }]);
  });

  it('refuses a GSTIN from another state, a failed check digit, or a PAN that does not match', async () => {
    const admin = await makeUser('admin');
    for (const bad of [
      { stateCode: '27' },
      { gstin: '07ABCDE1234F1Z3' },
      { pan: 'ABCDE9999F' },
      { pinCode: '01234' },
    ]) {
      const res = await as(admin)
        .put('/admin/settings/company', { ...PROFILE, ...bad })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
  });

  it('the Director may read settings but not change them', async () => {
    const director = await makeUser('director');
    await as(director).get('/admin/settings/company').expect(200);
    await as(director).put('/admin/settings/company', PROFILE).expect(403);
  });
});

describe('branding', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const dataUrl = (type: string, bytes: Buffer) =>
    `data:${type};base64,${bytes.toString('base64')}`;

  it('is public, starts as placeholders, and serves an uploaded logo safely', async () => {
    await prisma.branding.deleteMany({});
    expect((await http().get('/api/branding').expect(200)).body).toEqual({
      companyName: 'Your Company Name',
      productName: 'Construction ERP',
      logoUrl: '/placeholder-logo.svg',
    });
    await http().get('/api/branding/logo').expect(404);

    const admin = await makeUser('admin');
    const saved = await as(admin)
      .put('/admin/settings/branding', {
        companyName: 'Demo Builders',
        productName: 'Demo ERP',
        logo: dataUrl('image/png', png),
      })
      .expect(200);
    expect(saved.body).toMatchObject({ placeholderLogo: false, companyName: 'Demo Builders' });

    const pub = (await http().get('/api/branding').expect(200)).body;
    expect(pub.logoUrl).toMatch(/^\/api\/branding\/logo\?v=\d+$/);
    const logo = await http().get(pub.logoUrl).buffer(true).expect(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.headers['content-security-policy']).toContain("default-src 'none'");
    expect(logo.headers['content-security-policy']).toContain('sandbox');
    expect(logo.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(logo.body as Buffer, png)).toBe(0);

    // Keep the logo when it is left out; go back to the placeholder with null.
    await as(admin)
      .put('/admin/settings/branding', { companyName: 'Demo Builders', productName: 'Demo ERP 2' })
      .expect(200);
    expect((await http().get('/api/branding').expect(200)).body.logoUrl).toBe(pub.logoUrl);
    await as(admin)
      .put('/admin/settings/branding', {
        companyName: 'Demo Builders',
        productName: 'Demo ERP',
        logo: null,
      })
      .expect(200);
    expect((await http().get('/api/branding').expect(200)).body.logoUrl).toBe(
      '/placeholder-logo.svg',
    );

    const events = await prisma.auditEvent.findMany({
      where: { event: 'settings.branding_updated', actorId: admin.id },
      orderBy: { seq: 'asc' },
    });
    expect(events).toHaveLength(3);
    expect(events[0]!.changes).toEqual(
      expect.arrayContaining([
        { field: 'logo', from: 'placeholder', to: 'uploaded (image/png, 12 bytes)' },
      ]),
    );
    expect(jsonOf(events)).not.toContain(png.toString('base64'));
  });

  it('refuses files that are not what they claim, and SVG with script', async () => {
    const admin = await makeUser('admin');
    const base = { companyName: 'Demo Builders', productName: 'Demo ERP' };
    const jpegLabelled = await as(admin)
      .put('/admin/settings/branding', { ...base, logo: dataUrl('image/jpeg', png) })
      .expect(400);
    expect(jpegLabelled.body.code).toBe('SETTINGS_INVALID_LOGO');
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const svgRes = await as(admin)
      .put('/admin/settings/branding', { ...base, logo: dataUrl('image/svg+xml', svg) })
      .expect(400);
    expect(svgRes.body.message).toContain('scripts');
    await as(admin)
      .put('/admin/settings/branding', { ...base, logo: dataUrl('text/html', svg) })
      .expect(400);
    const tooBig = Buffer.concat([png, Buffer.alloc(256 * 1024)]);
    await as(admin)
      .put('/admin/settings/branding', { ...base, logo: dataUrl('image/png', tooBig) })
      .expect(400);
  });
});

describe('session timeouts', () => {
  it('a saved web idle timeout applies to every session at once; empty goes back to the default', async () => {
    const admin = await makeUser('admin');
    const before = (await as(admin).get('/admin/settings/security').expect(200)).body;
    expect(before.saved.webIdleMinutes).toBeNull();
    expect(before.effective.webIdleMinutes).toBe(before.defaults.webIdleMinutes);

    // Wrong password: nothing saved.
    await as(admin)
      .put('/admin/settings/security', { ...before.saved, webIdleMinutes: 10, password: 'nope' })
      .expect(400);
    // Out of bounds.
    await as(admin)
      .put('/admin/settings/security', { ...before.saved, webIdleMinutes: 2, password: PASSWORD })
      .expect(400);
    const after = await as(admin)
      .put('/admin/settings/security', { ...before.saved, webIdleMinutes: 10, password: PASSWORD })
      .expect(200);
    expect(after.body.effective.webIdleMinutes).toBe(10);

    const hr = await makeUser('hr');
    const webSession = await app
      .get(AuthService)
      .openSession(await prisma.user.findUniqueOrThrow({ where: { id: hr.id } }), 'web', {});
    const web = { id: hr.id, username: hr.username, token: webSession.token };
    const me = await as(web).get('/auth/me').expect(200);
    expect(me.body.session.idleTimeoutSeconds).toBe(600);
    clock.advance(11 * 60_000);
    const expired = await as(web).get('/auth/me').expect(401);
    expect(expired.body.code).toBe('SESSION_EXPIRED');

    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { event: 'settings.security_updated', actorId: admin.id },
    });
    expect(event.changes).toEqual([{ field: 'webIdleMinutes', from: null, to: 10 }]);
  });
});

describe('session timeouts, absolute limit', () => {
  it('lowering the absolute limit also ends sessions opened before the change', async () => {
    const admin = await makeUser('admin');
    const hr = await makeUser('hr');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: hr.id } });
    const opened = await app.get(AuthService).openSession(user, 'web', {});
    const web = { ...hr, token: opened.token };
    // Keep it active: touch it every 20 minutes (the idle limit is 30).
    for (let i = 0; i < 7; i++) {
      clock.advance(20 * 60_000);
      await as(web).get('/auth/me').expect(200);
    }
    // 2 h 20 min old and active. Lower the web absolute limit to 2 hours: it ends now.
    const current = (await as(admin).get('/admin/settings/security').expect(200)).body.saved;
    await as(admin)
      .put('/admin/settings/security', { ...current, webAbsoluteHours: 2, password: PASSWORD })
      .expect(200);
    const res = await as(web).get('/auth/me').expect(401);
    expect(res.body.code).toBe('SESSION_EXPIRED');
  });
});

describe('numbering series', () => {
  it('gives out numbers in order per financial year, and a failed save gives its number back', async () => {
    const numbering = app.get(NumberingService);
    const next = (date: string) =>
      prisma.$transaction((tx) => numbering.next(tx, 'work_order', { date }));
    expect(await next('2090-04-01')).toBe('WO/2090-91/0001');
    expect(await next('2091-03-31')).toBe('WO/2090-91/0002');
    // Rolled back: the number is not used up.
    await expect(
      prisma.$transaction(async (tx) => {
        await numbering.next(tx, 'work_order', { date: '2090-06-01' });
        throw new Error('document failed to save');
      }),
    ).rejects.toThrow('document failed to save');
    expect(await next('2090-06-01')).toBe('WO/2090-91/0003');
    // New financial year, new counter.
    expect(await next('2091-04-01')).toBe('WO/2091-92/0001');
  });

  it('never repeats or skips under parallel saves', async () => {
    const numbering = app.get(NumberingService);
    const numbers = await Promise.all(
      Array.from({ length: 25 }, () =>
        prisma.$transaction((tx) => numbering.next(tx, 'work_order', { date: '2092-05-05' }), {
          timeout: 20_000,
        }),
      ),
    );
    const seqs = numbers.map((n) => Number(n.split('/').pop())).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });

  it('counts per project when set, and needs the project', async () => {
    const numbering = app.get(NumberingService);
    const [a, b] = await Promise.all(
      ['ZZS-A', 'ZZS-B'].map((code) =>
        prisma.project.create({
          data: { code, name: code, type: 'CONTRACT', status: 'ACTIVE', city: 'Testpur' },
        }),
      ),
    );
    const next = (projectId?: string) =>
      prisma.$transaction((tx) =>
        numbering.next(tx, 'site_fund_voucher', { date: '2090-07-01', projectId }),
      );
    expect(await next(a!.id)).toBe('SFV/ZZS-A/2090-91/0001');
    expect(await next(a!.id)).toBe('SFV/ZZS-A/2090-91/0002');
    expect(await next(b!.id)).toBe('SFV/ZZS-B/2090-91/0001');
    await expect(next()).rejects.toMatchObject({
      response: { code: 'NUMBERING_PROJECT_REQUIRED' },
    });
  });

  it('settings changes never make a number repeat', async () => {
    const admin = await makeUser('admin');
    const numbering = app.get(NumberingService);
    const next = () =>
      prisma.$transaction((tx) => numbering.next(tx, 'work_order', { date: '2093-05-01' }));
    expect(await next()).toBe('WO/2093-94/0001');
    expect(await next()).toBe('WO/2093-94/0002');
    // Switch to one counter for ever: the new counter starts at 1, but 0001 and 0002 are taken.
    await as(admin)
      .patch('/admin/numbering/work_order', {
        pattern: 'WO/{FY}/{SEQ:4}',
        reset: 'never',
        scope: 'company',
        startAt: 1,
      })
      .expect(200);
    expect(await next()).toBe('WO/2093-94/0003');
    const issued = await prisma.issuedNumber.count({
      where: { seriesKey: 'work_order', number: { startsWith: 'WO/2093-94/' } },
    });
    expect(issued).toBe(3);
  });

  it('refuses patterns that would repeat numbers or break GST rules, and records changes', async () => {
    const admin = await makeUser('admin');
    const bad = await as(admin)
      .patch('/admin/numbering/work_order', {
        pattern: 'WO/{SEQ}',
        reset: 'yearly',
        scope: 'company',
        startAt: 1,
      })
      .expect(400);
    expect(bad.body.code).toBe('NUMBERING_SERIES_INVALID');
    expect(bad.body.details[0]).toContain('{FY}');
    const gst = await as(admin)
      .patch('/admin/numbering/credit_note', {
        pattern: 'CREDIT/{FY}/{SEQ:5}',
        reset: 'yearly',
        scope: 'company',
        startAt: 1,
      })
      .expect(400);
    expect(gst.body.details.join(' ')).toContain('16 characters');
    await as(admin)
      .patch('/admin/numbering/nope', {
        pattern: 'X{SEQ}',
        reset: 'never',
        scope: 'company',
        startAt: 1,
      })
      .expect(404);

    const ok = await as(admin)
      .patch('/admin/numbering/work_order', {
        pattern: 'Q/{FYS}/{SEQ:3}',
        reset: 'yearly',
        scope: 'company',
        startAt: 500,
      })
      .expect(200);
    expect(ok.body.nextPreview).toBe('Q/26-27/500');
    const list = (await as(admin).get('/admin/numbering').expect(200)).body;
    expect(list.find((s: { key: string }) => s.key === 'work_order')).toMatchObject({
      startAt: 500,
    });
    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { event: 'settings.numbering_updated', actorId: admin.id },
    });
    expect(event.changes).toEqual([
      { field: 'pattern', from: 'WO/{FY}/{SEQ:4}', to: 'Q/{FYS}/{SEQ:3}' },
      { field: 'startAt', from: 1, to: 500 },
    ]);
  });
});

describe('approval limits', () => {
  it('lists every kind of document with its starting limits and the roles that may approve', async () => {
    const admin = await makeUser('admin');
    const list = (await as(admin).get('/admin/approval-rules').expect(200)).body;
    expect(list).toHaveLength(APPROVAL_SUBJECTS.length);
    const payment = list.find((s: { key: string }) => s.key === 'payment');
    expect(payment.approverRoles.map((r: { key: string }) => r.key).sort()).toEqual([
      'director',
      'finance',
    ]);
    expect(payment.versions[0]).toMatchObject({
      effectiveFrom: '2026-04-01',
      mode: 'chain',
      current: true,
      editable: false,
      levels: [
        { roleKey: 'finance', roleName: 'Finance', upTo: '20000000' },
        { roleKey: 'director', roleName: 'Director', upTo: null },
      ],
    });
  });

  it('says who must approve an amount', async () => {
    const director = await makeUser('director');
    const check = (amount: string) =>
      as(director).post('/admin/approval-rules/check', {
        subject: 'payment',
        amount,
        date: '2026-11-26',
      });
    expect((await check('20000000').expect(200)).body.steps).toEqual([
      { roleKeys: ['finance'], roleNames: ['Finance'] },
    ]);
    expect((await check('20000001').expect(200)).body.steps).toEqual([
      { roleKeys: ['finance'], roleNames: ['Finance'] },
      { roleKeys: ['director'], roleNames: ['Director'] },
    ]);
    await check('-5').expect(400);
    const early = await as(director)
      .post('/admin/approval-rules/check', {
        subject: 'payment',
        amount: '100',
        date: '2026-03-31',
      })
      .expect(409);
    expect(early.body.code).toBe('APPROVAL_NO_VERSION');
  });

  it('adds dated limits from today on, edits and deletes only those, and records each change', async () => {
    const admin = await makeUser('admin');
    const body = {
      subject: 'journal',
      effectiveFrom: '2026-12-01',
      mode: 'single',
      selfApproval: false,
      levels: [
        { roleKey: 'finance', upTo: '5000000' },
        { roleKey: 'director', upTo: null },
      ],
      note: 'From December',
      password: PASSWORD,
    };
    // Wrong password, a backdated start, a role that cannot approve journals, a bad ladder.
    await as(admin)
      .post('/admin/approval-rules', { ...body, password: 'nope' })
      .expect(400);
    const backdated = await as(admin)
      .post('/admin/approval-rules', { ...body, effectiveFrom: '2026-11-25' })
      .expect(400);
    expect(backdated.body.details.join(' ')).toContain('today or later');
    const noGrant = await as(admin)
      .post('/admin/approval-rules', {
        ...body,
        levels: [
          { roleKey: 'stores', upTo: '100' },
          { roleKey: 'director', upTo: null },
        ],
      })
      .expect(400);
    expect(noGrant.body.details.join(' ')).toContain('Stores role cannot approve');
    await as(admin)
      .post('/admin/approval-rules', { ...body, levels: [{ roleKey: 'finance', upTo: '100' }] })
      .expect(400);

    const created = await as(admin).post('/admin/approval-rules', body).expect(201);
    expect(created.body).toMatchObject({ editable: true, current: false, note: 'From December' });
    const taken = await as(admin).post('/admin/approval-rules', body).expect(409);
    expect(taken.body.code).toBe('APPROVAL_VERSION_DATE_TAKEN');

    // From 1 December the journal limit is ₹50,000; before it, the starting ₹1,00,000.
    const rules = app.get(ApprovalRulesService);
    expect((await rules.check('journal', L(60_000), '2026-11-30')).steps[0]!.roleKeys).toEqual([
      'finance',
      'director',
    ]);
    expect((await rules.check('journal', L(60_000), '2026-12-01')).steps[0]!.roleKeys).toEqual([
      'director',
    ]);

    await as(admin)
      .patch(`/admin/approval-rules/${created.body.id}`, {
        ...body,
        mode: 'chain',
        password: PASSWORD,
      })
      .expect(200);
    await as(admin)
      .delete(`/admin/approval-rules/${created.body.id}`, { password: PASSWORD })
      .expect(204);

    // History cannot be changed or deleted.
    const starting = await prisma.approvalPolicyVersion.findFirstOrThrow({
      where: { subject: 'journal', effectiveFrom: new Date('2026-04-01T00:00:00.000Z') },
    });
    const locked = await as(admin)
      .patch(`/admin/approval-rules/${starting.id}`, { ...body, effectiveFrom: '2026-11-26' })
      .expect(409);
    expect(locked.body.code).toBe('APPROVAL_VERSION_LOCKED');
    await as(admin)
      .delete(`/admin/approval-rules/${starting.id}`, { password: PASSWORD })
      .expect(409);

    const events = await prisma.auditEvent.findMany({
      where: { entityId: created.body.id },
      orderBy: { seq: 'asc' },
    });
    expect(events.map((e) => e.event)).toEqual([
      'settings.approval_version_created',
      'settings.approval_version_updated',
      'settings.approval_version_deleted',
    ]);
    expect(events[0]!.summary).toContain('Finance up to ₹50,000; Director, any amount');
  });

  it('the rules engine checks the role, the step, the maker and repeat approvals', async () => {
    const rules = app.get(ApprovalRulesService);
    const finance = await authOf(await makeUser('finance'));
    const finance2 = await authOf(await makeUser('finance'));
    const director = await authOf(await makeUser('director'));
    const stores = await authOf(await makeUser('stores'));
    const date = '2026-11-26';
    const maker = { makerUserId: finance2.user.id, approvals: [] };

    // Payment ₹3,00,000 (chain: Finance then Director).
    await rules.assertMayApprove(finance, 'payment', L(3_00_000), date, maker);
    await expect(
      rules.assertMayApprove(director, 'payment', L(3_00_000), date, maker),
    ).rejects.toMatchObject({
      response: {
        code: 'APPROVAL_REFUSED',
        message: expect.stringContaining('cannot give this approval'),
      },
    });
    await expect(
      rules.assertMayApprove(finance2, 'payment', L(3_00_000), date, maker),
    ).rejects.toMatchObject({
      response: { message: expect.stringContaining('someone else must approve') },
    });
    await expect(
      rules.assertMayApprove(stores, 'payment', L(10), date, maker),
    ).rejects.toMatchObject({
      response: { code: 'APPROVAL_REFUSED' },
    });
    const afterFinance = {
      ...maker,
      approvals: [{ userId: finance.user.id, roleKey: 'finance' }],
    };
    await rules.assertMayApprove(director, 'payment', L(3_00_000), date, afterFinance);
    await expect(
      rules.assertMayApprove(finance, 'payment', L(3_00_000), date, afterFinance),
    ).rejects.toMatchObject({ response: { code: 'APPROVAL_REFUSED' } });
    expect((await rules.state('payment', L(3_00_000), date, afterFinance)).status).toBe('pending');
  });

  it('a role that approves in current limits cannot lose the approve permission', async () => {
    const admin = await makeUser('admin');
    const res = await as(admin)
      .patch('/admin/roles/planning', {
        grants: {
          projects: ['view', 'create', 'edit', 'export'],
          indents: ['view'],
        },
        password: PASSWORD,
      })
      .expect(409);
    expect(res.body.message).toContain('approves indents');
    const perms = await prisma.rolePermission.count({
      where: { roleKey: 'planning', module: 'indents', action: 'approve' },
    });
    expect(perms).toBe(1);
  });

  it('a role named in approval limits cannot be deleted', async () => {
    const admin = await makeUser('admin');
    const key = `${ROLE_PREFIX}${Date.now() % 100000}`;
    await as(admin)
      .post('/admin/roles', {
        key,
        name: 'Site accountant',
        description: '',
        allProjects: false,
        requiresMfa: true,
        grants: { site_funds: ['view', 'approve'] },
        password: PASSWORD,
      })
      .expect(201);
    await as(admin)
      .post('/admin/approval-rules', {
        subject: 'site_fund_voucher',
        effectiveFrom: '2026-12-15',
        mode: 'single',
        selfApproval: false,
        levels: [
          { roleKey: key, upTo: '1000000' },
          { roleKey: 'director', upTo: null },
        ],
        note: '',
        password: PASSWORD,
      })
      .expect(201);
    const res = await as(admin).delete(`/admin/roles/${key}`, { password: PASSWORD }).expect(409);
    expect(res.body.message).toContain('approval limits');
    await prisma.approvalPolicyVersion.deleteMany({
      where: { subject: 'site_fund_voucher', effectiveFrom: new Date('2026-12-15T00:00:00.000Z') },
    });
  });
});
