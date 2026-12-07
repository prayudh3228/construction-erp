import { type INestApplication } from '@nestjs/common';
import { demoGstin } from '@erp/shared/demo';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, createTestApp } from './app';

/**
 * Party master (Phase 6): groups, parties, duplicate checks, merge, bank accounts (encrypted,
 * masked, audited reveal), bulk import, export, the project client link and the database rules.
 */

const PREFIX = 'zz.parties.';
const NAME = 'ZZ Party'; // every test party's Tally name starts with this
const GROUP = 'ZZ Group'; // every test group's name starts with this
const CODE = 'ZZQ-';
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
      displayName: `Parties Tester ${seq}`,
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

/** Fake PANs only: "ZZY" + type letter + a test letter + serial 0000 (never issued). */
const pan = (type: string, letter: string) => `ZZY${type}${letter}0000Z`;

let creditors: string;
let debtors: string;

function party(name: string, extra: Record<string, unknown> = {}) {
  return {
    tallyName: `${NAME} ${name}`,
    legalName: `${NAME} ${name} Private Limited`,
    groupId: creditors,
    isCreditor: true,
    isDebtor: false,
    constitution: 'company',
    gstRegistration: 'unregistered',
    ...extra,
  };
}

async function cleanup() {
  await prisma.documentFolder.deleteMany({ where: { project: { code: { startsWith: CODE } } } });
  await prisma.project.deleteMany({ where: { code: { startsWith: CODE } } });
  const parties = await prisma.party.findMany({
    where: { tallyName: { startsWith: NAME } },
    select: { id: true },
  });
  const ids = parties.map((p) => p.id);
  await prisma.project.updateMany({
    where: { clientPartyId: { in: ids } },
    data: { clientPartyId: null },
  });
  await prisma.partyBankAccount.deleteMany({ where: { partyId: { in: ids } } });
  await prisma.party.deleteMany({ where: { id: { in: ids }, mergedIntoId: { not: null } } });
  await prisma.party.deleteMany({ where: { id: { in: ids } } });
  for (let i = 0; i < 4; i++) {
    const groups = await prisma.partyGroup.findMany({
      where: { name: { startsWith: GROUP } },
      include: { children: { select: { id: true } } },
    });
    await prisma.partyGroup.deleteMany({
      where: { id: { in: groups.filter((g) => g.children.length === 0).map((g) => g.id) } },
    });
  }
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
}

beforeAll(async () => {
  app = await createTestApp({}, { clock });
  prisma = app.get(PrismaService);
  await cleanup();
  creditors = (await prisma.partyGroup.findFirstOrThrow({ where: { name: 'Sundry Creditors' } }))
    .id;
  debtors = (await prisma.partyGroup.findFirstOrThrow({ where: { name: 'Sundry Debtors' } })).id;
});

afterEach(cleanup);

afterAll(async () => {
  await app.close();
});

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

describe('party groups', () => {
  it('lists the two Tally primary groups and adds subgroups under them, audited', async () => {
    const finance = await makeUser('finance');
    const list = await as(finance).get('/party-groups');
    expect(list.status).toBe(200);
    expect(list.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Sundry Creditors', nature: 'creditor', system: true }),
        expect.objectContaining({ name: 'Sundry Debtors', nature: 'debtor', system: true }),
      ]),
    );
    const res = await as(finance).post('/party-groups', {
      name: `  ${GROUP}   Steel `,
      parentId: creditors,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: `${GROUP} Steel`,
      nature: 'creditor',
      path: `Sundry Creditors / ${GROUP} Steel`,
      depth: 2,
      system: false,
    });
    expect(await lastAudit('partygroup.created')).toMatchObject({ entityId: res.body.id });
    // Names are unique ignoring case.
    const again = await as(finance).post('/party-groups', {
      name: `${GROUP} STEEL`,
      parentId: debtors,
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PARTY_GROUP_NAME_TAKEN');
  });

  it('keeps primary groups fixed, limits depth, and refuses to remove groups in use', async () => {
    const finance = await makeUser('finance');
    const sys = await as(finance).patch(`/party-groups/${creditors}`, { name: 'Vendors' });
    expect(sys.status).toBe(409);
    expect(sys.body.code).toBe('PARTY_GROUP_LOCKED');
    expect((await as(finance).delete(`/party-groups/${creditors}`)).status).toBe(409);

    let parent = creditors;
    for (const level of [2, 3, 4]) {
      const r = await as(finance).post('/party-groups', {
        name: `${GROUP} L${level}`,
        parentId: parent,
      });
      expect(r.status).toBe(201);
      parent = r.body.id;
    }
    const tooDeep = await as(finance).post('/party-groups', {
      name: `${GROUP} L5`,
      parentId: parent,
    });
    expect(tooDeep.status).toBe(409);

    const p = await as(finance).post('/parties', { ...party('In Group'), groupId: parent });
    expect(p.status).toBe(201);
    const off = await as(finance).patch(`/party-groups/${parent}`, { active: false });
    expect(off.status).toBe(409);
    expect(off.body.code).toBe('PARTY_GROUP_IN_USE');
    expect((await as(finance).delete(`/party-groups/${parent}`)).status).toBe(409);

    const empty = await as(finance).post('/party-groups', {
      name: `${GROUP} Empty`,
      parentId: debtors,
    });
    const renamed = await as(finance).patch(`/party-groups/${empty.body.id}`, {
      name: `${GROUP} Renamed`,
    });
    expect(renamed.body).toMatchObject({
      name: `${GROUP} Renamed`,
      path: `Sundry Debtors / ${GROUP} Renamed`,
    });
    expect((await as(finance).delete(`/party-groups/${empty.body.id}`)).status).toBe(204);
    expect(await lastAudit('partygroup.deleted')).toMatchObject({ entityId: empty.body.id });
  });

  it('refuses a party in a switched-off group', async () => {
    const finance = await makeUser('finance');
    const g = await as(finance).post('/party-groups', {
      name: `${GROUP} Off`,
      parentId: creditors,
    });
    await as(finance).patch(`/party-groups/${g.body.id}`, { active: false });
    const res = await as(finance).post('/parties', { ...party('Off Group'), groupId: g.body.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PARTY_BAD_GROUP');
  });
});

describe('creating parties', () => {
  it('Finance adds a registered party; PAN and state come from the GSTIN; audited', async () => {
    const finance = await makeUser('finance');
    const gstin = demoGstin('27', pan('C', 'A'));
    const res = await as(finance).post('/parties', {
      ...party('Alpha'),
      gstRegistration: 'regular',
      gstin: gstin.toLowerCase(),
      phone: '+91 98000 11111',
      email: ' Accounts@Example.com ',
      creditPeriodDays: 30,
      tdsCategory: 'goods',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      tallyName: `${NAME} Alpha`,
      groupPath: 'Sundry Creditors',
      gstin,
      pan: pan('C', 'A'),
      stateCode: '27',
      email: 'accounts@example.com',
      creditPeriodDays: 30,
      tdsCategory: 'goods',
      active: true,
      mergedIntoId: null,
    });
    expect(await lastAudit('party.created')).toMatchObject({
      entityId: res.body.id,
      actorId: finance.id,
      area: 'parties',
    });
    const got = await as(finance).get(`/parties/${res.body.id}`);
    expect(got.body.tallyName).toBe(`${NAME} Alpha`);
  });

  it('Purchase may add parties; the Director may only look', async () => {
    const purchase = await makeUser('purchase');
    expect((await as(purchase).post('/parties', party('Purchase Made'))).status).toBe(201);
    const director = await makeUser('director');
    expect((await as(director).get('/parties')).status).toBe(200);
    const res = await as(director).post('/parties', party('Director Made'));
    expect(res.status).toBe(403);
  });

  it('checks the fields and the rules between them', async () => {
    const finance = await makeUser('finance');
    const bad = async (body: object, detail: RegExp) => {
      const r = await as(finance).post('/parties', body);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.details.join(' ')).toMatch(detail);
    };
    await bad(party('NoRole', { isCreditor: false }), /creditor, debtor or both/);
    await bad(party('NoGstin', { gstRegistration: 'regular' }), /GSTIN of a registered party/);
    await bad(
      party('BadCheck', { gstRegistration: 'regular', gstin: '27ZZYCA0000Z1ZA' }),
      /fails its check/,
    );
    await bad(
      party('PanClash', {
        gstRegistration: 'regular',
        gstin: demoGstin('27', pan('C', 'B')),
        pan: pan('C', 'C'),
      }),
      /PAN must match/,
    );
    await bad(
      party('StateClash', {
        gstRegistration: 'regular',
        gstin: demoGstin('27', pan('C', 'D')),
        stateCode: '24',
      }),
      /registered in Maharashtra/,
    );
    await bad(party('Unreg', { gstin: demoGstin('27', pan('C', 'E')) }), /no GSTIN/);
    await bad(party('Days', { creditPeriodDays: 400 }), /365 days or fewer/);
    await bad(party('Chars', { tallyName: 'ZZ Party <script>' }), /Do not use/);
    await bad(party('Tds', { tdsCategory: 'no_such_one' }), /TDS category/);
    const nature = await as(finance).post('/parties', {
      ...party('Debtor In Creditors'),
      isCreditor: false,
      isDebtor: true,
    });
    expect(nature.status).toBe(409);
    expect(nature.body.code).toBe('PARTY_BAD_GROUP');
  });
});

describe('duplicate checks', () => {
  it('refuses the same Tally name (any case or spacing) and the same GSTIN', async () => {
    const finance = await makeUser('finance');
    const gstin = demoGstin('27', pan('C', 'F'));
    await as(finance).post('/parties', party('Bravo', { gstRegistration: 'regular', gstin }));
    const sameName = await as(finance).post(
      '/parties',
      party('x', { tallyName: `  zz   party BRAVO ` }),
    );
    expect(sameName.status).toBe(409);
    expect(sameName.body.code).toBe('PARTY_TALLY_NAME_TAKEN');
    const sameGstin = await as(finance).post(
      '/parties',
      party('Bravo Two', { gstRegistration: 'regular', gstin, acceptDuplicates: true }),
    );
    expect(sameGstin.status).toBe(409);
    expect(sameGstin.body.code).toBe('PARTY_GSTIN_TAKEN');
  });

  it('asks before saving a party with the same PAN, phone, email or a very similar name', async () => {
    const finance = await makeUser('finance');
    await as(finance).post(
      '/parties',
      party('Charlie Traders', {
        pan: pan('C', 'G'),
        phone: '98000 22222',
        email: 'c@example.com',
      }),
    );
    const similar = party('x', {
      tallyName: `${NAME} M/s. Charlie Traders Pvt. Ltd.`,
      legalName: 'Someone Else',
      pan: pan('C', 'G'),
      phone: '+91-98000-22222',
    });
    const first = await as(finance).post('/parties', similar);
    expect(first.status).toBe(409);
    expect(first.body.code).toBe('PARTY_POSSIBLE_DUPLICATE');
    expect(first.body.details[0]).toMatch(/Same PAN, Very similar name, Same phone number/);

    const check = await as(finance).post('/parties/check', {
      tallyName: similar.tallyName,
      pan: pan('C', 'G'),
      email: 'C@EXAMPLE.COM',
    });
    expect(check.status).toBe(200);
    expect(check.body).toEqual([
      expect.objectContaining({
        tallyName: `${NAME} Charlie Traders`,
        reasons: ['pan', 'name', 'email'],
        blocking: false,
      }),
    ]);
    const saved = await as(finance).post('/parties', { ...similar, acceptDuplicates: true });
    expect(saved.status).toBe(201);
    expect((await lastAudit('party.created'))?.details).toMatchObject({ acceptedDuplicates: true });

    // Editing something unrelated does not ask again.
    const edit = await as(finance).patch(`/parties/${saved.body.id}`, {
      city: 'Pune',
      expectedUpdatedAt: saved.body.updatedAt,
    });
    expect(edit.status).toBe(200);
  });
});

describe('changing parties', () => {
  it('refuses a stale edit, re-derives PAN and state from a new GSTIN, and audits the change', async () => {
    const finance = await makeUser('finance');
    const created = await as(finance).post('/parties', party('Delta'));
    const gstin = demoGstin('29', pan('F', 'H'));
    const res = await as(finance).patch(`/parties/${created.body.id}`, {
      gstRegistration: 'regular',
      gstin,
      constitution: 'firm',
      expectedUpdatedAt: created.body.updatedAt,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ gstin, pan: pan('F', 'H'), stateCode: '29' });
    const audit = await lastAudit('party.updated');
    expect(audit?.changes).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'gstin', from: null, to: gstin })]),
    );
    const stale = await as(finance).patch(`/parties/${created.body.id}`, {
      city: 'Pune',
      expectedUpdatedAt: created.body.updatedAt,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('PARTY_CHANGED_SINCE_READ');
    // A role the group needs cannot be dropped.
    const role = await as(finance).patch(`/parties/${created.body.id}`, {
      isCreditor: false,
      isDebtor: true,
      expectedUpdatedAt: res.body.updatedAt,
    });
    expect(role.status).toBe(409);
    expect(role.body.code).toBe('PARTY_BAD_GROUP');
  });

  it('switches a party off with a reason and on again', async () => {
    const finance = await makeUser('finance');
    const created = await as(finance).post('/parties', party('Echo'));
    const off = await as(finance).patch(`/parties/${created.body.id}`, {
      active: false,
      inactiveReason: 'No longer supplies us',
      expectedUpdatedAt: created.body.updatedAt,
    });
    expect(off.body).toMatchObject({ active: false, inactiveReason: 'No longer supplies us' });
    expect((await lastAudit('party.updated'))?.summary).toMatch(/Switched off/);
    const on = await as(finance).patch(`/parties/${created.body.id}`, {
      active: true,
      expectedUpdatedAt: off.body.updatedAt,
    });
    expect(on.body).toMatchObject({ active: true, inactiveReason: null });
  });

  it('deletes only a party nothing points at', async () => {
    const finance = await makeUser('finance');
    const unused = await as(finance).post('/parties', party('Foxtrot'));
    expect((await as(finance).delete(`/parties/${unused.body.id}`)).status).toBe(204);
    expect(await lastAudit('party.deleted')).toMatchObject({ entityId: unused.body.id });
    expect((await as(finance).get(`/parties/${unused.body.id}`)).status).toBe(404);

    const banked = await as(finance).post('/parties', party('Golf'));
    await as(finance).post(`/parties/${banked.body.id}/bank-accounts`, {
      accountName: 'Golf',
      accountNumber: '000000009901',
      ifsc: 'DEMO0000009',
      bankName: 'Demo Bank',
    });
    const refused = await as(finance).delete(`/parties/${banked.body.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('PARTY_DELETE_REFUSED');
    // Purchase has no delete.
    const purchase = await makeUser('purchase');
    expect((await as(purchase).delete(`/parties/${banked.body.id}`)).status).toBe(403);
  });
});

describe('merging parties', () => {
  it('moves projects to the kept party, adds roles, and switches the duplicate off for good', async () => {
    const finance = await makeUser('finance');
    const director = await makeUser('director');
    const keep = await as(finance).post('/parties', party('Hotel', { isDebtor: true }));
    const gstin = demoGstin('27', pan('C', 'J'));
    const dup = await as(finance).post(
      '/parties',
      party('Hotel Duplicate', {
        groupId: debtors,
        isCreditor: false,
        isDebtor: true,
        gstRegistration: 'regular',
        gstin,
      }),
    );
    const project = await as(director).post('/projects', {
      code: `${CODE}${Date.now() % 100000}`.slice(0, 12),
      name: 'Merge test',
      type: 'contract',
      city: 'Pune',
      clientPartyId: dup.body.id,
    });
    expect(project.status).toBe(201);
    expect(project.body.clientPartyName).toBe(`${NAME} Hotel Duplicate`);

    const merged = await as(finance).post(`/parties/${dup.body.id}/merge`, {
      intoId: keep.body.id,
      reason: 'Entered twice',
      expectedUpdatedAt: dup.body.updatedAt,
    });
    expect(merged.status).toBe(201);
    expect(merged.body).toMatchObject({
      active: false,
      mergedIntoId: keep.body.id,
      mergedIntoName: `${NAME} Hotel`,
      inactiveReason: `Merged into ${NAME} Hotel: Entered twice`,
    });
    const moved = await as(director).get(`/projects/${project.body.id}`);
    expect(moved.body).toMatchObject({
      clientPartyId: keep.body.id,
      clientPartyName: `${NAME} Hotel`,
    });
    const kept = await as(finance).get(`/parties/${keep.body.id}`);
    expect(kept.body).toMatchObject({ isCreditor: true, isDebtor: true, projectCount: 1 });
    expect(await lastAudit('party.merged')).toMatchObject({ entityId: dup.body.id });
    expect(await lastAudit('project.updated')).toMatchObject({
      entityId: project.body.id,
      changes: [{ field: 'clientPartyName', from: `${NAME} Hotel Duplicate`, to: `${NAME} Hotel` }],
    });

    // Final: no edits, no switching on, no second merge, nothing merges into it.
    const edit = await as(finance).patch(`/parties/${dup.body.id}`, {
      active: true,
      expectedUpdatedAt: merged.body.updatedAt,
    });
    expect(edit.status).toBe(409);
    expect(edit.body.code).toBe('PARTY_MERGED');
    const other = await as(finance).post('/parties', party('India'));
    const into = await as(finance).post(`/parties/${other.body.id}/merge`, {
      intoId: dup.body.id,
      reason: 'x',
      expectedUpdatedAt: other.body.updatedAt,
    });
    expect(into.status).toBe(409);
    expect(into.body.code).toBe('PARTY_MERGE_REFUSED');
    const self = await as(finance).post(`/parties/${other.body.id}/merge`, {
      intoId: other.body.id,
      reason: 'x',
      expectedUpdatedAt: other.body.updatedAt,
    });
    expect(self.status).toBe(409);

    // The merged party's GSTIN no longer blocks, but still shows as a possible duplicate.
    const again = await as(finance).post(
      '/parties',
      party('Juliet', { gstRegistration: 'regular', gstin }),
    );
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PARTY_POSSIBLE_DUPLICATE');
    expect(again.body.details[0]).toMatch(/merged into/);

    // Purchase cannot merge (needs delete).
    const purchase = await makeUser('purchase');
    expect(
      (
        await as(purchase).post(`/parties/${other.body.id}/merge`, {
          intoId: keep.body.id,
          reason: 'x',
          expectedUpdatedAt: other.body.updatedAt,
        })
      ).status,
    ).toBe(403);
  });

  it("switches the duplicate's bank accounts off and keeps them off", async () => {
    const finance = await makeUser('finance');
    const keep = await as(finance).post('/parties', party('Lambda'));
    const dup = await as(finance).post('/parties', party('Lambda Two'));
    const acc = await as(finance).post(`/parties/${dup.body.id}/bank-accounts`, {
      accountName: 'L',
      accountNumber: '000000004321',
      ifsc: 'DEMO0000432',
      bankName: 'Demo',
    });
    const fresh = await as(finance).get(`/parties/${dup.body.id}`);
    await as(finance).post(`/parties/${dup.body.id}/merge`, {
      intoId: keep.body.id,
      reason: 'dup',
      expectedUpdatedAt: fresh.body.updatedAt,
    });
    const list = await as(finance).get(`/parties/${dup.body.id}/bank-accounts`);
    expect(list.body).toEqual([
      expect.objectContaining({ id: acc.body.id, active: false, primary: false }),
    ]);
    const on = await as(finance).patch(`/parties/${dup.body.id}/bank-accounts/${acc.body.id}`, {
      active: true,
    });
    expect(on.status).toBe(409);
    expect(on.body.code).toBe('PARTY_MERGED');
  });

  it('does not switch a party on inside a switched-off group', async () => {
    const finance = await makeUser('finance');
    const g = await as(finance).post('/party-groups', {
      name: `${GROUP} Sleep`,
      parentId: creditors,
    });
    const p = await as(finance).post('/parties', { ...party('Sleeper'), groupId: g.body.id });
    const off = await as(finance).patch(`/parties/${p.body.id}`, {
      active: false,
      expectedUpdatedAt: p.body.updatedAt,
    });
    await as(finance).patch(`/party-groups/${g.body.id}`, { active: false });
    const on = await as(finance).patch(`/parties/${p.body.id}`, {
      active: true,
      expectedUpdatedAt: off.body.updatedAt,
    });
    expect(on.status).toBe(409);
    expect(on.body.code).toBe('PARTY_BAD_GROUP');
  });

  it('refuses to merge into a switched-off party', async () => {
    const finance = await makeUser('finance');
    const keep = await as(finance).post('/parties', party('Kilo'));
    await as(finance).patch(`/parties/${keep.body.id}`, {
      active: false,
      expectedUpdatedAt: keep.body.updatedAt,
    });
    const dup = await as(finance).post('/parties', party('Kilo Two'));
    const res = await as(finance).post(`/parties/${dup.body.id}/merge`, {
      intoId: keep.body.id,
      reason: 'dup',
      expectedUpdatedAt: dup.body.updatedAt,
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/switched off/);
  });
});

describe('bank accounts (sensitive)', () => {
  it('stores the number encrypted, answers masked, and records every full view', async () => {
    const finance = await makeUser('finance');
    const p = await as(finance).post('/parties', party('Lima'));
    const add = await as(finance).post(`/parties/${p.body.id}/bank-accounts`, {
      accountName: 'Lima Pvt Ltd',
      accountNumber: '0000 0000 1234',
      ifsc: 'demo0000123',
      bankName: 'Demo Bank',
    });
    expect(add.status).toBe(201);
    expect(add.body).toMatchObject({
      accountNumberMasked: 'XXXXXXXX1234',
      ifsc: 'DEMO0000123',
      primary: true,
    });
    expect(JSON.stringify(add.body)).not.toContain('000000001234');
    const row = await prisma.partyBankAccount.findUniqueOrThrow({ where: { id: add.body.id } });
    expect(row.numberEncrypted).toMatch(/^v1:/);
    expect(row.numberEncrypted).not.toContain('000000001234');
    const audit = await lastAudit('partybank.created');
    expect(JSON.stringify({ ...audit, seq: null })).not.toContain('000000001234');

    const second = await as(finance).post(`/parties/${p.body.id}/bank-accounts`, {
      accountName: 'Lima Pvt Ltd',
      accountNumber: '000000005678',
      ifsc: 'DEMO0000124',
      bankName: 'Demo Bank',
      primary: true,
    });
    expect(second.body.primary).toBe(true);
    const list = await as(finance).get(`/parties/${p.body.id}/bank-accounts`);
    expect(list.body.filter((a: { primary: boolean }) => a.primary)).toHaveLength(1);

    const reveal = await as(finance).post(
      `/parties/${p.body.id}/bank-accounts/${add.body.id}/reveal`,
      {},
    );
    expect(reveal.status).toBe(200);
    expect(reveal.body).toEqual({ accountNumber: '000000001234' });
    const viewed = await lastAudit('partybank.viewed');
    expect(viewed).toMatchObject({
      action: 'view',
      area: 'vendor_bank_details',
      actorId: finance.id,
    });

    // Switching off clears primary; the number can never change in the database.
    const off = await as(finance).patch(`/parties/${p.body.id}/bank-accounts/${second.body.id}`, {
      active: false,
    });
    expect(off.body).toMatchObject({ active: false, primary: false });
    await expect(
      prisma.partyBankAccount.update({ where: { id: add.body.id }, data: { numberHash: 'x' } }),
    ).rejects.toThrow();
  });

  it('warns when another party has the same number; refuses it twice on one party', async () => {
    const finance = await makeUser('finance');
    const a = await as(finance).post('/parties', party('Mike'));
    const b = await as(finance).post('/parties', party('November'));
    const account = {
      accountName: 'X',
      accountNumber: '000000007777',
      ifsc: 'DEMO0000777',
      bankName: 'Demo',
    };
    await as(finance).post(`/parties/${a.body.id}/bank-accounts`, account);
    const warn = await as(finance).post(`/parties/${b.body.id}/bank-accounts`, account);
    expect(warn.status).toBe(409);
    expect(warn.body.details).toEqual([`Same bank account number as ${NAME} Mike`]);
    const ok = await as(finance).post(`/parties/${b.body.id}/bank-accounts`, {
      ...account,
      acceptDuplicates: true,
    });
    expect(ok.status).toBe(201);
    const twice = await as(finance).post(`/parties/${b.body.id}/bank-accounts`, {
      ...account,
      acceptDuplicates: true,
    });
    expect(twice.status).toBe(409);
  });

  it('answers 404 or 400, not 500, for ids that only look like UUIDs', async () => {
    const finance = await makeUser('finance');
    const fake = 'a'.repeat(36);
    expect((await as(finance).get(`/parties/${fake}`)).status).toBeOneOf([400, 404]);
    expect((await as(finance).patch(`/parties/${fake}/bank-accounts/${fake}`, {})).status).toBe(
      404,
    );
    const admin = await makeUser('admin');
    expect((await as(admin).get(`/admin/audit/${fake}`)).status).toBeOneOf([400, 404]);
    expect((await as(admin).get(`/admin/audit/${'-'.repeat(36)}`)).status).toBeOneOf([400, 404]);
    expect(
      (await as(admin).patch(`/admin/approval-rules/${fake}`, { note: 'x' })).status,
    ).toBeOneOf([400, 404]);
    expect((await as(admin).delete(`/admin/approval-rules/${fake}`)).status).toBeOneOf([400, 404]);
  });

  it('is hidden from Purchase, and the Director may view but not add', async () => {
    const finance = await makeUser('finance');
    const p = await as(finance).post('/parties', party('Oscar'));
    const purchase = await makeUser('purchase');
    expect((await as(purchase).get(`/parties/${p.body.id}/bank-accounts`)).status).toBe(403);
    const director = await makeUser('director');
    expect((await as(director).get(`/parties/${p.body.id}/bank-accounts`)).status).toBe(200);
    const add = await as(director).post(`/parties/${p.body.id}/bank-accounts`, {
      accountName: 'X',
      accountNumber: '000000008888',
      ifsc: 'DEMO0000888',
      bankName: 'Demo',
    });
    expect(add.status).toBe(403);
  });
});

describe('bulk import', () => {
  const header = (values: Record<string, string>) => values;

  it('reports each row on a dry run and saves nothing', async () => {
    const finance = await makeUser('finance');
    await as(finance).post('/parties', party('Papa', { pan: pan('C', 'K') }));
    const before = await prisma.party.count();
    const res = await as(finance).post('/parties/import', {
      dryRun: true,
      rows: [
        {
          line: 2,
          values: header({
            tallyName: `${NAME} Quebec`,
            legalName: 'Quebec Ltd',
            group: 'sundry creditors',
          }),
        },
        {
          line: 3,
          values: header({
            tallyName: `${NAME} Romeo`,
            legalName: 'Romeo',
            group: 'No Such Group',
          }),
        },
        {
          line: 4,
          values: header({
            tallyName: `${NAME} Sierra`,
            legalName: 'Sierra',
            group: 'Sundry Creditors',
            pan: pan('C', 'K'),
          }),
        },
        {
          line: 5,
          values: header({
            tallyName: `${NAME} quebec`,
            legalName: 'Other',
            group: 'Sundry Debtors',
          }),
        },
        {
          line: 6,
          values: header({
            tallyName: `${NAME} Tango`,
            legalName: 'Tango',
            group: 'Sundry Debtors',
            creditor: 'maybe',
            state: 'Atlantis',
            creditPeriodDays: 'thirty',
          }),
        },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      dryRun: true,
      ready: 1,
      errors: 3,
      duplicates: 1,
      created: 0,
    });
    const byLine = Object.fromEntries(res.body.rows.map((r: { line: number }) => [r.line, r]));
    expect(byLine[2]).toMatchObject({ status: 'ready' });
    expect(byLine[3].errors.join(' ')).toMatch(/no group called/);
    expect(byLine[4]).toMatchObject({ status: 'duplicate' });
    expect(byLine[4].duplicates.join(' ')).toMatch(/Same PAN/);
    expect(byLine[5].errors.join(' ')).toMatch(/line 2/);
    expect(byLine[6].errors.join(' ')).toMatch(/Yes or No.*not an Indian state.*whole number/);
    expect(await prisma.party.count()).toBe(before);
  });

  it('saves nothing while any row has an error, then imports good rows and skips unaccepted duplicates', async () => {
    const finance = await makeUser('finance');
    await as(finance).post('/parties', party('Uniform', { pan: pan('C', 'L') }));
    const rows = [
      {
        line: 2,
        values: {
          tallyName: `${NAME} Victor`,
          legalName: 'Victor',
          group: 'Sundry Creditors',
          gstin: demoGstin('27', pan('C', 'M')),
          tdsCategory: 'Purchase of goods',
          creditPeriodDays: '45',
          bankAccountNumber: '000000006543',
          bankIfsc: 'DEMO0000654',
          bankName: 'Demo Bank',
        },
      },
      {
        line: 3,
        values: {
          tallyName: `${NAME} Whiskey`,
          legalName: 'W',
          group: 'Sundry Creditors',
          pan: pan('C', 'L'),
        },
      },
      {
        line: 4,
        values: {
          tallyName: `${NAME} Xray`,
          legalName: 'X',
          group: 'Sundry Debtors',
          pan: pan('C', 'L'),
        },
      },
    ];
    const withError = await as(finance).post('/parties/import', {
      dryRun: false,
      rows: [
        ...rows,
        { line: 5, values: { tallyName: `${NAME} Yankee`, legalName: 'Y', group: 'Nope' } },
      ],
    });
    expect(withError.body).toMatchObject({ created: 0, errors: 1 });
    expect(await prisma.party.count({ where: { tallyName: `${NAME} Victor` } })).toBe(0);

    const res = await as(finance).post('/parties/import', {
      dryRun: false,
      rows,
      acceptDuplicateLines: [3],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: 2, skipped: 1 });
    const victor = await prisma.party.findFirstOrThrow({
      where: { tallyName: `${NAME} Victor` },
      include: { bankAccounts: true },
    });
    // Constitution from the PAN's fourth letter, registration from the GSTIN.
    expect(victor).toMatchObject({
      constitution: 'company',
      gstRegistration: 'regular',
      pan: pan('C', 'M'),
      stateCode: '27',
      tdsCategoryKey: 'goods',
      creditPeriodDays: 45,
    });
    expect(victor.bankAccounts).toHaveLength(1);
    expect(victor.bankAccounts[0]!.numberEncrypted).toMatch(/^v1:/);
    expect(await lastAudit('party.imported')).toMatchObject({ actorId: finance.id });
    expect(await lastAudit('partybank.created')).toMatchObject({
      area: 'vendor_bank_details',
      entityId: victor.id,
    });
    expect(await prisma.party.count({ where: { tallyName: `${NAME} Xray` } })).toBe(0);
  });

  it('refuses bank columns from someone without bank permission, and oversized files', async () => {
    const purchase = await makeUser('purchase');
    const res = await as(purchase).post('/parties/import', {
      dryRun: true,
      rows: [
        {
          line: 2,
          values: {
            tallyName: `${NAME} Zulu`,
            legalName: 'Z',
            group: 'Sundry Creditors',
            bankAccountNumber: '000000001111',
          },
        },
      ],
    });
    expect(res.body.rows[0].errors.join(' ')).toMatch(/may not add bank details/);
    const big = await as(purchase).post('/parties/import', {
      dryRun: true,
      rows: Array.from({ length: 501 }, (_, i) => ({
        line: i + 2,
        values: { tallyName: `t${i}` },
      })),
    });
    expect(big.status).toBe(400);
    // A full file of 500 rows is larger than other requests may be; it still gets through.
    const full = await as(purchase).post('/parties/import', {
      dryRun: true,
      rows: Array.from({ length: 500 }, (_, i) => ({
        line: i + 2,
        values: {
          tallyName: `${NAME} Bulk ${i}`,
          legalName: 'B',
          group: 'Nope',
          notes: 'n'.repeat(900),
        },
      })),
    });
    expect(full.status).toBe(200);
    expect(full.body.errors).toBe(500);
  });
});

describe('export and the project client', () => {
  it('exports the list as CSV in the import layout, recorded', async () => {
    const purchase = await makeUser('purchase');
    await as(purchase).post('/parties', party('Export Me', { notes: '=cmd()' }));
    const res = await as(purchase).get('/parties/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('Tally ledger name,Legal name,Group,Creditor,Debtor');
    expect(res.text).toContain(`${NAME} Export Me`);
    expect(res.text).toContain("'=cmd()");
    expect(res.text).not.toMatch(/IFSC/);
    expect(await lastAudit('party.exported')).toMatchObject({ actorId: purchase.id });
  });

  it('offers only active debtor parties as clients, and refuses others', async () => {
    const finance = await makeUser('finance');
    const planning = await makeUser('planning');
    const client = await as(finance).post(
      '/parties',
      party('Client', { groupId: debtors, isCreditor: false, isDebtor: true }),
    );
    const vendor = await as(finance).post('/parties', party('Vendor Only'));
    const options = await as(planning).get('/projects/client-options');
    expect(options.status).toBe(200);
    const names = options.body.map((o: { tallyName: string }) => o.tallyName);
    expect(names).toContain(`${NAME} Client`);
    expect(names).not.toContain(`${NAME} Vendor Only`);
    expect(names).not.toContain('Old Demo Transport Co');

    const base = { name: 'Client test', type: 'contract', city: 'Pune' };
    const refused = await as(planning).post('/projects', {
      ...base,
      code: `${CODE}V${Date.now() % 10000}`,
      clientPartyId: vendor.body.id,
    });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('PROJECT_CLIENT_NOT_USABLE');
    const ok = await as(planning).post('/projects', {
      ...base,
      code: `${CODE}C${Date.now() % 10000}`,
      clientPartyId: client.body.id,
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      clientPartyId: client.body.id,
      clientPartyName: `${NAME} Client`,
    });
    const cleared = await as(planning).patch(`/projects/${ok.body.id}`, {
      clientPartyId: null,
      expectedUpdatedAt: ok.body.updatedAt,
    });
    expect(cleared.body).toMatchObject({ clientPartyId: null, clientPartyName: null });
    expect((await lastAudit('project.updated'))?.changes).toEqual([
      { field: 'clientPartyName', from: `${NAME} Client`, to: null },
    ]);
    // Purchase (no project edit) cannot list client options.
    const purchase = await makeUser('purchase');
    expect((await as(purchase).get('/projects/client-options')).status).toBe(403);
  });
});

describe('database rules', () => {
  it('refuses rows that break the party rules even when the API is bypassed', async () => {
    const base = {
      legalName: 'x',
      groupId: creditors,
      isCreditor: true,
      isDebtor: false,
      constitution: 'company',
      gstRegistration: 'unregistered',
    };
    await expect(
      prisma.party.create({ data: { ...base, tallyName: `${NAME} R1`, isCreditor: false } }),
    ).rejects.toThrow();
    await expect(
      prisma.party.create({
        data: { ...base, tallyName: `${NAME} R2`, gstRegistration: 'regular' },
      }),
    ).rejects.toThrow();
    await prisma.party.create({ data: { ...base, tallyName: `${NAME} R3` } });
    await expect(
      prisma.party.create({ data: { ...base, tallyName: `${NAME} r3` } }),
    ).rejects.toThrow();
    const a = await prisma.party.create({ data: { ...base, tallyName: `${NAME} R4` } });
    const b = await prisma.party.create({
      data: {
        ...base,
        tallyName: `${NAME} R5`,
        active: false,
        mergedIntoId: a.id,
        mergedAt: new Date(),
      },
    });
    await expect(
      prisma.party.update({ where: { id: b.id }, data: { active: true } }),
    ).rejects.toThrow();
    await expect(
      prisma.partyGroup.update({ where: { id: creditors }, data: { parentId: debtors } }),
    ).rejects.toThrow();
  });
});
