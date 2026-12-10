import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, createTestApp } from './app';

/**
 * Phase 11: RFQs and quotes. Drafts from approved indent lines (an indent line on one live RFQ
 * at a time), vendors from the party master, sending (numbering), quotation entry, the
 * comparative statement (landed cost, GST rule, expired quotes), the award (reason when not the
 * lowest, minimum quotes), revoking and cancelling, party merges, export, access and the guards.
 */

const PREFIX = 'zz.rfq.';
const CODE = 'ZZR-';
const VENDOR = 'ZZR Vendor';
// 10-12-2026, 10:00 in India.
const NOW = new Date('2026-12-10T04:30:00.000Z');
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
      displayName: `RFQ Tester ${seq}`,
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
    const rfqIds = (
      await tx.rfq.findMany({ where: { projectId: { in: ids } }, select: { id: true } })
    ).map((r) => r.id);
    await tx.rfqAward.deleteMany({ where: { rfqId: { in: rfqIds } } });
    await tx.quotationLine.deleteMany({ where: { quotation: { rfqId: { in: rfqIds } } } });
    await tx.quotation.deleteMany({ where: { rfqId: { in: rfqIds } } });
    await tx.rfqVendor.deleteMany({ where: { rfqId: { in: rfqIds } } });
    await tx.rfqLine.deleteMany({ where: { rfqId: { in: rfqIds } } });
    await tx.rfq.deleteMany({ where: { id: { in: rfqIds } } });
    await tx.indentApproval.deleteMany({ where: { indent: { projectId: { in: ids } } } });
    await tx.indentLine.deleteMany({ where: { indent: { projectId: { in: ids } } } });
    await tx.indent.deleteMany({ where: { projectId: { in: ids } } });
    await tx.numberCounter.deleteMany({ where: { scopeKey: { in: ids } } });
    await tx.issuedNumber.deleteMany({ where: { number: { startsWith: `IND/${CODE}` } } });
    await tx.projectBlock.deleteMany({ where: { projectId: { in: ids } } });
    await tx.documentFolder.deleteMany({ where: { projectId: { in: ids } } });
    await tx.costCode.deleteMany({ where: { projectId: { in: ids } } });
    await tx.project.deleteMany({ where: { id: { in: ids } } });
    await tx.party.deleteMany({ where: { tallyName: { startsWith: VENDOR } } });
  });
  await prisma.purchaseSettings.update({
    where: { id: 1 },
    data: {
      indentOverBudget: 'top_approver',
      rfqGstInLandedCost: 'by_project_type',
      rfqMinQuotes: 3,
    },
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

async function newProject(planning: Actor, assign: Actor[], type = 'contract') {
  const res = await as(planning)
    .post('/projects', { code: newCode(), name: 'RFQ test', type, city: 'Pune' })
    .expect(201);
  const id = res.body.id as string;
  await prisma.projectAssignment.createMany({
    data: assign.map((a) => ({ userId: a.id, projectId: id })),
  });
  return { id, code: res.body.code as string };
}

let v = 0;
async function vendor(
  extra: { active?: boolean; isCreditor?: boolean } = {},
): Promise<{ id: string; name: string }> {
  v += 1;
  const group = await prisma.party.findFirstOrThrow({
    where: { isCreditor: true },
    select: { groupId: true },
  });
  const name = `${VENDOR} ${Date.now() % 100000} ${v}`;
  const p = await prisma.party.create({
    data: {
      tallyName: name,
      legalName: name,
      groupId: group.groupId,
      isCreditor: extra.isCreditor ?? true,
      isDebtor: !(extra.isCreditor ?? true),
      constitution: 'firm',
      gstRegistration: 'unregistered',
      active: extra.active ?? true,
      inactiveReason: extra.active === false ? 'Test' : null,
    },
  });
  return { id: p.id, name };
}

/** An approved indent (over budget, so the Director approves) with the given lines. */
async function approvedIndent(
  t: Team,
  projectId: string,
  lines: { description: string; quantity: string; rate: string }[],
) {
  const cc = await prisma.costCode.findFirstOrThrow({ where: { projectId: null, code: '03.01' } });
  const draft = (
    await as(t.site)
      .post('/indents', {
        projectId,
        requiredBy: '2026-12-20',
        purpose: 'RFQ test',
        lines: lines.map((l) => ({ costCodeId: cc.id, unit: 'nos', ...l })),
      })
      .expect(201)
  ).body;
  const submitted = (
    await as(t.site)
      .post(`/indents/${draft.id}/submit`, {
        expectedUpdatedAt: draft.updatedAt,
        overBudgetReason: 'Test',
      })
      .expect(201)
  ).body;
  await as(t.director)
    .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: submitted.updatedAt })
    .expect(201);
  const rows = await prisma.indentLine.findMany({
    where: { indentId: draft.id },
    orderBy: { position: 'asc' },
  });
  return { id: draft.id as string, lineIds: rows.map((r) => r.id) };
}

async function detail(actor: Actor, id: string) {
  return (await as(actor).get(`/rfqs/${id}`).expect(200)).body;
}

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

async function draftRfq(by: Actor, projectId: string, indentLineIds: string[], partyIds: string[]) {
  return (
    await as(by)
      .post('/rfqs', {
        projectId,
        title: 'Cement and blocks',
        dueDate: '2026-12-15',
        indentLineIds,
        partyIds,
      })
      .expect(201)
  ).body as { id: string; updatedAt: string };
}

/** A request built after reading the RFQ (for its updatedAt); `.expect(status)` sends it. */
function later(build: () => Promise<{ req: request.Test }>) {
  // A supertest request is itself a promise, so it travels wrapped until expect sends it.
  return { expect: async (status: number) => (await build()).req.expect(status) };
}

function send(by: Actor, id: string) {
  return later(async () => {
    const d = await detail(by, id);
    return { req: as(by).post(`/rfqs/${id}/send`, { expectedUpdatedAt: d.updatedAt }) };
  });
}

interface QuoteLine {
  line: number;
  rate: string;
  discountBp?: number;
  gstRateBp?: number;
}

function quote(by: Actor, id: string, vendorName: string, lines: QuoteLine[], extra: object = {}) {
  return later(() => quoteNow(by, id, vendorName, lines, extra));
}

async function quoteNow(
  by: Actor,
  id: string,
  vendorName: string,
  lines: QuoteLine[],
  extra: object,
) {
  const d = await detail(by, id);
  const vendorRow = d.vendors.find((x: { name: string }) => x.name === vendorName);
  const req = as(by).post(`/rfqs/${id}/quotations`, {
    rfqVendorId: vendorRow.id,
    quoteDate: '2026-12-10',
    validUntil: '2026-12-31',
    lines: lines.map((l) => ({
      rfqLineId: d.lines[l.line - 1].id,
      rate: l.rate,
      discountBp: l.discountBp ?? 0,
      gstRateBp: l.gstRateBp ?? 1800,
    })),
    expectedUpdatedAt: d.updatedAt,
    ...extra,
  });
  return { req };
}

/** A sent RFQ with two lines and three invited vendors. */
async function sentRfq(type = 'contract') {
  const t = await team();
  const p = await newProject(t.planning, [t.site, t.purchase], type);
  const ind = await approvedIndent(t, p.id, [
    { description: 'Cement OPC 53, 50 kg', quantity: '10', rate: '560000' },
    { description: 'Cover blocks 25 mm', quantity: '2000', rate: '450' },
  ]);
  const [a, b, c] = [await vendor(), await vendor(), await vendor()];
  const rfq = await draftRfq(t.purchase, p.id, ind.lineIds, [a.id, b.id, c.id]);
  await send(t.purchase, rfq.id).expect(201);
  return { t, p, ind, a, b, c, rfq };
}

describe('drafting and sending an RFQ', () => {
  it('builds a draft from approved indent lines, invites vendors and numbers it when sent', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase]);
    const ind = await approvedIndent(t, p.id, [
      { description: 'Cement', quantity: '10', rate: '560000' },
      { description: 'Blocks', quantity: '2000', rate: '450' },
    ]);
    const avail = (await as(t.purchase).get(`/rfqs/available-lines?projectId=${p.id}`).expect(200))
      .body;
    expect(avail.map((l: { description: string }) => l.description)).toEqual(['Cement', 'Blocks']);
    expect(avail[0]).toMatchObject({
      quantity: '10.000',
      estimatedRate: '560000',
      costCode: '03.01',
    });

    const [a, b] = [await vendor(), await vendor()];
    const options = (await as(t.purchase).get('/rfqs/vendor-options').expect(200)).body;
    expect(options.some((o: { id: string }) => o.id === a.id)).toBe(true);

    const rfq = await draftRfq(t.purchase, p.id, [ind.lineIds[0]!], []);
    let d = await detail(t.purchase, rfq.id);
    expect(d).toMatchObject({
      status: 'draft',
      number: null,
      lineCount: 1,
      vendorCount: 0,
      comparison: null,
    });
    expect(d.sendProblems).toEqual(['Invite at least one vendor.']);
    expect(d.can).toMatchObject({
      edit: true,
      send: true,
      delete: true,
      enterQuotes: false,
      award: false,
    });
    // Sending without vendors is refused with the same list.
    const refused = await send(t.purchase, rfq.id).expect(409);
    expect(refused.body).toMatchObject({
      code: 'RFQ_SEND_REFUSED',
      details: ['Invite at least one vendor.'],
    });

    // The taken line is no longer offered; the other one is added.
    const avail2 = (await as(t.purchase).get(`/rfqs/available-lines?projectId=${p.id}`).expect(200))
      .body;
    expect(avail2.map((l: { indentLineId: string }) => l.indentLineId)).toEqual([ind.lineIds[1]]);
    d = await detail(t.purchase, rfq.id);
    await as(t.purchase)
      .post(`/rfqs/${rfq.id}/lines`, {
        indentLineIds: [ind.lineIds[1]],
        expectedUpdatedAt: d.updatedAt,
      })
      .expect(201);
    d = await detail(t.purchase, rfq.id);
    // A stale copy is refused.
    await as(t.purchase)
      .post(`/rfqs/${rfq.id}/vendors`, { partyIds: [a.id], expectedUpdatedAt: rfq.updatedAt })
      .expect(409);
    await as(t.purchase)
      .post(`/rfqs/${rfq.id}/vendors`, { partyIds: [a.id, b.id], expectedUpdatedAt: d.updatedAt })
      .expect(201);
    d = await detail(t.purchase, rfq.id);
    expect(
      d.lines.map((l: { position: number; description: string }) => [l.position, l.description]),
    ).toEqual([
      [1, 'Cement'],
      [2, 'Blocks'],
    ]);
    expect(d.vendors.map((x: { name: string }) => x.name)).toEqual([a.name, b.name]);

    // Taking line 1 off renumbers the rest.
    await as(t.purchase)
      .delete(
        `/rfqs/${rfq.id}/lines/${d.lines[0].id}?expectedUpdatedAt=${encodeURIComponent(d.updatedAt)}`,
      )
      .expect(200);
    d = await detail(t.purchase, rfq.id);
    expect(
      d.lines.map((l: { position: number; description: string }) => [l.position, l.description]),
    ).toEqual([[1, 'Blocks']]);

    const sent = (await send(t.purchase, rfq.id).expect(201)).body;
    expect(sent.status).toBe('sent');
    expect(sent.number).toMatch(/^RFQ\/2026-27\/\d{4}$/);
    expect(sent.rfqDate).toBe('2026-12-10');
    expect((await lastAudit('rfq.sent'))?.entityLabel).toBe(sent.number);
    d = await detail(t.purchase, rfq.id);
    expect(d.can).toMatchObject({
      send: false,
      delete: false,
      enterQuotes: true,
      cancel: true,
      award: false,
    });
    // Lines are fixed once sent; vendors can still be added.
    await as(t.purchase)
      .delete(
        `/rfqs/${rfq.id}/lines/${d.lines[0].id}?expectedUpdatedAt=${encodeURIComponent(d.updatedAt)}`,
      )
      .expect(409);
    await as(t.purchase).delete(`/rfqs/${rfq.id}`).expect(409);
  });

  it('refuses lines that are not approved, of another project, or already on another RFQ', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase]);
    const other = await newProject(t.planning, [t.site, t.purchase]);
    const ind = await approvedIndent(t, p.id, [
      { description: 'Cement', quantity: '1', rate: '100' },
    ]);
    const elsewhere = await approvedIndent(t, other.id, [
      { description: 'Sand', quantity: '1', rate: '100' },
    ]);
    const cc = await prisma.costCode.findFirstOrThrow({
      where: { projectId: null, code: '03.01' },
    });
    const draftIndent = (
      await as(t.site)
        .post('/indents', {
          projectId: p.id,
          requiredBy: '2026-12-20',
          lines: [{ costCodeId: cc.id, description: 'X', unit: 'nos', quantity: '1', rate: '1' }],
        })
        .expect(201)
    ).body;
    const draftLine = await prisma.indentLine.findFirstOrThrow({
      where: { indentId: draftIndent.id },
    });

    const post = (ids: string[]) =>
      as(t.purchase).post('/rfqs', {
        projectId: p.id,
        title: 'x',
        dueDate: '2026-12-15',
        indentLineIds: ids,
      });
    expect((await post([draftLine.id]).expect(400)).body.details).toEqual([
      'indentLineIds: A draft indent is not approved.',
    ]);
    expect((await post([elsewhere.lineIds[0]!]).expect(400)).body.details).toEqual([
      'indentLineIds: A line is not an indent line of this project.',
    ]);
    expect((await post([ind.lineIds[0]!, ind.lineIds[0]!]).expect(400)).body.details).toEqual([
      'indentLineIds: A line is listed twice.',
    ]);
    await post([ind.lineIds[0]!]).expect(201);
    const taken = await post([ind.lineIds[0]!]).expect(409);
    expect(taken.body).toMatchObject({ code: 'RFQ_INDENT_LINE_TAKEN' });
    // Due date in the past or vendors that are not usable.
    await as(t.purchase)
      .post('/rfqs', { projectId: p.id, title: 'x', dueDate: '2026-12-09' })
      .expect(400);
    const off = await vendor({ active: false });
    const client = await vendor({ isCreditor: false });
    const bad = await as(t.purchase)
      .post('/rfqs', {
        projectId: p.id,
        title: 'x',
        dueDate: '2026-12-15',
        partyIds: [off.id, client.id],
      })
      .expect(400);
    expect(bad.body.details).toEqual([
      `partyIds: ${off.name} is switched off.`,
      `partyIds: ${client.name} is not a creditor (vendor).`,
    ]);
    // The database refuses a second live RFQ line for the same indent line whatever the service does.
    const second = await as(t.purchase)
      .post('/rfqs', { projectId: p.id, title: 'y', dueDate: '2026-12-15' })
      .expect(201);
    await expect(
      prisma.rfqLine.create({
        data: { rfqId: second.body.id, position: 1, indentLineId: ind.lineIds[0]! },
      }),
    ).rejects.toThrow(/already on another RFQ/);
  });

  it('lets the creator delete a draft, but keeps a sent RFQ (cancel instead)', async () => {
    const { t, rfq } = await sentRfq();
    await as(t.purchase).delete(`/rfqs/${rfq.id}`).expect(409);
    const p2 = await newProject(t.planning, [t.purchase]);
    const draft = await as(t.purchase)
      .post('/rfqs', { projectId: p2.id, title: 'x', dueDate: '2026-12-15' })
      .expect(201);
    await as(t.purchase).delete(`/rfqs/${draft.body.id}`).expect(204);
    expect(await prisma.rfq.findUnique({ where: { id: draft.body.id } })).toBeNull();
    expect((await lastAudit('rfq.deleted'))?.entityId).toBe(draft.body.id);
  });
});

describe('quotations and the comparative statement', () => {
  it('works out landed cost per line and ranks valid quotes, without GST on a contract project', async () => {
    const { t, a, b, c, rfq } = await sentRfq('contract');
    // A: cement ₹5,500 less 2%, blocks ₹4.25; freight ₹2,000 + other ₹496 (the shared worked example)
    await quote(
      t.purchase,
      rfq.id,
      a.name,
      [
        { line: 1, rate: '550000', discountBp: 200 },
        { line: 2, rate: '425' },
      ],
      { freight: '200000', otherCharges: '49600', vendorRef: 'Q-17', deliveryDays: 3 },
    ).expect(201);
    // B: cement ₹5,580 flat, blocks ₹4.40, no freight
    await quote(t.purchase, rfq.id, b.name, [
      { line: 1, rate: '558000' },
      { line: 2, rate: '440' },
    ]).expect(201);
    // C: cement only ₹5,450, expired yesterday
    await quote(t.purchase, rfq.id, c.name, [{ line: 1, rate: '545000' }], {
      quoteDate: '2026-12-01',
      validUntil: '2026-12-09',
    }).expect(201);

    const d = await detail(t.purchase, rfq.id);
    expect(d.quoteCount).toBe(3);
    const qa = d.quotations.find((q: { vendorName: string }) => q.vendorName === a.name);
    expect(
      qa.lines.map((l: { net: string; chargesShare: string; gst: string; landed: string }) => [
        l.net,
        l.chargesShare,
        l.gst,
        l.landed,
      ]),
    ).toEqual([
      ['5390000', '215600', '1009008', '5605600'],
      ['850000', '34000', '159120', '884000'],
    ]);
    expect(qa).toMatchObject({
      landed: '6489600',
      invoice: '7657728',
      valid: true,
      vendorRef: 'Q-17',
    });
    expect(d.comparison).toMatchObject({
      gstCounts: false,
      minQuotes: 3,
      validQuotes: 2,
      date: '2026-12-10',
    });
    // Cement: A ₹56,056.00 beats B ₹55,800.00? No: B is lower. C (₹54,500) has expired.
    const cement = d.comparison.lines[0];
    expect(
      cement.entries.map(
        (e: { vendorName: string; rank: number | null; lowest: boolean; landed: string }) => [
          e.vendorName,
          e.rank,
          e.lowest,
          e.landed,
        ],
      ),
    ).toEqual([
      [b.name, 1, true, '5580000'],
      [a.name, 2, false, '5605600'],
      [c.name, null, false, '5450000'],
    ]);
    // Blocks: A ₹8,840.00 vs B ₹8,800.00.
    expect(
      d.comparison.lines[1].entries.map((e: { vendorName: string; lowest: boolean }) => [
        e.vendorName,
        e.lowest,
      ]),
    ).toEqual([
      [b.name, true],
      [a.name, false],
    ]);
    // Whole RFQ: B ₹64,600.00 ranks first; C does not price every line.
    expect(
      d.comparison.vendors.map(
        (x: { vendorName: string; landed: string; complete: boolean; rank: number | null }) => [
          x.vendorName,
          x.landed,
          x.complete,
          x.rank,
        ],
      ),
    ).toEqual([
      [a.name, '6489600', true, 2],
      [b.name, '6460000', true, 1],
      [c.name, '5450000', false, null],
    ]);

    // GST counted everywhere: the setting changes the ranking basis.
    const admin = await makeUser('admin');
    await as(admin).put('/admin/settings/purchase', { rfqGstInLandedCost: 'always' }).expect(200);
    expect((await lastAudit('settings.purchase_updated'))?.changes).toEqual([
      { field: 'rfqGstInLandedCost', from: 'by_project_type', to: 'always' },
    ]);
    const withGst = await detail(t.purchase, rfq.id);
    expect(withGst.comparison.gstCounts).toBe(true);
    expect(
      withGst.quotations.find((q: { vendorName: string }) => q.vendorName === a.name).landed,
    ).toBe('7657728');
  });

  it('counts GST in landed cost on a development project by default', async () => {
    const { t, a, rfq } = await sentRfq('development');
    await quote(t.purchase, rfq.id, a.name, [{ line: 1, rate: '100000', gstRateBp: 1800 }]).expect(
      201,
    );
    const d = await detail(t.purchase, rfq.id);
    expect(d.comparison.gstCounts).toBe(true);
    // 10 x ₹1,000 = ₹10,000 + 18% = ₹11,800.
    expect(d.quotations[0].landed).toBe('1180000');
  });

  it('checks quotes: one per vendor, dated today or earlier, lines of this RFQ, only while out for quotes', async () => {
    const { t, a, b, rfq, p } = await sentRfq();
    await quote(t.purchase, rfq.id, a.name, [{ line: 1, rate: '100' }], {
      quoteDate: '2026-12-11',
    }).expect(400);
    await quote(t.purchase, rfq.id, a.name, [{ line: 1, rate: '100' }], {
      validUntil: '2026-12-01',
      quoteDate: '2026-12-05',
    }).expect(400);
    const d0 = await detail(t.purchase, rfq.id);
    const twice = await as(t.purchase)
      .post(`/rfqs/${rfq.id}/quotations`, {
        rfqVendorId: d0.vendors[0].id,
        quoteDate: '2026-12-10',
        validUntil: '2026-12-31',
        lines: [
          { rfqLineId: d0.lines[0].id, rate: '100', gstRateBp: 0 },
          { rfqLineId: d0.lines[0].id, rate: '100', gstRateBp: 0 },
        ],
        expectedUpdatedAt: d0.updatedAt,
      })
      .expect(400);
    expect(twice.body.details).toEqual(['lines: A line is priced twice.']);
    await quote(t.purchase, rfq.id, a.name, [{ line: 1, rate: '100' }]).expect(201);
    const again = await quote(t.purchase, rfq.id, a.name, [{ line: 1, rate: '90' }]).expect(409);
    expect(again.body.code).toBe('RFQ_QUOTE_REFUSED');

    // A revised quote replaces the lines; the audit keeps the old and new.
    let d = await detail(t.purchase, rfq.id);
    const qa = d.quotations[0];
    await as(t.purchase)
      .put(`/rfqs/${rfq.id}/quotations/${qa.id}`, {
        quoteDate: '2026-12-10',
        validUntil: '2026-12-20',
        lines: [
          { rfqLineId: d.lines[0].id, rate: '95', gstRateBp: 1800 },
          { rfqLineId: d.lines[1].id, rate: '5', gstRateBp: 1800 },
        ],
        expectedUpdatedAt: d.updatedAt,
      })
      .expect(200);
    d = await detail(t.purchase, rfq.id);
    expect(d.quotations[0].lines.map((l: { rate: string }) => l.rate)).toEqual(['95', '5']);
    expect((await lastAudit('quotation.changed'))?.details).toMatchObject({
      validUntil: '2026-12-20',
    });

    // The vendor with a quote cannot be taken off; one without can.
    const va = d.vendors.find((x: { name: string }) => x.name === a.name);
    const vb = d.vendors.find((x: { name: string }) => x.name === b.name);
    await as(t.purchase)
      .delete(
        `/rfqs/${rfq.id}/vendors/${va.id}?expectedUpdatedAt=${encodeURIComponent(d.updatedAt)}`,
      )
      .expect(409);
    await as(t.purchase)
      .delete(
        `/rfqs/${rfq.id}/vendors/${vb.id}?expectedUpdatedAt=${encodeURIComponent(d.updatedAt)}`,
      )
      .expect(200);
    // Deleting a quote.
    d = await detail(t.purchase, rfq.id);
    await as(t.purchase)
      .delete(
        `/rfqs/${rfq.id}/quotations/${qa.id}?expectedUpdatedAt=${encodeURIComponent(d.updatedAt)}`,
      )
      .expect(200);
    expect((await detail(t.purchase, rfq.id)).quoteCount).toBe(0);

    // No quotes on a draft.
    const draft = await draftRfq(t.purchase, p.id, [], [(await vendor()).id]);
    const dd = await detail(t.purchase, draft.id);
    await as(t.purchase)
      .post(`/rfqs/${draft.id}/quotations`, {
        rfqVendorId: dd.vendors[0].id,
        quoteDate: '2026-12-10',
        validUntil: '2026-12-31',
        lines: [{ rfqLineId: dd.vendors[0].id, rate: '1', gstRateBp: 0 }],
        expectedUpdatedAt: dd.updatedAt,
      })
      .expect(409);
  });
});

describe('awarding', () => {
  async function quoted() {
    const s = await sentRfq();
    await quote(
      s.t.purchase,
      s.rfq.id,
      s.a.name,
      [
        { line: 1, rate: '550000', discountBp: 200 },
        { line: 2, rate: '425' },
      ],
      { freight: '200000', otherCharges: '49600' },
    ).expect(201);
    await quote(s.t.purchase, s.rfq.id, s.b.name, [
      { line: 1, rate: '558000' },
      { line: 2, rate: '440' },
    ]).expect(201);
    await quote(s.t.purchase, s.rfq.id, s.c.name, [{ line: 1, rate: '545000' }], {
      quoteDate: '2026-12-01',
      validUntil: '2026-12-09',
    }).expect(201);
    return s;
  }

  it('needs a reason for anything but the lowest, a note when quotes are short, and refuses expired quotes', async () => {
    const { t, a, c, rfq, ind } = await quoted();
    let d = await detail(t.purchase, rfq.id);
    expect(d.can.award).toBe(true);
    const qa = d.quotations.find((q: { vendorName: string }) => q.vendorName === a.name).id;
    const qc = d.quotations.find((q: { vendorName: string }) => q.vendorName === c.name).id;
    const [l1, l2] = d.lines.map((l: { id: string }) => l.id);
    // Q13: only the Director may award a vendor that is not the lowest.
    expect(d.can.awardAboveLowest).toBe(false);
    expect((await detail(t.director, rfq.id)).can.awardAboveLowest).toBe(true);
    const byPurchase = await as(t.purchase)
      .post(`/rfqs/${rfq.id}/award`, {
        expectedUpdatedAt: d.updatedAt,
        lines: [
          { rfqLineId: l1, quotationId: qa, reason: 'Delivers in 3 days' },
          { rfqLineId: l2, quotationId: null },
        ],
        note: 'Third dealer quoted late',
      })
      .expect(409);
    expect(byPurchase.body.details).toEqual([
      'Line 1: only the Director can award a vendor that is not the lowest; ask the Director to award this RFQ.',
    ]);
    const award = (body: object) =>
      as(t.director).post(`/rfqs/${rfq.id}/award`, { expectedUpdatedAt: d.updatedAt, ...body });

    const refused = await award({
      lines: [
        { rfqLineId: l1, quotationId: qc, reason: 'cheapest' },
        { rfqLineId: l2, quotationId: qa },
      ],
    }).expect(409);
    expect(refused.body).toMatchObject({ code: 'RFQ_AWARD_REFUSED' });
    expect(refused.body.details).toEqual([
      'Line 1: the chosen quote has expired.',
      'Line 2: give the reason for not choosing the lowest landed cost.',
      'Only 2 valid quotes (the company asks for 3); give the reason in the award note.',
    ]);
    // Director (approve, no create) can award too; Site cannot see RFQs at all.
    await as(t.site)
      .post(`/rfqs/${rfq.id}/award`, { expectedUpdatedAt: d.updatedAt, lines: [] })
      .expect(403);

    const ok = await award({
      lines: [
        { rfqLineId: l1, quotationId: qa, reason: 'Delivers in 3 days' },
        { rfqLineId: l2, quotationId: null },
      ],
      note: 'Third dealer quoted late',
    }).expect(201);
    expect(ok.body).toMatchObject({ status: 'awarded', awardedTotal: '5605600' });
    d = await detail(t.purchase, rfq.id);
    expect(d.award).toMatchObject({
      note: 'Third dealer quoted late',
      gstCounts: false,
      total: '5605600',
    });
    expect(d.award.lines).toEqual([
      expect.objectContaining({
        rfqLineId: l1,
        vendorName: a.name,
        rate: '550000',
        landed: '5605600',
        lowest: false,
        reason: 'Delivers in 3 days',
      }),
    ]);
    const rows = await prisma.rfqAward.findMany({ where: { rfqId: rfq.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      netPaise: 5390000n,
      chargesSharePaise: 215600n,
      gstPaise: 1009008n,
      discountBp: 200,
      gstRateBp: 1800,
    });
    expect(rows[0]!.quantity.toFixed(3)).toBe('10.000');
    const audit = await lastAudit('rfq.awarded');
    expect(audit?.summary).toContain('(not all lowest)');
    expect(d.can).toMatchObject({
      enterQuotes: false,
      award: false,
      revokeAward: true,
      cancel: false,
    });

    // Awarded: quotes are locked, the indent cannot be cancelled, the unawarded line is free again.
    await quote(t.purchase, rfq.id, c.name, [{ line: 1, rate: '1' }]).expect(409);
    await expect(
      prisma.quotationLine.updateMany({ where: { quotationId: qa }, data: { ratePaise: 1n } }),
    ).rejects.toThrow(/only while the RFQ is out for quotes/);
    const indent = (await as(t.director).get(`/indents/${ind.id}`).expect(200)).body;
    const cancel = await as(t.director)
      .post(`/indents/${ind.id}/cancel`, {
        expectedUpdatedAt: indent.updatedAt,
        reason: 'Not needed',
      })
      .expect(409);
    expect(cancel.body.message).toContain('on RFQ/');
    const avail = (
      await as(t.purchase).get(`/rfqs/available-lines?projectId=${d.projectId}`).expect(200)
    ).body;
    expect(avail.map((l: { indentLineId: string }) => l.indentLineId)).toEqual([ind.lineIds[1]]);

    // The freed line goes on another RFQ: revoking now would put it on two live RFQs.
    const other = (
      await as(t.purchase)
        .post('/rfqs', {
          projectId: d.projectId,
          title: 'Jointing mortar again',
          dueDate: '2026-12-15',
          indentLineIds: [ind.lineIds[1]],
        })
        .expect(201)
    ).body as { id: string };
    const blocked = await as(t.director)
      .post(`/rfqs/${rfq.id}/revoke-award`, { expectedUpdatedAt: d.updatedAt, reason: 'x' })
      .expect(409);
    expect(blocked.body).toMatchObject({ code: 'RFQ_INDENT_LINE_TAKEN' });
    await expect(
      prisma.$transaction([
        prisma.rfqAward.deleteMany({ where: { rfqId: rfq.id } }),
        prisma.rfq.update({ where: { id: rfq.id }, data: { status: 'SENT' } }),
      ]),
    ).rejects.toThrow(/now on another RFQ/);
    await as(t.purchase).delete(`/rfqs/${other.id}`).expect(204);

    // Revoke: back to comparing, award lines gone; a second award follows the lowest.
    const r = await as(t.director)
      .post(`/rfqs/${rfq.id}/revoke-award`, {
        expectedUpdatedAt: d.updatedAt,
        reason: 'Rates to be renegotiated',
      })
      .expect(201);
    expect(r.body.status).toBe('sent');
    expect(await prisma.rfqAward.count({ where: { rfqId: rfq.id } })).toBe(0);
    d = await detail(t.purchase, rfq.id);
    expect(d.reason).toBe('Rates to be renegotiated');
    expect((await lastAudit('rfq.awardrevoked'))?.details).toMatchObject({ awardLines: 1 });
  });

  it('awards every line to the lowest without reasons when enough quotes came in, and exports the statement', async () => {
    const { t, a, b, rfq } = await quoted();
    const admin = await makeUser('admin');
    await as(admin).put('/admin/settings/purchase', { rfqMinQuotes: 2 }).expect(200);
    let d = await detail(t.purchase, rfq.id);
    const qb = d.quotations.find((q: { vendorName: string }) => q.vendorName === b.name).id;
    await as(t.director)
      .post(`/rfqs/${rfq.id}/award`, {
        expectedUpdatedAt: d.updatedAt,
        // A reason given for a lowest choice is not kept.
        lines: d.lines.map((l: { id: string }) => ({
          rfqLineId: l.id,
          quotationId: qb,
          reason: 'left over',
        })),
      })
      .expect(201);
    d = await detail(t.purchase, rfq.id);
    expect(
      d.award.lines.map((l: { lowest: boolean; reason: string | null }) => [l.lowest, l.reason]),
    ).toEqual([
      [true, null],
      [true, null],
    ]);
    expect(d.award.total).toBe('6460000');
    // Once awarded the comparison is shown as it stood on the award day.
    setClock(new Date('2027-01-15T04:30:00.000Z'));
    const director = await makeUser('director');
    const later = await detail(director, rfq.id);
    expect(later.comparison.date).toBe('2026-12-10');
    expect(later.comparison.validQuotes).toBe(2);

    const csv = await as(director).get(`/rfqs/${rfq.id}/export`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const text = csv.text.replace(/^\uFEFF/, '');
    const lines = text.trim().split(/\r?\n/);
    expect(lines[0]).toBe(
      'Line,Material,Unit,Quantity,Vendor,Rate,Discount %,GST %,Net,Freight and charges share,GST,Landed cost (without GST),Landed per unit,Rank,Lowest,Award',
    );
    expect(lines[1]).toBe(
      `1,"Cement OPC 53, 50 kg",nos,10.000,${b.name},5580.00,0,18,55800.00,0.00,10044.00,55800.00,5580.00,1,Yes,Awarded`,
    );
    expect(lines.some((l) => l.includes(`${a.name},5500.00,2,18,53900.00,2156.00`))).toBe(true);
    expect(lines.some((l) => l.includes('Expired'))).toBe(true);
    expect((await lastAudit('rfq.exported'))?.entityId).toBe(rfq.id);
    // List export.
    const list = await as(director).get('/rfqs/export').expect(200);
    expect(list.text).toContain('RFQ no,Project,Title,Status');
  });

  it('cancels an RFQ out for quotes with a reason, freeing its indent lines; an awarded one must be revoked first', async () => {
    const { t, rfq, ind, p } = await quoted();
    let d = await detail(t.purchase, rfq.id);
    await as(t.purchase)
      .post(`/rfqs/${rfq.id}/cancel`, { expectedUpdatedAt: d.updatedAt, reason: '' })
      .expect(400);
    await as(t.purchase)
      .post(`/rfqs/${rfq.id}/cancel`, { expectedUpdatedAt: d.updatedAt, reason: 'Design changed' })
      .expect(201);
    d = await detail(t.purchase, rfq.id);
    expect(d).toMatchObject({ status: 'cancelled', reason: 'Design changed' });
    expect(d.can).toMatchObject({ edit: false, enterQuotes: false, award: false, cancel: false });
    const avail = (await as(t.purchase).get(`/rfqs/available-lines?projectId=${p.id}`).expect(200))
      .body;
    expect(avail).toHaveLength(2);
    // The indent can be cancelled now.
    const indent = (await as(t.director).get(`/indents/${ind.id}`).expect(200)).body;
    await as(t.director)
      .post(`/indents/${ind.id}/cancel`, {
        expectedUpdatedAt: indent.updatedAt,
        reason: 'Not needed',
      })
      .expect(201);
    // Cancelled is final in the database too.
    await expect(
      prisma.rfq.update({ where: { id: rfq.id }, data: { title: 'x' } }),
    ).rejects.toThrow(/cancelled RFQ/);
  });
});

describe('access and party merges', () => {
  it('keeps RFQs to people with the module and the project', async () => {
    const { t, rfq, p } = await sentRfq();
    const stranger = await makeUser('purchase');
    await as(stranger).get(`/rfqs/${rfq.id}`).expect(404);
    expect(
      (await as(stranger).get('/rfqs').expect(200)).body.some(
        (r: { id: string }) => r.id === rfq.id,
      ),
    ).toBe(false);
    await as(stranger).get(`/rfqs?projectId=${p.id}`).expect(404);
    await as(t.site).get('/rfqs').expect(403);
    await as(t.planning).get(`/rfqs/${rfq.id}`).expect(403);
    // Director sees and awards, but does not draft.
    const d = await detail(t.director, rfq.id);
    expect(d.can).toMatchObject({ edit: false, enterQuotes: false, cancel: false, export: true });
    await as(t.director)
      .post('/rfqs', { projectId: p.id, title: 'x', dueDate: '2026-12-15' })
      .expect(403);
    const list = (await as(t.purchase).get(`/rfqs?projectId=${p.id}&status=sent`).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      lineCount: 2,
      vendorCount: 3,
      quoteCount: 0,
      awardedTotal: null,
    });
  });

  it('moves invitations and quotes to the kept party in a merge, refusing when both are invited', async () => {
    const { t, a, b, rfq } = await sentRfq();
    await quote(t.purchase, rfq.id, a.name, [{ line: 1, rate: '100' }]).expect(201);
    const keep = await vendor();
    const finance = await makeUser('finance');
    const before = await as(finance).get(`/parties/${a.id}`).expect(200);
    await as(finance)
      .post(`/parties/${a.id}/merge`, {
        intoId: keep.id,
        reason: 'Duplicate',
        expectedUpdatedAt: before.body.updatedAt,
      })
      .expect(201);
    const d = await detail(t.purchase, rfq.id);
    expect(d.vendors.map((x: { name: string }) => x.name)).toContain(keep.name);
    expect(d.quotations[0].vendorName).toBe(keep.name);
    // b and keep are now both on the RFQ: merging one into the other is refused.
    const bNow = await as(finance).get(`/parties/${b.id}`).expect(200);
    const refused = await as(finance)
      .post(`/parties/${b.id}/merge`, {
        intoId: keep.id,
        reason: 'Duplicate',
        expectedUpdatedAt: bNow.body.updatedAt,
      })
      .expect(409);
    expect(refused.body.message).toContain('Both parties are invited');
  });
});
