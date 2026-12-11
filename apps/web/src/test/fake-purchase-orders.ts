import {
  type AcknowledgePoRequest,
  type AddPoLinesFromAwardsRequest,
  type AddPoLinesFromIndentRequest,
  type AddPoLinesRequest,
  type CreateGstRateVersionRequest,
  type CreatePoRequest,
  DEFAULT_GST_RATE_VERSION,
  GST_RATE_NOTE,
  type GstRateVersionView,
  type IssuePoRequest,
  type OrderableAwardView,
  type OrderableIndentView,
  PO_ERROR_CODES,
  type Paise,
  type PoApprovalView,
  type PoBudgetView,
  type PoDetail,
  type PoLineChangeResult,
  type PoLineInput,
  type PoLineView,
  type PoStatus,
  type PoSummary,
  type ReschedulePoRequest,
  type SupplyType,
  type UpdatePoLineRequest,
  type UpdatePoRequest,
  addQuantities,
  can,
  fromPaiseString,
  gstRateListProblems,
  gstRatesOn,
  indentAmountsByCode,
  indentBudgetCheck,
  indentOpenAmount,
  openQuantity,
  poDeliveryState,
  poLineMoney,
  poSubmitProblems,
  poSupplyType,
  poTotals,
  quantityExceeds,
  rupees,
  toIsoDateInIndia,
  toPaiseString,
  ZERO,
} from '@erp/shared';
import { DEMO_ACCOUNTS, DEMO_PURCHASE_ORDERS, demoGstin } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import {
  type PoListFilter,
  type PurchaseOrdersClient,
  setPurchaseOrdersClient,
} from '@/data/purchase-orders';
import { fakeAuth } from './fake-auth';
import { BASELINE_PROJECT, BUDGET_RUPEES, fakeIndents } from './fake-indents';
import { fakeParties, partyIdOf } from './fake-parties';
import { P_ACTIVE, fakeProjectMaster } from './fake-project-master';

const err = (status: number, code: string, message: string, details: string[] = []) =>
  new ApiRequestError(status, code, message, details);

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-12-09T10:00:00.000Z') + ++tick * 1000).toISOString();
const today = () => toIsoDateInIndia(new Date());
const addDays = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const financialYear = (iso: string): string => {
  const year = Number(iso.slice(0, 4));
  const start = Number(iso.slice(5, 7)) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};
const quantity3 = (q: string): string => {
  const [whole = '0', dec = ''] = q.trim().split('.');
  return `${whole}.${dec.padEnd(3, '0')}`;
};
const account = (username: string) => {
  const a = DEMO_ACCOUNTS.find((x) => x.username === username);
  return { id: `user-${username}`, name: a?.displayName ?? username };
};

interface LineRow {
  id: string;
  description: string;
  unit: string;
  quantity: string;
  rate: Paise | null;
  discountBp: number;
  gstRateBp: number | null;
  costCodeId: string | null;
  indentLineId: string | null;
  rfqAwardId?: string | null;
  rfqNumber?: string | null;
  remarks: string | null;
}

interface Given {
  step: number;
  userName: string;
  roleName: string;
  note: string | null;
  at: string;
}

type Check = ReturnType<typeof indentBudgetCheck>;

interface Row {
  id: string;
  projectId: string;
  number: string | null;
  revision: number;
  status: PoStatus;
  vendorId: string | null;
  blockId: string | null;
  expectedDelivery: string;
  deliveryAddress: string | null;
  contactName: string | null;
  contactPhone: string | null;
  paymentTerms: string | null;
  terms: string | null;
  notes: string | null;
  poDate: string | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  submittedByName: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  issuedOn: string | null;
  issuedMethod: PoSummary['issuedMethod'];
  issuedNote: string | null;
  acknowledgedOn: string | null;
  acknowledgedNote: string | null;
  closedByName: string | null;
  closedAt: string | null;
  reason: string | null;
  overBudgetReason: string | null;
  overBudget: boolean | null;
  snapshot: Check | null;
  /** Over budget at submission under the top-approver rule. */
  top: boolean;
  updatedAt: string;
  lines: LineRow[];
  given: Given[];
  history: { at: string; userName: string | null; summary: string }[];
  revisions: PoDetail['revisions'];
}

const COMPANY = {
  name: 'Demo Builders Private Limited',
  gstin: demoGstin('27', 'ZZZCA9999Z'),
  address: '1 Example Road, Pune 411001',
  stateCode: '27',
  phone: '0000000000',
  email: 'accounts@demo-builders.example',
};

const LIVE: PoStatus[] = ['draft', 'submitted', 'approved', 'issued', 'closed'];

/** In-memory purchase orders that follow the API's rules closely enough for the screens. */
export class FakePurchaseOrders implements PurchaseOrdersClient {
  rows: Row[] = [];
  gstVersions: Omit<GstRateVersionView, 'current' | 'future'>[] = [
    {
      id: 'gst-1',
      effectiveFrom: DEFAULT_GST_RATE_VERSION.effectiveFrom,
      ratesBp: [...DEFAULT_GST_RATE_VERSION.ratesBp],
      note: GST_RATE_NOTE,
      createdByName: null,
      createdAt: '2026-11-01T09:00:00.000Z',
    },
  ];
  exported = vi.fn(async (_filter?: PoListFilter) => {});
  private seq = 0;
  private numbers = new Map<string, number>();

  constructor() {
    this.seed();
  }

  private id(prefix: string) {
    return `${prefix}-${++this.seq}`;
  }

  /** The demo orders, with delivery dates relative to today so the delivery badges are stable. */
  private seed() {
    const project = fakeProjectMaster.projects.find((p) => p.id === P_ACTIVE)!;
    const delivery = { issued: -1, approved: 2, submitted: 8, draft: 12 } as const;
    const submitted = DEMO_PURCHASE_ORDERS.filter((d) => d.submittedOn).sort((a, b) =>
      a.submittedOn!.localeCompare(b.submittedOn!),
    );
    const buyer = account('demo.purchase');
    const director = account('demo.director');
    DEMO_PURCHASE_ORDERS.forEach((d) => {
      const vendor = fakeParties.parties.find((p) => p.tallyName === d.vendor);
      const seqNo = d.submittedOn ? submitted.indexOf(d) + 1 : 0;
      const indent = d.indentPurpose
        ? fakeIndents.rows.find((r) => r.summary.purpose === d.indentPurpose)
        : undefined;
      const stamp = (date: string | undefined) => (date ? `${date}T09:00:00.000Z` : null);
      const row: Row = {
        id: this.id('po'),
        projectId: project.id,
        number: d.submittedOn
          ? `PO/${financialYear(d.submittedOn)}/${String(seqNo).padStart(4, '0')}`
          : null,
        revision: 0,
        status: d.state,
        vendorId: vendor?.id ?? partyIdOf(d.vendor),
        blockId: null,
        expectedDelivery: addDays(today(), delivery[d.state]),
        deliveryAddress: `${project.name} site, ${project.city}`,
        contactName: 'Site store keeper',
        contactPhone: '0000000000',
        paymentTerms: d.paymentTerms,
        terms: fakeIndents.settings.poTerms,
        notes: d.notes ?? null,
        poDate: d.submittedOn ?? null,
        createdById: buyer.id,
        createdByName: buyer.name,
        createdAt: '2026-12-01T09:00:00.000Z',
        submittedByName: d.submittedOn ? buyer.name : null,
        submittedAt: stamp(d.submittedOn),
        approvedAt: stamp(d.approvedOn),
        issuedOn: d.issuedOn ?? null,
        issuedMethod: d.issuedOn ? 'email' : null,
        issuedNote: d.issuedOn ? 'Sent to the vendor contact' : null,
        acknowledgedOn: d.acknowledgedOn ?? null,
        acknowledgedNote: d.acknowledgedOn ? 'Confirmed by phone' : null,
        closedByName: null,
        closedAt: null,
        reason: null,
        overBudgetReason: null,
        overBudget: null,
        snapshot: null,
        top: false,
        updatedAt: stamp(d.issuedOn ?? d.approvedOn ?? d.submittedOn) ?? '2026-12-06T09:00:00.000Z',
        lines: d.lines.map((l) => {
          const il = l.indentLine && indent ? indent.lines[l.indentLine - 1] : undefined;
          return {
            id: this.id('pline'),
            description: l.description,
            unit: l.unit,
            quantity: quantity3(l.quantity),
            rate: rupees(l.rate),
            discountBp: l.discountBp,
            gstRateBp: l.gstRateBp,
            costCodeId: `std-${l.costCode}`,
            indentLineId: il?.id ?? null,
            remarks: null,
          };
        }),
        given:
          d.approvedOn !== undefined
            ? [
                {
                  step: 1,
                  userName: director.name,
                  roleName: 'Director',
                  note: null,
                  at: `${d.approvedOn}T11:00:00.000Z`,
                },
              ]
            : [],
        history: [],
        revisions: [],
      };
      if (d.submittedOn) {
        row.history.push({
          at: row.submittedAt!,
          userName: buyer.name,
          summary: 'Submitted for approval.',
        });
      }
      if (d.approvedOn) {
        row.history.push({ at: row.approvedAt!, userName: director.name, summary: 'Approved.' });
      }
      if (d.issuedOn) {
        row.history.push({
          at: stamp(d.issuedOn)!,
          userName: buyer.name,
          summary: `Sent to the vendor by email on ${d.issuedOn}.`,
        });
      }
      this.rows.push(row);
    });
    this.numbers.set(`${financialYear('2026-12-01')}`, submitted.length);
    for (const row of this.rows) {
      if (row.number === null) continue;
      row.snapshot = this.check(row);
      row.overBudget = row.snapshot.overBudget;
    }
    fakeIndents.orderedOf = (lineId) => this.orderedBy(lineId);
  }

  // ---- helpers -------------------------------------------------------------------------

  private me() {
    return fakeAuth.current?.user;
  }
  private grant(action: Parameters<typeof can>[2]) {
    const access = this.me()?.access;
    return access !== undefined && can(access, 'purchase_orders', action);
  }
  private mine(row: Row) {
    return row.createdById === this.me()?.id;
  }
  private mayWork(row: Row) {
    return this.grant('create') && (this.mine(row) || this.grant('edit'));
  }
  private touch(row: Row) {
    row.updatedAt = nextStamp();
  }
  /** Tests make an order look changed by someone else. */
  touchById(id: string) {
    this.touch(this.find(id));
  }
  private note(row: Row, summary: string) {
    row.history.push({ at: nextStamp(), userName: this.me()?.displayName ?? 'Test User', summary });
  }

  private find(id: string): Row {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw err(404, PO_ERROR_CODES.notFound, 'That purchase order was not found.');
    return row;
  }
  private needStatus(row: Row, statuses: PoStatus[], message: string) {
    if (!statuses.includes(row.status)) throw err(409, PO_ERROR_CODES.locked, message);
  }
  private needDraft(row: Row) {
    if (!this.mayWork(row)) {
      throw err(403, PO_ERROR_CODES.notYours, 'You may not change this purchase order.');
    }
    this.needStatus(row, ['draft'], 'Only a draft can be changed. Withdraw it first.');
  }
  private fresh(row: Row, expected: string) {
    if (row.updatedAt !== expected) {
      throw err(
        409,
        PO_ERROR_CODES.stale,
        'Someone else changed this purchase order after you opened it. Reload and try again.',
      );
    }
  }
  private needPurchase() {
    if (!this.grant('edit')) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
  }
  private needReason(reason: string) {
    if (!reason.trim()) throw err(400, 'VALIDATION', 'Give the reason.');
    return reason.trim();
  }

  private project(row: Row) {
    return fakeProjectMaster.projects.find((p) => p.id === row.projectId)!;
  }
  private vendorOf(row: Row) {
    return row.vendorId ? fakeParties.parties.find((p) => p.id === row.vendorId) : undefined;
  }
  private supplyOf(row: Row) {
    const v = this.vendorOf(row);
    return poSupplyType(
      { stateCode: v?.stateCode ?? null, gstin: v?.gstin ?? null },
      this.project(row).stateCode ?? COMPANY.stateCode,
    );
  }

  private lineMoney(l: LineRow, supply: SupplyType) {
    if (l.rate === null || l.gstRateBp === null) return null;
    return poLineMoney(l.quantity, l.rate, l.discountBp, l.gstRateBp, supply);
  }
  private totals(row: Row) {
    const supply = this.supplyOf(row).supply;
    const moneys = row.lines.flatMap((l) => {
      const m = this.lineMoney(l, supply);
      return m ? [m] : [];
    });
    return poTotals(moneys);
  }

  private orderedBy(lineId: string, except?: Row): string {
    let total = '0.000';
    for (const r of this.rows) {
      if (r === except || !LIVE.includes(r.status)) continue;
      for (const l of r.lines)
        if (l.indentLineId === lineId) total = addQuantities(total, l.quantity);
    }
    return total;
  }

  private ratesToday(): readonly number[] | null {
    return gstRatesOn(
      this.gstVersions.map((v) => ({
        effectiveFrom: v.effectiveFrom as never,
        ratesBp: v.ratesBp,
      })),
      today() as never,
    );
  }

  // ---- budget --------------------------------------------------------------------------

  private check(row: Row): Check {
    const supply = this.supplyOf(row).supply;
    const taxableOf = (r: Row) =>
      indentAmountsByCode(
        r.lines.map((l) => ({
          costCodeId: l.costCodeId,
          amount: this.lineMoney(l, supply)?.taxable ?? null,
        })),
      );
    const committed = new Map<string, Paise>();
    const add = (k: string, v: Paise) =>
      committed.set(k, ((committed.get(k) ?? ZERO) + v) as Paise);
    for (const other of this.rows) {
      if (other === row || other.projectId !== row.projectId) continue;
      if (!['submitted', 'approved', 'issued'].includes(other.status)) continue;
      for (const [k, v] of taxableOf(other)) add(k, v);
    }
    for (const ind of fakeIndents.rows) {
      if (ind.summary.projectId !== row.projectId) continue;
      if (ind.summary.status !== 'submitted' && ind.summary.status !== 'approved') continue;
      for (const l of ind.lines) {
        if (l.costCodeId === null) continue;
        add(l.costCodeId, indentOpenAmount(l.quantity, this.orderedBy(l.id, row), l.rate));
      }
    }
    const budget = new Map<string, Paise>();
    if (row.projectId === BASELINE_PROJECT) {
      for (const [code, r] of Object.entries(BUDGET_RUPEES)) budget.set(`std-${code}`, rupees(r));
    }
    return indentBudgetCheck(taxableOf(row), budget, committed, row.projectId === BASELINE_PROJECT);
  }

  private async budgetView(row: Row, check: Check): Promise<PoBudgetView> {
    const access = this.me()?.access;
    const visible = access !== undefined && can(access, 'estimates', 'view');
    const codes = new Map((await fakeIndents.codes(row.projectId)).map((c) => [c.id, c]));
    const str = (v: Paise) => (visible ? toPaiseString(v) : null);
    return {
      hasBaseline: check.hasBaseline,
      overBudget: check.overBudget,
      amountsVisible: visible,
      rows: check.rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: codes.get(r.costCodeId)?.code ?? null,
        name: codes.get(r.costCodeId)?.name ?? null,
        budget: str(r.budget),
        committed: str(r.committed),
        thisOrder: toPaiseString(r.thisIndent),
        remaining: str(r.remaining),
        status: r.status,
      })),
    };
  }

  // ---- views ---------------------------------------------------------------------------

  private summary(row: Row): PoSummary {
    const project = this.project(row);
    const t = this.totals(row);
    const vendor = this.vendorOf(row);
    const approver = row.status === 'submitted' ? ['Director'] : [];
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: project.code,
      projectName: project.name,
      number: row.number,
      revision: row.revision,
      status: row.status,
      vendorId: row.vendorId,
      vendorName: vendor?.tallyName ?? null,
      blockId: row.blockId,
      blockName: row.blockId ? row.blockId.replace(/^blk-/, '') : null,
      expectedDelivery: row.expectedDelivery,
      deliveryState: poDeliveryState(
        row.status,
        row.expectedDelivery as never,
        today() as never,
        fakeIndents.settings.poDueSoonDays,
      ),
      taxable: toPaiseString(t.taxable),
      tax: toPaiseString(t.tax),
      total: toPaiseString(t.total),
      lineCount: row.lines.length,
      overBudget: row.overBudget,
      poDate: row.poDate,
      createdById: row.createdById,
      createdByName: row.createdByName,
      createdAt: row.createdAt,
      submittedByName: row.submittedByName,
      submittedAt: row.submittedAt,
      approvedAt: row.approvedAt,
      issuedOn: row.issuedOn,
      issuedMethod: row.issuedMethod,
      acknowledgedOn: row.acknowledgedOn,
      closedByName: row.closedByName,
      closedAt: row.closedAt,
      reason: row.reason,
      nextRoleNames: approver,
      updatedAt: row.updatedAt,
    };
  }

  private async lineViews(row: Row): Promise<PoLineView[]> {
    const codes = new Map((await fakeIndents.codes(row.projectId)).map((c) => [c.id, c]));
    const supply = this.supplyOf(row).supply;
    return row.lines.map((l, i) => {
      const c = l.costCodeId ? codes.get(l.costCodeId) : undefined;
      const m = this.lineMoney(l, supply);
      let indentNumber: string | null = null;
      let indentLinePosition: number | null = null;
      if (l.indentLineId) {
        for (const ind of fakeIndents.rows) {
          const at = ind.lines.findIndex((x) => x.id === l.indentLineId);
          if (at >= 0) {
            indentNumber = ind.summary.number;
            indentLinePosition = at + 1;
          }
        }
      }
      return {
        id: l.id,
        position: i + 1,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        rate: l.rate === null ? null : toPaiseString(l.rate),
        discountBp: l.discountBp,
        gstRateBp: l.gstRateBp,
        taxable: m ? toPaiseString(m.taxable) : null,
        tax: m ? toPaiseString(m.tax) : null,
        total: m ? toPaiseString(m.total) : null,
        costCodeId: l.costCodeId,
        costCode: c?.code ?? null,
        costCodeName: c?.name ?? null,
        indentLineId: l.indentLineId,
        indentNumber,
        indentLinePosition,
        rfqAwardId: l.rfqAwardId ?? null,
        rfqNumber: l.rfqNumber ?? null,
        remarks: l.remarks,
      };
    });
  }

  private changeResult = async (row: Row): Promise<PoLineChangeResult> => ({
    lines: await this.lineViews(row),
    poUpdatedAt: row.updatedAt,
    total: this.summary(row).total ?? '0',
  });

  private async detailOf(row: Row): Promise<PoDetail> {
    const s = this.summary(row);
    const access = this.me()?.access;
    const t = this.totals(row);
    const supply = this.supplyOf(row);
    const vendor = this.vendorOf(row);
    const live = row.status === 'draft' || row.status === 'submitted' || !row.snapshot;
    const check = live ? this.check(row) : row.snapshot!;
    const codes = await fakeIndents.codes(row.projectId);
    const state = (costCodeId: string) => {
      const c = codes.find((x) => x.id === costCodeId);
      return c === undefined ? undefined : c.usable ? ('usable' as const) : ('not_usable' as const);
    };
    const rates = this.ratesToday();
    const submitProblems =
      row.status === 'draft'
        ? poSubmitProblems(
            {
              vendor: vendor
                ? {
                    isCreditor: vendor.isCreditor,
                    active: vendor.active,
                    merged: vendor.mergedIntoId !== null,
                  }
                : null,
              lines: row.lines.map((l, i) => {
                const il = l.indentLineId
                  ? fakeIndents.rows.flatMap((r) => r.lines).find((x) => x.id === l.indentLineId)
                  : undefined;
                return {
                  position: i + 1,
                  costCodeId: l.costCodeId,
                  quantity: l.quantity,
                  rate: l.rate,
                  gstRateBp: l.gstRateBp,
                  openOnIndent: il ? openQuantity(il.quantity, this.orderedBy(il.id, row)) : null,
                };
              }),
              expectedDelivery: row.expectedDelivery as never,
              today: today() as never,
              gstRatesBp: rates,
              total: t.total,
            },
            state,
          )
        : [];
    const mayApproveModule = this.grant('approve');
    // Q14: Purchase approves, and the maker never approves their own order.
    const maker = row.createdById !== null && row.createdById === this.me()?.id;
    const mayApprove =
      row.status === 'submitted' &&
      mayApproveModule &&
      !maker &&
      (!row.top || !!access?.allProjects);
    const approval: PoApprovalView | null =
      row.status === 'draft' ||
      row.poDate === null ||
      (row.status === 'cancelled' && !row.approvedAt)
        ? null
        : {
            amount: s.total ?? '0',
            routeAmount: row.top ? '100000000000' : (s.total ?? '0'),
            topApproverForBudget: row.top,
            date: row.poDate,
            mode: 'single',
            steps: [{ roleNames: ['Purchase'] }],
            given: row.given.map((g) => ({ ...g })),
            nextRoleNames: row.status === 'submitted' ? ['Purchase'] : [],
            mayApprove,
            mayDecide: mayApprove,
            refusal:
              row.status === 'submitted' && !mayApprove
                ? maker
                  ? 'You submitted this purchase order, so someone else must approve it.'
                  : row.top
                    ? 'This purchase order is over budget, so only the top approver may approve it.'
                    : 'You do not have the right to approve purchase orders.'
                : row.status === 'approved' || row.status === 'issued' || row.status === 'closed'
                  ? 'This purchase order is already approved.'
                  : null,
          };
    const open = row.status === 'approved' || row.status === 'issued';
    const purchase = this.grant('edit');
    const numbered = row.number !== null;
    const block = (v: typeof vendor) =>
      v
        ? {
            name: v.legalName,
            gstin: v.gstin,
            address: [v.address, v.city].filter(Boolean).join(', ') || null,
            stateCode: v.stateCode,
            phone: v.phone,
            email: v.email,
          }
        : null;
    const rule = fakeIndents.settings.poOverBudget;
    return {
      ...s,
      deliveryAddress: row.deliveryAddress,
      contactName: row.contactName,
      contactPhone: row.contactPhone,
      paymentTerms: row.paymentTerms,
      terms: row.terms,
      notes: row.notes,
      issuedNote: row.issuedNote,
      acknowledgedNote: row.acknowledgedNote,
      supply: supply.supply,
      placeOfSupply: this.project(row).stateCode ?? COMPANY.stateCode,
      vendorStateKnown: supply.vendorStateKnown,
      cgst: toPaiseString(t.cgst),
      sgst: toPaiseString(t.sgst),
      igst: toPaiseString(t.igst),
      vendor: block(vendor),
      company: COMPANY,
      lines: await this.lineViews(row),
      budget: await this.budgetView(row, check),
      budgetAtSubmit: row.snapshot ? await this.budgetView(row, row.snapshot) : null,
      overBudgetReason: row.overBudgetReason,
      overBudgetRule: rule,
      gstRatesBp: [...(rates ?? [])],
      submitProblems,
      approval,
      revisions: row.revisions.map((r) => ({ ...r })),
      history: row.history.map((h) => ({ ...h })),
      can: {
        edit: row.status === 'draft' && this.mayWork(row),
        submit: row.status === 'draft' && this.mayWork(row),
        withdraw:
          row.status === 'submitted' &&
          this.grant('create') &&
          (row.createdById === this.me()?.id || purchase) &&
          row.given.length === 0,
        delete:
          row.status === 'draft' &&
          !numbered &&
          this.grant('create') &&
          (this.mine(row) || this.grant('delete')),
        cancel:
          (row.status === 'draft' && numbered && this.mayWork(row)) ||
          (open && (purchase || this.grant('approve'))),
        issue: row.status === 'approved' && purchase,
        acknowledge: row.status === 'issued' && purchase,
        reschedule: open && purchase,
        revise: open && purchase,
        close: row.status === 'issued' && purchase,
        export: this.grant('export'),
      },
    };
  }

  // ---- orders --------------------------------------------------------------------------

  list = vi.fn(async (filter: PoListFilter = {}): Promise<PoSummary[]> => {
    const wanted = filter.projectId;
    return this.rows
      .map((r, i) => ({ r, i, s: this.summary(r) }))
      .filter(
        ({ s }) =>
          (!wanted || s.projectId === wanted || s.projectCode === wanted) &&
          (!filter.vendorId || s.vendorId === filter.vendorId) &&
          (!filter.status || s.status === filter.status) &&
          (!filter.overdue || s.deliveryState === 'overdue'),
      )
      .sort((a, b) => b.s.createdAt.localeCompare(a.s.createdAt) || b.i - a.i)
      .map(({ s }) => s);
  });

  get = vi.fn(async (id: string): Promise<PoDetail> => this.detailOf(this.find(id)));

  private async checkCodes(projectId: string, ids: (string | null | undefined)[]) {
    const codes = await fakeIndents.codes(projectId);
    for (const id of ids) {
      if (id && !codes.some((c) => c.id === id)) {
        throw err(400, 'VALIDATION', 'That cost code is not in this project.');
      }
    }
  }

  private lineFromInput(input: PoLineInput): LineRow {
    return {
      id: this.id('pline'),
      description: input.description,
      unit: input.unit,
      quantity: quantity3(input.quantity),
      rate: input.rate === null ? null : fromPaiseString(input.rate),
      discountBp: input.discountBp,
      gstRateBp: input.gstRateBp,
      costCodeId: input.costCodeId,
      indentLineId: null,
      remarks: input.remarks ?? null,
    };
  }

  private checkVendor(vendorId: string | null | undefined) {
    if (!vendorId) return;
    const v = fakeParties.parties.find((p) => p.id === vendorId);
    if (!v || !v.isCreditor || !v.active || v.mergedIntoId) {
      throw err(400, 'VALIDATION', 'Choose an active creditor as the vendor.');
    }
  }

  create = vi.fn(async (input: CreatePoRequest): Promise<PoSummary> => {
    const project = fakeProjectMaster.projects.find((p) => p.id === input.projectId);
    if (!project) throw err(404, 'PROJECT_NOT_FOUND', 'That project was not found.');
    if (project.status === 'completed') {
      throw err(409, PO_ERROR_CODES.createRefused, 'The project is completed.');
    }
    this.checkVendor(input.vendorId);
    await this.checkCodes(
      project.id,
      (input.lines ?? []).map((l) => l.costCodeId),
    );
    const blocks = input.blockId ? await fakeProjectMaster.listBlocks(project.id) : [];
    const block = blocks.find((b) => b.id === input.blockId);
    if (input.blockId && !block) throw err(400, 'VALIDATION', 'That block is not in this project.');
    const me = this.me();
    const stamp = nextStamp();
    const row: Row = {
      id: this.id('po'),
      projectId: project.id,
      number: null,
      revision: 0,
      status: 'draft',
      vendorId: input.vendorId ?? null,
      blockId: block?.id ?? null,
      expectedDelivery: input.expectedDelivery,
      deliveryAddress: input.deliveryAddress ?? null,
      contactName: input.contactName ?? null,
      contactPhone: input.contactPhone ?? null,
      paymentTerms: input.paymentTerms ?? null,
      terms: input.terms ?? fakeIndents.settings.poTerms,
      notes: input.notes ?? null,
      poDate: null,
      createdById: me?.id ?? null,
      createdByName: me?.displayName ?? 'Test User',
      createdAt: stamp,
      submittedByName: null,
      submittedAt: null,
      approvedAt: null,
      issuedOn: null,
      issuedMethod: null,
      issuedNote: null,
      acknowledgedOn: null,
      acknowledgedNote: null,
      closedByName: null,
      closedAt: null,
      reason: null,
      overBudgetReason: null,
      overBudget: null,
      snapshot: null,
      top: false,
      updatedAt: stamp,
      lines: (input.lines ?? []).map((l) => this.lineFromInput(l)),
      given: [],
      history: [],
      revisions: [],
    };
    this.rows.push(row);
    return this.summary(row);
  });

  update = vi.fn(async (id: string, input: UpdatePoRequest): Promise<PoSummary> => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    if (input.vendorId !== undefined) {
      this.checkVendor(input.vendorId);
      row.vendorId = input.vendorId;
    }
    if (input.blockId !== undefined) {
      const block =
        input.blockId === null
          ? undefined
          : (await fakeProjectMaster.listBlocks(row.projectId)).find((b) => b.id === input.blockId);
      if (input.blockId !== null && !block) {
        throw err(400, 'VALIDATION', 'That block is not in this project.');
      }
      row.blockId = block?.id ?? null;
    }
    if (input.expectedDelivery !== undefined) row.expectedDelivery = input.expectedDelivery;
    if (input.deliveryAddress !== undefined) row.deliveryAddress = input.deliveryAddress;
    if (input.contactName !== undefined) row.contactName = input.contactName;
    if (input.contactPhone !== undefined) row.contactPhone = input.contactPhone;
    if (input.paymentTerms !== undefined) row.paymentTerms = input.paymentTerms;
    if (input.terms !== undefined) row.terms = input.terms;
    if (input.notes !== undefined) row.notes = input.notes;
    this.touch(row);
    return this.summary(row);
  });

  addLines = vi.fn(async (id: string, input: AddPoLinesRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    await this.checkCodes(
      row.projectId,
      input.lines.map((l) => l.costCodeId),
    );
    row.lines.push(...input.lines.map((l) => this.lineFromInput(l)));
    this.touch(row);
    return this.changeResult(row);
  });

  addFromIndent = vi.fn(async (id: string, input: AddPoLinesFromIndentRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const indent = fakeIndents.rows.find((r) => r.summary.id === input.indentId);
    if (
      !indent ||
      indent.summary.projectId !== row.projectId ||
      indent.summary.status !== 'approved'
    ) {
      throw err(400, 'VALIDATION', 'Choose an approved indent of this project.');
    }
    const wanted = input.indentLineIds;
    const added: LineRow[] = [];
    for (const l of indent.lines) {
      if (wanted && !wanted.includes(l.id)) continue;
      const open = openQuantity(l.quantity, this.orderedBy(l.id));
      if (quantity3(open) === '0.000') continue;
      added.push({
        id: this.id('pline'),
        description: l.description,
        unit: l.unit,
        quantity: open,
        rate: l.rate,
        discountBp: 0,
        gstRateBp: input.gstRateBp ?? null,
        costCodeId: l.costCodeId,
        indentLineId: l.id,
        remarks: null,
      });
    }
    if (added.length === 0) {
      throw err(409, PO_ERROR_CODES.overOrdered, 'Nothing is open to order on those lines.');
    }
    row.lines.push(...added);
    this.touch(row);
    return this.changeResult(row);
  });

  updateLine = vi.fn(async (id: string, lineId: string, input: UpdatePoLineRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const line = row.lines.find((l) => l.id === lineId);
    if (!line) throw err(404, PO_ERROR_CODES.lineNotFound, 'That line was not found.');
    await this.checkCodes(row.projectId, [input.costCodeId]);
    if (input.costCodeId !== undefined) line.costCodeId = input.costCodeId;
    if (input.description !== undefined) line.description = input.description;
    if (input.unit !== undefined) line.unit = input.unit;
    if (input.quantity !== undefined) line.quantity = quantity3(input.quantity);
    if (input.rate !== undefined)
      line.rate = input.rate === null ? null : fromPaiseString(input.rate);
    if (input.discountBp !== undefined) line.discountBp = input.discountBp;
    if (input.gstRateBp !== undefined) line.gstRateBp = input.gstRateBp;
    if (input.remarks !== undefined) line.remarks = input.remarks;
    this.touch(row);
    return this.changeResult(row);
  });

  removeLine = vi.fn(async (id: string, lineId: string, expectedUpdatedAt: string) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, expectedUpdatedAt);
    if (!row.lines.some((l) => l.id === lineId)) {
      throw err(404, PO_ERROR_CODES.lineNotFound, 'That line was not found.');
    }
    row.lines = row.lines.filter((l) => l.id !== lineId);
    this.touch(row);
    return this.changeResult(row);
  });

  submit = vi.fn(
    async (
      id: string,
      expectedUpdatedAt: string,
      overBudgetReason?: string,
    ): Promise<PoSummary> => {
      const row = this.find(id);
      this.needDraft(row);
      this.fresh(row, expectedUpdatedAt);
      const detail = await this.detailOf(row);
      if (detail.submitProblems.length > 0) {
        throw err(
          409,
          PO_ERROR_CODES.submitRefused,
          'The purchase order cannot be submitted yet.',
          detail.submitProblems,
        );
      }
      const check = this.check(row);
      const rule = fakeIndents.settings.poOverBudget;
      if (check.overBudget && rule === 'block') {
        throw err(
          409,
          PO_ERROR_CODES.submitRefused,
          'This purchase order is over budget and cannot be submitted until the budget allows it.',
        );
      }
      if (check.overBudget && !overBudgetReason?.trim()) {
        throw err(400, 'VALIDATION', 'Give the reason this purchase order is over budget.');
      }
      const now = today();
      if (row.number === null) {
        const fy = financialYear(now);
        const n = (this.numbers.get(fy) ?? 0) + 1;
        this.numbers.set(fy, n);
        row.number = `PO/${fy}/${String(n).padStart(4, '0')}`;
      }
      row.status = 'submitted';
      row.poDate = now;
      row.submittedByName = this.me()?.displayName ?? 'Test User';
      row.submittedAt = nextStamp();
      row.overBudget = check.overBudget;
      row.reason = null;
      row.overBudgetReason = check.overBudget ? overBudgetReason!.trim() : null;
      row.snapshot = check;
      row.top = check.overBudget && rule === 'top_approver';
      row.given = [];
      this.note(row, 'Submitted for approval.');
      this.touch(row);
      return this.summary(row);
    },
  );

  private backToDraft(row: Row) {
    row.status = 'draft';
    row.submittedByName = null;
    row.submittedAt = null;
    row.overBudget = null;
    row.given = [];
  }

  withdraw = vi.fn(async (id: string, expectedUpdatedAt: string): Promise<PoSummary> => {
    const row = this.find(id);
    this.needStatus(row, ['submitted'], 'This purchase order is not waiting for approval.');
    this.fresh(row, expectedUpdatedAt);
    this.backToDraft(row);
    this.note(row, 'Withdrawn.');
    this.touch(row);
    return this.summary(row);
  });

  private needApprover(row: Row, verb: string) {
    const access = this.me()?.access;
    if (!access || !this.grant('approve') || (row.top && !access.allProjects)) {
      throw err(403, PO_ERROR_CODES.approveRefused, `You may not ${verb} this purchase order.`);
    }
  }

  approve = vi.fn(
    async (id: string, expectedUpdatedAt: string, note?: string): Promise<PoSummary> => {
      const row = this.find(id);
      this.needStatus(row, ['submitted'], 'This purchase order is not waiting for approval.');
      this.fresh(row, expectedUpdatedAt);
      this.needApprover(row, 'approve');
      const stamp = nextStamp();
      row.given.push({
        step: 1,
        userName: this.me()?.displayName ?? 'Test User',
        roleName: 'Director',
        note: note?.trim() || null,
        at: stamp,
      });
      row.status = 'approved';
      row.approvedAt = stamp;
      this.note(row, 'Approved.');
      this.touch(row);
      return this.summary(row);
    },
  );

  returnToDraft = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary> => {
      const row = this.find(id);
      this.needStatus(row, ['submitted'], 'This purchase order is not waiting for approval.');
      this.fresh(row, expectedUpdatedAt);
      this.needApprover(row, 'return');
      const text = this.needReason(reason);
      this.backToDraft(row);
      row.reason = text;
      this.note(row, `Returned to draft: ${text}`);
      this.touch(row);
      return this.summary(row);
    },
  );

  reject = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary> => {
      const row = this.find(id);
      this.needStatus(row, ['submitted'], 'This purchase order is not waiting for approval.');
      this.fresh(row, expectedUpdatedAt);
      this.needApprover(row, 'reject');
      const text = this.needReason(reason);
      row.status = 'rejected';
      row.reason = text;
      row.closedByName = this.me()?.displayName ?? 'Test User';
      row.closedAt = nextStamp();
      this.note(row, `Rejected: ${text}`);
      this.touch(row);
      return this.summary(row);
    },
  );

  issue = vi.fn(async (id: string, input: IssuePoRequest): Promise<PoSummary> => {
    const row = this.find(id);
    this.needStatus(row, ['approved'], 'Only an approved purchase order can be sent.');
    this.fresh(row, input.expectedUpdatedAt);
    this.needPurchase();
    row.status = 'issued';
    row.issuedOn = input.issuedOn;
    row.issuedMethod = input.method;
    row.issuedNote = input.note?.trim() || null;
    this.note(row, `Sent to the vendor (${input.method}) on ${input.issuedOn}.`);
    this.touch(row);
    return this.summary(row);
  });

  acknowledge = vi.fn(async (id: string, input: AcknowledgePoRequest): Promise<PoSummary> => {
    const row = this.find(id);
    this.needStatus(row, ['issued'], 'Only a sent purchase order can be accepted.');
    this.fresh(row, input.expectedUpdatedAt);
    this.needPurchase();
    row.acknowledgedOn = input.acknowledgedOn;
    row.acknowledgedNote = input.note?.trim() || null;
    this.note(row, `Vendor accepted on ${input.acknowledgedOn}.`);
    this.touch(row);
    return this.summary(row);
  });

  reschedule = vi.fn(async (id: string, input: ReschedulePoRequest): Promise<PoSummary> => {
    const row = this.find(id);
    this.needStatus(row, ['approved', 'issued'], 'The delivery date of this order cannot change.');
    this.fresh(row, input.expectedUpdatedAt);
    this.needPurchase();
    const text = this.needReason(input.reason);
    row.expectedDelivery = input.expectedDelivery;
    this.note(row, `Delivery date moved to ${input.expectedDelivery}: ${text}`);
    this.touch(row);
    return this.summary(row);
  });

  revise = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary> => {
      const row = this.find(id);
      this.needStatus(
        row,
        ['approved', 'issued'],
        'Only an approved or sent order can be revised.',
      );
      this.fresh(row, expectedUpdatedAt);
      this.needPurchase();
      const text = this.needReason(reason);
      row.revisions.push({
        revision: row.revision,
        total: this.summary(row).total,
        reason: text,
        createdByName: this.me()?.displayName ?? 'Test User',
        createdAt: nextStamp(),
      });
      row.revision += 1;
      this.backToDraft(row);
      row.approvedAt = null;
      row.issuedOn = null;
      row.issuedMethod = null;
      row.issuedNote = null;
      row.acknowledgedOn = null;
      row.acknowledgedNote = null;
      row.snapshot = null;
      this.note(row, `Revision ${row.revision} started: ${text}`);
      this.touch(row);
      return this.summary(row);
    },
  );

  close = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary> => {
      const row = this.find(id);
      this.needStatus(row, ['issued'], 'Only a sent purchase order can be closed.');
      this.fresh(row, expectedUpdatedAt);
      this.needPurchase();
      const text = this.needReason(reason);
      row.status = 'closed';
      row.reason = text;
      row.closedByName = this.me()?.displayName ?? 'Test User';
      row.closedAt = nextStamp();
      this.note(row, `Closed: ${text}`);
      this.touch(row);
      return this.summary(row);
    },
  );

  cancel = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary> => {
      const row = this.find(id);
      const detail = await this.detailOf(row);
      if (!detail.can.cancel) {
        throw err(409, PO_ERROR_CODES.locked, 'This purchase order cannot be cancelled.');
      }
      this.fresh(row, expectedUpdatedAt);
      const text = this.needReason(reason);
      row.status = 'cancelled';
      row.reason = text;
      row.closedByName = this.me()?.displayName ?? 'Test User';
      row.closedAt = nextStamp();
      this.note(row, `Cancelled: ${text}`);
      this.touch(row);
      return this.summary(row);
    },
  );

  remove = vi.fn(async (id: string, expectedUpdatedAt: string) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, expectedUpdatedAt);
    if (row.number !== null) {
      throw err(
        409,
        PO_ERROR_CODES.locked,
        'A numbered purchase order cannot be deleted; cancel it.',
      );
    }
    this.rows = this.rows.filter((r) => r !== row);
  });

  exportCsv = vi.fn(async (filter?: PoListFilter) => {
    await this.exported(filter);
  });

  /** Awarded RFQ lines tests can order from: vendor id -> awards (Phase 11 data). */
  awards: { vendorId: string; projectId: string; award: OrderableAwardView }[] = [];

  orderableAwards = vi.fn(async (id: string): Promise<OrderableAwardView[]> => {
    const row = this.find(id);
    const used = new Set(this.rows.flatMap((r) => r.lines.map((l) => l.rfqAwardId)));
    return this.awards
      .filter((a) => a.vendorId === row.vendorId && a.projectId === row.projectId)
      .filter((a) => !used.has(a.award.id))
      .map((a) => a.award);
  });

  addFromAwards = vi.fn(async (id: string, input: AddPoLinesFromAwardsRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const open = await this.orderableAwards(id);
    const picked = open.filter((a) => input.awardIds.includes(a.id));
    if (picked.length === 0) {
      throw err(409, PO_ERROR_CODES.overOrdered, 'Nothing is open to order on those lines.');
    }
    for (const a of picked) {
      row.lines.push({
        id: this.id('pline'),
        description: a.description,
        unit: a.unit,
        quantity: a.open,
        rate: fromPaiseString(a.rate),
        discountBp: a.discountBp,
        gstRateBp: a.gstRateBp,
        costCodeId: null,
        indentLineId: null,
        rfqAwardId: a.id,
        rfqNumber: a.rfqNumber,
        remarks: null,
      });
    }
    this.touch(row);
    return this.changeResult(row);
  });

  orderableIndents = vi.fn(async (projectId: string): Promise<OrderableIndentView[]> => {
    const out: OrderableIndentView[] = [];
    for (const ind of fakeIndents.rows) {
      if (ind.summary.status !== 'approved') continue;
      if (ind.summary.projectId !== projectId && ind.summary.projectCode !== projectId) continue;
      const views = (await fakeIndents.get(ind.summary.id)).lines;
      const lines = views
        .map((v) => {
          const ordered = this.orderedBy(v.id);
          return { v, ordered, open: openQuantity(v.quantity, ordered) };
        })
        .filter(({ v, open }) => quantityExceeds(open, '0.000') && v.id !== '')
        .map(({ v, ordered, open }) => ({
          id: v.id,
          position: v.position,
          description: v.description,
          unit: v.unit,
          quantity: v.quantity,
          ordered,
          open,
          rate: v.rate,
          costCodeId: v.costCodeId,
          costCode: v.costCode,
        }));
      if (lines.length > 0) {
        out.push({
          id: ind.summary.id,
          number: ind.summary.number ?? '',
          requiredBy: ind.summary.requiredBy,
          lines,
        });
      }
    }
    return out;
  });

  // ---- GST rates -----------------------------------------------------------------------

  private gstViews(): GstRateVersionView[] {
    const now = today();
    const current = this.gstVersions
      .filter((v) => v.effectiveFrom <= now)
      .reduce<string | null>(
        (best, v) => (best === null || v.effectiveFrom > best ? v.effectiveFrom : best),
        null,
      );
    return [...this.gstVersions]
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
      .map((v) => ({
        ...v,
        ratesBp: [...v.ratesBp],
        current: v.effectiveFrom === current,
        future: v.effectiveFrom > now,
      }));
  }
  private needSettings(action: 'view' | 'edit') {
    const access = this.me()?.access;
    if (!access || !can(access, 'settings', action)) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
  }

  listGstRates = vi.fn(async () => {
    this.needSettings('view');
    return this.gstViews();
  });

  addGstRates = vi.fn(async (input: CreateGstRateVersionRequest) => {
    this.needSettings('edit');
    if (input.effectiveFrom < today()) {
      throw err(400, 'VALIDATION', 'The list must start today or later.');
    }
    if (this.gstVersions.some((v) => v.effectiveFrom === input.effectiveFrom)) {
      throw err(409, 'GST_RATES_EXIST', 'There is already a list starting on that date.');
    }
    const problems = gstRateListProblems(input.ratesBp);
    if (problems.length > 0) throw err(400, 'VALIDATION', 'Check the rates.', problems);
    this.gstVersions.push({
      id: this.id('gst'),
      effectiveFrom: input.effectiveFrom,
      ratesBp: [...input.ratesBp].sort((a, b) => a - b),
      note: input.note?.trim() || null,
      createdByName: this.me()?.displayName ?? 'Test User',
      createdAt: nextStamp(),
    });
    return this.gstViews();
  });

  deleteGstRates = vi.fn(async (id: string) => {
    this.needSettings('edit');
    const v = this.gstVersions.find((x) => x.id === id);
    if (!v) throw err(404, 'GST_RATES_NOT_FOUND', 'That list was not found.');
    if (v.effectiveFrom <= today()) {
      throw err(409, 'GST_RATES_STARTED', 'A list that has started cannot be deleted.');
    }
    this.gstVersions = this.gstVersions.filter((x) => x !== v);
    return this.gstViews();
  });
}

export let fakePurchaseOrders = new FakePurchaseOrders();

/** Call after resetFakeIndents (the orders read the indents' lines and settings). */
export function resetFakePurchaseOrders(): void {
  fakePurchaseOrders = new FakePurchaseOrders();
  setPurchaseOrdersClient(fakePurchaseOrders);
}
