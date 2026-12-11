import { type INestApplication } from '@nestjs/common';
import { DEFAULT_PO_TERMS } from '@erp/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, createTestApp } from './app';

/**
 * Phase 12: purchase orders. Drafts by Purchase with a vendor, lines with discount and GST
 * (within the state or across), lines copied from approved indents (never ordering more than an
 * indent line has open), the budget check counting live orders and open indents, numbering at
 * submission, approval under the dated PO limits, sending, vendor acceptance, delivery tracking,
 * revisions, closing, cancelling, export, the GST rate list, access rules and database guards.
 */

const PREFIX = 'zz.po.';
const CODE = 'ZZP-';
const VENDOR = 'ZZ PO vendor ';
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
      displayName: `PO Tester ${seq}`,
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
    const po = { po: { projectId: { in: ids } } };
    await tx.purchaseOrderApproval.deleteMany({ where: po });
    await tx.purchaseOrderRevision.deleteMany({ where: po });
    await tx.purchaseOrderLine.deleteMany({ where: po });
    await tx.purchaseOrder.deleteMany({ where: { projectId: { in: ids } } });
    const rfq = { rfq: { projectId: { in: ids } } };
    await tx.rfqAward.deleteMany({ where: rfq });
    await tx.quotationLine.deleteMany({ where: { quotation: rfq } });
    await tx.quotation.deleteMany({ where: rfq });
    await tx.rfqVendor.deleteMany({ where: rfq });
    await tx.rfqLine.deleteMany({ where: rfq });
    await tx.rfq.deleteMany({ where: { projectId: { in: ids } } });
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
    await tx.gstRateVersion.deleteMany({
      where: { effectiveFrom: { gt: new Date('2026-01-01') } },
    });
    await tx.party.deleteMany({ where: { tallyName: { startsWith: VENDOR } } });
  });
  await prisma.purchaseSettings.update({
    where: { id: 1 },
    data: {
      indentOverBudget: 'top_approver',
      poOverBudget: 'top_approver',
      poDueSoonDays: 3,
      poTerms: DEFAULT_PO_TERMS,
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
  /** Q14: a second Purchase user approves (the maker never approves their own order). */
  approver: Actor;
}

async function team(): Promise<Team> {
  return {
    planning: await makeUser('planning'),
    director: await makeUser('director'),
    site: await makeUser('site'),
    purchase: await makeUser('purchase'),
    approver: await makeUser('purchase'),
  };
}

/** A project in Maharashtra (27) made by Planning, with the given people assigned. */
async function newProject(planning: Actor, assign: Actor[] = [], extra: object = {}) {
  const res = await as(planning)
    .post('/projects', {
      code: newCode(),
      name: 'PO test',
      type: 'contract',
      city: 'Pune',
      stateCode: '27',
      siteAddress: 'Plot 7, Demo Road, Pune',
      ...extra,
    })
    .expect(201);
  const id = res.body.id as string;
  if (assign.length) {
    await prisma.projectAssignment.createMany({
      data: assign.map((a) => ({ userId: a.id, projectId: id })),
    });
  }
  return { id, code: res.body.code as string };
}

let vendors = 0;
/** A FAKE vendor (creditor). */
async function vendor(extra: Record<string, unknown> = {}) {
  vendors += 1;
  const group = await prisma.partyGroup.findFirstOrThrow({ where: { nature: 'creditor' } });
  const row = await prisma.party.create({
    data: {
      tallyName: `${VENDOR}${Date.now()}-${vendors}`,
      legalName: `Zed Demo Supplies ${vendors}`,
      groupId: group.id,
      isCreditor: true,
      isDebtor: false,
      constitution: 'firm',
      gstRegistration: 'unregistered',
      stateCode: '27',
      creditPeriodDays: 30,
      ...extra,
    },
  });
  return row.id;
}

async function codes(...wanted: string[]): Promise<Record<string, string>> {
  const rows = await prisma.costCode.findMany({ where: { projectId: null, code: { in: wanted } } });
  return Object.fromEntries(rows.map((r) => [r.code, r.id]));
}

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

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

/** An approved indent (raised by Site, approved by the Director). */
async function approvedIndent(
  t: Team,
  projectId: string,
  lines: { code: string; quantity: string; rate: string }[],
) {
  const c = await codes(...lines.map((l) => l.code));
  const draft = (
    await as(t.site)
      .post('/indents', {
        projectId,
        requiredBy: '2026-12-20',
        lines: lines.map((l, i) => ({
          costCodeId: c[l.code],
          description: `Indent item ${i + 1}`,
          unit: 'bag',
          quantity: l.quantity,
          rate: l.rate,
        })),
      })
      .expect(201)
  ).body;
  const sub = (
    await as(t.site)
      .post(`/indents/${draft.id}/submit`, {
        expectedUpdatedAt: draft.updatedAt,
        overBudgetReason: 'Test',
      })
      .expect(201)
  ).body;
  await as(t.director)
    .post(`/indents/${draft.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
    .expect(201);
  return draft.id as string;
}

type Line = {
  code: string;
  quantity: string;
  rate: string | null;
  discountBp?: number;
  gstRateBp?: number | null;
};

async function draftPo(
  by: Actor,
  projectId: string,
  vendorId: string | null,
  lines: Line[],
  extra: object = {},
) {
  const c = await codes(...lines.map((l) => l.code));
  const res = await as(by)
    .post('/purchase-orders', {
      projectId,
      vendorId,
      expectedDelivery: '2026-12-20',
      lines: lines.map((l, i) => ({
        costCodeId: c[l.code] ?? null,
        description: `Item ${i + 1}`,
        unit: 'bags',
        quantity: l.quantity,
        rate: l.rate,
        discountBp: l.discountBp ?? 0,
        gstRateBp: l.gstRateBp === undefined ? 1800 : l.gstRateBp,
      })),
      ...extra,
    })
    .expect(201);
  return res.body as { id: string; updatedAt: string; total: string; status: string };
}

async function detail(actor: Actor, id: string) {
  return (await as(actor).get(`/purchase-orders/${id}`).expect(200)).body;
}

async function act(actor: Actor, id: string, action: string, body: object, status: number) {
  const d = await detail(actor, id);
  return as(actor)
    .post(`/purchase-orders/${id}/${action}`, { expectedUpdatedAt: d.updatedAt, ...body })
    .expect(status);
}

/** Submit (with a reason, in case it is over budget) and approve as another Purchase user (Q14). */
async function approve(t: Team, id: string) {
  await act(t.purchase, id, 'submit', { overBudgetReason: 'Test' }, 201);
  return (await act(t.approver, id, 'approve', {}, 201)).body;
}

describe('drafting a purchase order', () => {
  it('fills defaults, works out discount and split GST, and recomputes for a vendor in another state', async () => {
    const t = await team();
    const stores = await makeUser('stores');
    const outsider = await makeUser('purchase');
    const p = await newProject(t.planning, [t.purchase, t.approver, stores]);
    const v = await vendor();
    // 250 bags x ₹385, 2% off: taxable ₹94,325.00; CGST 9% ₹8,489.25 + SGST ₹8,489.25.
    const draft = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '250', rate: '38500', discountBp: 200 },
    ]);
    expect(draft).toMatchObject({ status: 'draft', number: null, total: '11130350', revision: 0 });
    expect((await lastAudit('po.created'))?.entityId).toBe(draft.id);
    const d = await detail(t.purchase, draft.id);
    expect(d).toMatchObject({
      supply: 'intra',
      placeOfSupply: '27',
      vendorStateKnown: true,
      taxable: '9432500',
      cgst: '848925',
      sgst: '848925',
      igst: '0',
      deliveryAddress: 'Plot 7, Demo Road, Pune',
      paymentTerms: 'Within 30 days of the bill',
    });
    expect(d.terms).toMatch(/Quote this PO number/);
    expect(d.gstRatesBp).toEqual([0, 25, 300, 500, 1800, 4000]);
    expect(d.lines[0]).toMatchObject({ unit: 'bag', taxable: '9432500', tax: '1697850' });
    expect(d.vendor.name).toMatch(/Zed Demo Supplies/);
    expect(d.can).toMatchObject({ edit: true, submit: true, delete: true, issue: false });
    expect(d.submitProblems).toEqual([]);

    // A vendor in Karnataka: across states, IGST 18% = ₹16,978.50.
    const far = await vendor({ stateCode: '29' });
    const changed = await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}`, { expectedUpdatedAt: d.updatedAt, vendorId: far })
      .expect(200);
    expect(changed.body.total).toBe('11130350');
    const d2 = await detail(t.purchase, draft.id);
    expect(d2).toMatchObject({ supply: 'inter', igst: '1697850', cgst: '0' });

    // Stores sees the order but cannot draft; an outsider does not see it at all.
    expect((await detail(stores, draft.id)).can.edit).toBe(false);
    await as(stores)
      .post('/purchase-orders', { projectId: p.id, expectedDelivery: '2026-12-20' })
      .expect(403);
    await as(outsider).get(`/purchase-orders/${draft.id}`).expect(404);
    expect((await as(outsider).get('/purchase-orders').expect(200)).body).toEqual([]);

    // Stale writes are refused.
    await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}`, { expectedUpdatedAt: d.updatedAt, notes: 'x' })
      .expect(409);

    // Line edits: change the GST rate to 5%; the totals follow (IGST ₹4,716.25).
    const line = d2.lines[0];
    const edited = await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}/lines/${line.id}`, {
        expectedUpdatedAt: d2.updatedAt,
        gstRateBp: 500,
      })
      .expect(200);
    expect(edited.body.total).toBe(String(9432500 + 471625));
    // Add then remove a line.
    const added = await as(t.purchase)
      .post(`/purchase-orders/${draft.id}/lines`, {
        expectedUpdatedAt: edited.body.poUpdatedAt,
        lines: [
          {
            costCodeId: null,
            description: 'Freight',
            unit: 'LS',
            quantity: '1',
            rate: '500000',
            gstRateBp: 1800,
          },
        ],
      })
      .expect(201);
    expect(added.body.lines[0].position).toBe(2);
    const afterLine = await as(t.purchase)
      .delete(
        `/purchase-orders/${draft.id}/lines/${added.body.lines[0].id}?expectedUpdatedAt=${added.body.poUpdatedAt}`,
      )
      .expect(200);
    await as(t.purchase)
      .delete(`/purchase-orders/${draft.id}?expectedUpdatedAt=${added.body.poUpdatedAt}`)
      .expect(409);
    await as(t.purchase)
      .delete(`/purchase-orders/${draft.id}?expectedUpdatedAt=${afterLine.body.poUpdatedAt}`)
      .expect(204);
    expect((await lastAudit('po.deleted'))?.entityId).toBe(draft.id);
  });

  it('checks vendors, dates, blocks, cost codes, GST rates and the project state', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    const debtor = await vendor({ isCreditor: false, isDebtor: true });
    const off = await vendor({ active: false, inactiveReason: 'Closed' });
    const c = await codes('03', '03.01');
    const bad = await as(t.purchase)
      .post('/purchase-orders', {
        projectId: p.id,
        vendorId: debtor,
        expectedDelivery: '2026-12-09',
        lines: [
          {
            costCodeId: c['03'],
            description: 'x',
            unit: 'bag',
            quantity: '1',
            rate: '1',
            gstRateBp: 0,
          },
        ],
      })
      .expect(400);
    expect(bad.body.details).toEqual([
      'expectedDelivery: Choose today or a later date.',
      'vendorId: This party is not a creditor.',
      'lines.0.costCodeId: This cost code is a heading or switched off; use a code under it.',
    ]);
    const inactive = await as(t.purchase)
      .post('/purchase-orders', { projectId: p.id, vendorId: off, expectedDelivery: '2026-12-20' })
      .expect(400);
    expect(inactive.body.details).toEqual(['vendorId: This party is switched off.']);

    // Without a vendor, a quantity, a rate or an allowed GST rate the draft cannot go.
    const draft = await draftPo(t.purchase, p.id, null, [
      { code: '03.01', quantity: '0', rate: null, gstRateBp: 1200 },
    ]);
    const d = await detail(t.purchase, draft.id);
    expect(d.submitProblems).toEqual([
      'Choose the vendor.',
      'Line 1: enter a quantity above zero.',
      'Line 1: enter the rate.',
      'Line 1: GST 12% is not in the list of allowed rates for today.',
    ]);
    const refused = await act(t.purchase, draft.id, 'submit', {}, 409);
    expect(refused.body.code).toBe('PO_SUBMIT_REFUSED');

    // A vendor with no state and no GSTIN cannot have its GST split, so the order cannot go.
    const stateless = await vendor({ stateCode: null });
    const unknown = await draftPo(t.purchase, p.id, stateless, [
      { code: '03.01', quantity: '1', rate: '100' },
    ]);
    expect((await detail(t.purchase, unknown.id)).submitProblems).toEqual([
      "Set the vendor's state or GSTIN in the party master so GST can be split correctly.",
    ]);

    await prisma.project.update({ where: { id: p.id }, data: { status: 'ON_HOLD' } });
    const held = await as(t.purchase)
      .post('/purchase-orders', { projectId: p.id, expectedDelivery: '2026-12-20' })
      .expect(409);
    expect(held.body.code).toBe('PO_CREATE_REFUSED');
  });
});

describe('ordering from RFQ awards (Phase 11)', () => {
  it('copies awarded lines at the awarded rate for their vendor only, and keeps the award from being revoked', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase, t.approver]);
    const indentId = await approvedIndent(t, p.id, [
      { code: '03.01', quantity: '100', rate: '38000' },
      { code: '03.01', quantity: '50', rate: '50000' },
    ]);
    const lineIds = (
      await prisma.indentLine.findMany({ where: { indentId }, orderBy: { position: 'asc' } })
    ).map((l) => l.id);
    const [a, b] = [await vendor(), await vendor()];
    await prisma.purchaseSettings.update({ where: { id: 1 }, data: { rfqMinQuotes: 1 } });
    const rfqId = (
      await as(t.purchase)
        .post('/rfqs', {
          projectId: p.id,
          title: 'Cement',
          dueDate: '2026-12-15',
          indentLineIds: lineIds,
          partyIds: [a, b],
        })
        .expect(201)
    ).body.id as string;
    const rfq = async () => (await as(t.purchase).get(`/rfqs/${rfqId}`).expect(200)).body;
    await as(t.purchase)
      .post(`/rfqs/${rfqId}/send`, { expectedUpdatedAt: (await rfq()).updatedAt })
      .expect(201);
    const quote = async (party: string, rates: [string, number][]) => {
      const d = await rfq();
      const rv = d.vendors.find((v: { partyId: string }) => v.partyId === party);
      await as(t.purchase)
        .post(`/rfqs/${rfqId}/quotations`, {
          rfqVendorId: rv.id,
          quoteDate: '2026-12-10',
          validUntil: '2026-12-31',
          lines: rates.map(([rate, discountBp], i) => ({
            rfqLineId: d.lines[i].id,
            rate,
            discountBp,
            gstRateBp: 1800,
          })),
          expectedUpdatedAt: d.updatedAt,
        })
        .expect(201);
    };
    await quote(a, [
      ['36000', 200],
      ['49000', 0],
    ]);
    await quote(b, [
      ['37000', 0],
      ['47000', 0],
    ]);
    let d = await rfq();
    const qOf = (party: string) =>
      d.quotations.find((q: { partyId: string }) => q.partyId === party).id;
    await as(t.director)
      .post(`/rfqs/${rfqId}/award`, {
        expectedUpdatedAt: d.updatedAt,
        lines: [
          { rfqLineId: d.lines[0].id, quotationId: qOf(a) },
          { rfqLineId: d.lines[1].id, quotationId: qOf(b) },
        ],
      })
      .expect(201);
    d = await rfq();

    const toA = await draftPo(t.purchase, p.id, a, []);
    const open = (
      await as(t.purchase).get(`/purchase-orders/${toA.id}/orderable-awards`).expect(200)
    ).body;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      rfqNumber: d.number,
      open: '100.000',
      rate: '36000',
      discountBp: 200,
      gstRateBp: 1800,
      indentLinePosition: 1,
    });
    const toB = await draftPo(t.purchase, p.id, b, []);
    const forB = (
      await as(t.purchase).get(`/purchase-orders/${toB.id}/orderable-awards`).expect(200)
    ).body;
    expect(forB.map((x: { rate: string }) => x.rate)).toEqual(['47000']);

    // Another vendor's award is refused; the vendor's own is copied at the awarded terms.
    const wrong = await as(t.purchase)
      .post(`/purchase-orders/${toA.id}/lines/from-awards`, {
        awardIds: [forB[0].id],
        expectedUpdatedAt: toA.updatedAt,
      })
      .expect(400);
    expect(wrong.body.details[0]).toMatch(/awarded to another vendor/);
    const added = await as(t.purchase)
      .post(`/purchase-orders/${toA.id}/lines/from-awards`, {
        awardIds: [open[0].id],
        expectedUpdatedAt: toA.updatedAt,
      })
      .expect(201);
    expect(added.body.lines[0]).toMatchObject({
      quantity: '100.000',
      rate: '36000',
      discountBp: 200,
      gstRateBp: 1800,
      indentLineId: lineIds[0],
      rfqNumber: d.number,
    });
    // 100 x 360 = 36,000; 2% off = 35,280; 18% GST = 6,350.40; total 41,630.40.
    expect(added.body.total).toBe('4163040');
    const again = await as(t.purchase)
      .post(`/purchase-orders/${toA.id}/lines/from-awards`, {
        awardIds: [open[0].id],
        expectedUpdatedAt: added.body.poUpdatedAt,
      })
      .expect(409);
    expect(again.body.code).toBe('PO_OVER_ORDERED');
    expect(
      (await as(t.purchase).get(`/purchase-orders/${toA.id}/orderable-awards`).expect(200)).body,
    ).toEqual([]);

    // The award an order uses cannot be revoked; once the draft is gone it can.
    const refused = await as(t.director)
      .post(`/rfqs/${rfqId}/revoke-award`, { expectedUpdatedAt: d.updatedAt, reason: 'Redo' })
      .expect(409);
    expect(refused.body.message).toMatch(/Purchase orders were raised from this award/);
    await expect(prisma.rfqAward.deleteMany({ where: { rfqId } })).rejects.toThrow();
    await as(t.purchase)
      .delete(`/purchase-orders/${toA.id}?expectedUpdatedAt=${added.body.poUpdatedAt}`)
      .expect(204);
    await as(t.director)
      .post(`/rfqs/${rfqId}/revoke-award`, { expectedUpdatedAt: d.updatedAt, reason: 'Redo' })
      .expect(201);
  });
});

describe('ordering against indents', () => {
  it('copies open quantities, refuses over-ordering and moves the commitment from indent to order', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.site, t.purchase, t.approver]);
    await baseline(t, p.id, { '03.01': '10000000' }); // ₹1,00,000 budget
    // Indent: 100 bags at an estimated ₹380 = ₹38,000.
    const indentId = await approvedIndent(t, p.id, [
      { code: '03.01', quantity: '100', rate: '38000' },
    ]);
    const v = await vendor();

    const orderable = (
      await as(t.purchase).get(`/purchase-orders/orderable-indents?projectId=${p.id}`).expect(200)
    ).body;
    expect(orderable).toHaveLength(1);
    expect(orderable[0].lines[0]).toMatchObject({
      quantity: '100.000',
      ordered: '0.000',
      open: '100.000',
    });

    const draft = await draftPo(t.purchase, p.id, v, []);
    const added = await as(t.purchase)
      .post(`/purchase-orders/${draft.id}/lines/from-indent`, {
        indentId,
        gstRateBp: 1800,
        expectedUpdatedAt: draft.updatedAt,
      })
      .expect(201);
    expect(added.body.lines[0]).toMatchObject({
      quantity: '100.000',
      rate: '38000',
      indentLinePosition: 1,
    });
    // Nothing more open on that indent for this order.
    const again = await as(t.purchase)
      .post(`/purchase-orders/${draft.id}/lines/from-indent`, {
        indentId,
        expectedUpdatedAt: added.body.poUpdatedAt,
      })
      .expect(409);
    expect(again.body.code).toBe('PO_OVER_ORDERED');

    // Order 60 at the vendor's ₹400 instead; 61 would be fine too, but 101 is more than the indent.
    let d = await detail(t.purchase, draft.id);
    const over = await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}/lines/${d.lines[0].id}`, {
        expectedUpdatedAt: d.updatedAt,
        quantity: '101',
      })
      .expect(200);
    d = await detail(t.purchase, draft.id);
    expect(d.submitProblems).toEqual([
      'Line 1: orders more than the indent line has open (100.000 left to order).',
    ]);
    await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}/lines/${d.lines[0].id}`, {
        expectedUpdatedAt: over.body.poUpdatedAt,
        quantity: '60',
        rate: '40000',
      })
      .expect(200);
    d = await detail(t.director, draft.id);
    // Budget check: this order ₹24,000 taxable; the indent's other 40 bags still commit ₹15,200.
    expect(d.budget.rows[0]).toMatchObject({
      budget: '10000000',
      committed: '1520000',
      thisOrder: '2400000',
      remaining: String(10000000 - 1520000 - 2400000),
      status: 'within',
    });
    const po = await approve(t, draft.id);
    expect(po.status).toBe('approved');

    // The indent shows what is ordered, and cannot be cancelled while the order lives.
    const indent = (await as(t.site).get(`/indents/${indentId}`).expect(200)).body;
    expect(indent.lines[0].ordered).toBe('60.000');
    const cancel = await as(t.purchase)
      .post(`/indents/${indentId}/cancel`, {
        expectedUpdatedAt: indent.updatedAt,
        reason: 'Not needed',
      })
      .expect(409);
    expect(cancel.body.message).toMatch(/Cancel it first/);

    // A new indent's budget check counts the order (₹24,000) and the open 40 bags (₹15,200).
    const c = await codes('03.01');
    const next = (
      await as(t.site)
        .post('/indents', {
          projectId: p.id,
          requiredBy: '2026-12-20',
          lines: [
            {
              costCodeId: c['03.01'],
              description: 'More',
              unit: 'bag',
              quantity: '1',
              rate: '100',
            },
          ],
        })
        .expect(201)
    ).body;
    const nd = (await as(t.site).get(`/indents/${next.id}`).expect(200)).body;
    expect(nd.budget.rows[0].committed).toBeNull(); // Site cannot read budget amounts
    const nd2 = (await as(t.planning).get(`/indents/${next.id}`).expect(200)).body;
    expect(nd2.budget.rows[0].committed).toBe(String(2400000 + 1520000));

    // A second order may take the remaining 40 bags, not more.
    const second = await draftPo(t.purchase, p.id, v, []);
    const rest = await as(t.purchase)
      .post(`/purchase-orders/${second.id}/lines/from-indent`, {
        indentId,
        gstRateBp: 500,
        expectedUpdatedAt: second.updatedAt,
      })
      .expect(201);
    expect(rest.body.lines[0].quantity).toBe('40.000');

    // Cancelling the first order frees its quantity and budget.
    await act(t.purchase, draft.id, 'cancel', { reason: 'Vendor backed out' }, 201);
    const left = (
      await as(t.purchase).get(`/purchase-orders/orderable-indents?projectId=${p.id}`).expect(200)
    ).body;
    expect(left[0].lines[0].open).toBe('100.000');
  });
});

describe('approval', () => {
  it('numbers at submission, routes to Purchase (Q14) and refuses the maker; over budget needs a reason', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    await baseline(t, p.id, { '03.01': '1000000' }); // ₹10,000 budget
    const v = await vendor();
    // ₹20,000 taxable: over budget.
    const draft = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '50', rate: '40000', gstRateBp: 0 },
    ]);
    const noReason = await act(t.purchase, draft.id, 'submit', {}, 409);
    expect(noReason.body.details).toEqual(['overBudgetReason: Say why it is needed.']);
    const sub = (
      await act(t.purchase, draft.id, 'submit', { overBudgetReason: 'Rate went up' }, 201)
    ).body;
    expect(sub).toMatchObject({ status: 'submitted', overBudget: true, poDate: '2026-12-10' });
    expect(sub.number).toMatch(/^PO\/2026-27\/\d{4}$/);
    expect(sub.nextRoleNames).toEqual(['Purchase']);
    const audit = await lastAudit('po.submitted');
    expect(audit?.details).toMatchObject({ overBudget: true, overBudgetRule: 'top_approver' });

    // The maker never approves their own order; Planning has no approve permission.
    const self = await as(t.purchase).post(`/purchase-orders/${draft.id}/approve`, {
      expectedUpdatedAt: sub.updatedAt,
    });
    expect([403, 409]).toContain(self.status);
    await as(t.planning)
      .post(`/purchase-orders/${draft.id}/approve`, { expectedUpdatedAt: sub.updatedAt })
      .expect(403);
    const d = await detail(t.approver, draft.id);
    expect(d.approval).toMatchObject({
      mayApprove: true,
      mayDecide: true,
      steps: [{ roleNames: ['Purchase'] }],
    });
    expect(d.budgetAtSubmit.overBudget).toBe(true);
    // No edits while submitted.
    await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}`, { expectedUpdatedAt: sub.updatedAt, notes: 'x' })
      .expect(409);

    // Return keeps the number; resubmit and approve.
    const returned = (await act(t.approver, draft.id, 'return', { reason: 'Check the rate' }, 201))
      .body;
    expect(returned).toMatchObject({
      status: 'draft',
      number: sub.number,
      reason: 'Check the rate',
    });
    const again = (
      await act(t.purchase, draft.id, 'submit', { overBudgetReason: 'Confirmed' }, 201)
    ).body;
    expect(again.number).toBe(sub.number);
    const approved = (await act(t.approver, draft.id, 'approve', { note: 'OK' }, 201)).body;
    expect(approved.status).toBe('approved');
    expect((await lastAudit('po.approved'))?.entityId).toBe(draft.id);
  });

  it('follows the PO over-budget setting; block refuses; reject is final', async () => {
    const t = await team();
    const admin = await makeUser('admin');
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    await baseline(t, p.id, { '03.01': '100' });
    const v = await vendor();
    const settings = (await as(admin).get('/admin/settings/purchase').expect(200)).body;
    expect(settings).toMatchObject({ poOverBudget: 'top_approver', poDueSoonDays: 3 });
    await as(admin)
      .put('/admin/settings/purchase', {
        ...settings,
        poOverBudget: 'block',
        poDueSoonDays: 5,
        poTerms: 'Demo terms',
      })
      .expect(200);
    expect((await lastAudit('settings.purchase_updated'))?.changes).toEqual([
      { field: 'poOverBudget', from: 'top_approver', to: 'block' },
      { field: 'poDueSoonDays', from: 3, to: 5 },
      { field: 'poTerms', from: settings.poTerms, to: 'Demo terms' },
    ]);
    const blocked = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '1', rate: '1000', gstRateBp: 0 },
    ]);
    expect((await detail(t.purchase, blocked.id)).terms).toBe('Demo terms');
    const refused = await act(
      t.purchase,
      blocked.id,
      'submit',
      { overBudgetReason: 'Please' },
      409,
    );
    expect(refused.body.message).toMatch(/cannot be submitted/);

    await prisma.purchaseSettings.update({ where: { id: 1 }, data: { poOverBudget: 'warn' } });
    await act(t.purchase, blocked.id, 'submit', { overBudgetReason: 'Please' }, 201);
    const rejected = (await act(t.approver, blocked.id, 'reject', { reason: 'Not needed' }, 201))
      .body;
    expect(rejected.status).toBe('rejected');
    await act(t.purchase, blocked.id, 'cancel', { reason: 'x' }, 409);
  });
});

describe('after approval', () => {
  it('sends, records acceptance, tracks delivery, reschedules and closes', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    const v = await vendor();
    const draft = await draftPo(
      t.purchase,
      p.id,
      v,
      [{ code: '03.01', quantity: '10', rate: '10000' }],
      {
        expectedDelivery: '2026-12-12',
      },
    );
    const approved = await approve(t, draft.id);
    expect(approved.deliveryState).toBe('due_soon'); // two days away, window 3 days
    let d = await detail(t.purchase, draft.id);
    expect(d.can).toMatchObject({ issue: true, revise: true, close: false, edit: false });

    // Future dates and dates before approval are refused.
    await act(t.purchase, draft.id, 'issue', { issuedOn: '2026-12-11', method: 'email' }, 400);
    await act(t.purchase, draft.id, 'issue', { issuedOn: '2026-12-09', method: 'email' }, 400);
    const issued = (
      await act(
        t.purchase,
        draft.id,
        'issue',
        { issuedOn: '2026-12-10', method: 'email', note: 'To sales desk' },
        201,
      )
    ).body;
    expect(issued).toMatchObject({
      status: 'issued',
      issuedOn: '2026-12-10',
      issuedMethod: 'email',
    });
    await act(t.director, draft.id, 'issue', { issuedOn: '2026-12-10', method: 'email' }, 403);

    const ack = (
      await act(
        t.purchase,
        draft.id,
        'acknowledge',
        { acknowledgedOn: '2026-12-10', note: 'Their ref SO-77' },
        201,
      )
    ).body;
    expect(ack.acknowledgedOn).toBe('2026-12-10');

    // Three days later it is overdue and shows in the overdue list.
    setClock(new Date('2026-12-13T04:30:00.000Z'));
    const overdue = (
      await as(t.purchase).get(`/purchase-orders?projectId=${p.id}&overdue=true`).expect(200)
    ).body;
    expect(overdue.map((o: { id: string }) => o.id)).toEqual([draft.id]);
    expect(overdue[0].deliveryState).toBe('overdue');

    const moved = (
      await act(
        t.purchase,
        draft.id,
        'reschedule',
        { expectedDelivery: '2026-12-30', reason: 'Vendor short of stock' },
        201,
      )
    ).body;
    expect(moved).toMatchObject({
      expectedDelivery: '2026-12-30',
      deliveryState: 'on_time',
      status: 'issued',
    });
    expect((await lastAudit('po.rescheduled'))?.changes).toEqual([
      { field: 'expectedDelivery', from: '2026-12-12', to: '2026-12-30' },
    ]);

    const closed = (await act(t.purchase, draft.id, 'close', { reason: 'All delivered' }, 201))
      .body;
    expect(closed).toMatchObject({
      status: 'closed',
      deliveryState: 'none',
      reason: 'All delivered',
    });
    d = await detail(t.purchase, draft.id);
    expect(d.history.map((h: { summary: string }) => h.summary)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Sent purchase order/),
        expect.stringMatching(/^Closed/),
      ]),
    );
    await act(t.purchase, draft.id, 'cancel', { reason: 'x' }, 409);
  });

  it('revises an approved order: snapshot, same number, still committed, no rejection, approved again', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    await baseline(t, p.id, { '03.01': '10000000' });
    const v = await vendor();
    const draft = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '10', rate: '100000', gstRateBp: 0 },
    ]);
    const first = await approve(t, draft.id);
    await act(t.purchase, draft.id, 'issue', { issuedOn: '2026-12-10', method: 'hand' }, 201);
    const revised = (await act(t.purchase, draft.id, 'revise', { reason: 'Quantity up' }, 201))
      .body;
    expect(revised).toMatchObject({
      status: 'draft',
      revision: 1,
      number: first.number,
      issuedOn: null,
    });
    expect((await lastAudit('po.revised'))?.entityLabel).toBe(`${first.number} Rev 1`);

    // While revised it still commits its ₹10,000 against the budget of another order.
    const other = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '1', rate: '100', gstRateBp: 0 },
    ]);
    const od = await detail(t.planning, other.id).catch(() => null);
    expect(od).toBeNull(); // Planning has no PO view
    const od2 = await detail(t.director, other.id);
    expect(od2.budget.rows[0].committed).toBe('1000000');

    let d = await detail(t.purchase, draft.id);
    expect(d.revisions).toEqual([
      expect.objectContaining({ revision: 0, total: '1000000', reason: 'Quantity up' }),
    ]);
    await as(t.purchase)
      .patch(`/purchase-orders/${draft.id}/lines/${d.lines[0].id}`, {
        expectedUpdatedAt: d.updatedAt,
        quantity: '12',
      })
      .expect(200);
    await act(t.purchase, draft.id, 'submit', {}, 201);
    const noReject = await act(t.approver, draft.id, 'reject', { reason: 'No' }, 409);
    expect(noReject.body.message).toMatch(/revision cannot be rejected/);
    const again = (await act(t.approver, draft.id, 'approve', {}, 201)).body;
    expect(again).toMatchObject({ status: 'approved', revision: 1, total: '1200000' });
    d = await detail(t.purchase, draft.id);
    expect(d.can.issue).toBe(true);
  });

  it('lists with filters and exports one row per line', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    const v = await vendor();
    const a = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '2', rate: '1000' },
      { code: '03.01', quantity: '3', rate: '1000', discountBp: 250 },
    ]);
    await draftPo(t.purchase, p.id, v, [{ code: '03.01', quantity: '1', rate: '1000' }]);
    await approve(t, a.id);
    const approvedOnly = (
      await as(t.purchase).get(`/purchase-orders?status=approved&projectId=${p.id}`).expect(200)
    ).body;
    expect(approvedOnly.map((o: { id: string }) => o.id)).toEqual([a.id]);
    expect(
      (await as(t.purchase).get(`/purchase-orders?vendorId=${v}`).expect(200)).body,
    ).toHaveLength(2);
    const csv = await as(t.purchase).get(`/purchase-orders/export?projectId=${p.id}`).expect(200);
    const lines = csv.text.trim().split(/\r?\n/);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/PO no,Project,Vendor/);
    expect(csv.text).toMatch(/2\.5%/);
    expect((await lastAudit('po.exported'))?.projectId).toBe(p.id);
    // Finance may export; Stores may not.
    const stores = await makeUser('stores');
    await as(stores).get('/purchase-orders/export').expect(403);
  });
});

describe('GST rate list', () => {
  it('adds dated lists from today on and deletes only future ones', async () => {
    const admin = await makeUser('admin');
    const list = (await as(admin).get('/admin/settings/gst-rates').expect(200)).body;
    expect(list.find((v: { current: boolean }) => v.current)).toMatchObject({
      effectiveFrom: '2025-09-22',
      ratesBp: [0, 25, 300, 500, 1800, 4000],
    });
    await as(admin)
      .post('/admin/settings/gst-rates', { effectiveFrom: '2026-12-09', ratesBp: [0, 500] })
      .expect(400);
    const dup = await as(admin)
      .post('/admin/settings/gst-rates', { effectiveFrom: '2027-04-01', ratesBp: [500, 500] })
      .expect(400);
    expect(dup.body.details).toEqual(['ratesBp: Each rate can appear only once.']);
    const added = (
      await as(admin)
        .post('/admin/settings/gst-rates', { effectiveFrom: '2027-04-01', ratesBp: [1800, 0, 500] })
        .expect(201)
    ).body;
    const future = added.find((v: { effectiveFrom: string }) => v.effectiveFrom === '2027-04-01');
    expect(future).toMatchObject({ ratesBp: [0, 500, 1800], future: true, current: false });
    expect((await lastAudit('settings.gstrates_added'))?.summary).toMatch(/0%, 5%, 18%/);
    const current = added.find((v: { current: boolean }) => v.current);
    await as(admin).delete(`/admin/settings/gst-rates/${current.id}`).expect(409);
    await as(admin).delete(`/admin/settings/gst-rates/${future.id}`).expect(200);
    // The database also refuses changing a list.
    await expect(
      prisma.gstRateVersion.update({ where: { id: current.id }, data: { note: 'x' } }),
    ).rejects.toThrow(/cannot change/);
  });
});

describe('database guards and party merge', () => {
  it('keeps approved orders still, lines only in drafts, and lets a merge move the vendor', async () => {
    const t = await team();
    const p = await newProject(t.planning, [t.purchase, t.approver]);
    const v = await vendor();
    const draft = await draftPo(t.purchase, p.id, v, [
      { code: '03.01', quantity: '1', rate: '1000' },
    ]);
    await approve(t, draft.id);
    await act(t.purchase, draft.id, 'issue', { issuedOn: '2026-12-10', method: 'email' }, 201);
    await expect(
      prisma.purchaseOrder.update({
        where: { id: draft.id },
        data: { totalPaise: 1n, taxablePaise: 1n, taxPaise: 0n, cgstPaise: 0n, sgstPaise: 0n },
      }),
    ).rejects.toThrow(/cannot change/);
    const line = await prisma.purchaseOrderLine.findFirstOrThrow({ where: { poId: draft.id } });
    await expect(
      prisma.purchaseOrderLine.update({ where: { id: line.id }, data: { remarks: 'x' } }),
    ).rejects.toThrow(/cannot change/);
    await expect(prisma.purchaseOrder.delete({ where: { id: draft.id } })).rejects.toThrow(
      /never submitted/,
    );

    // Merge the vendor into another: the sent order follows.
    const keep = await vendor({ legalName: 'Zed Kept Supplies' });
    const finance = await makeUser('finance');
    const vp = (await as(finance).get(`/parties/${v}`).expect(200)).body;
    await as(finance)
      .post(`/parties/${v}/merge`, {
        intoId: keep,
        reason: 'Duplicate',
        expectedUpdatedAt: vp.updatedAt,
      })
      .expect(201);
    const after = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: draft.id } });
    expect(after.vendorId).toBe(keep);
    expect(after.status).toBe('ISSUED');
    expect((await lastAudit('po.updated'))?.details).toMatchObject({ partyMerge: true });
  });
});
