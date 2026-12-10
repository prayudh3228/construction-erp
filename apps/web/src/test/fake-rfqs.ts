import {
  type AddRfqLinesRequest,
  type AddRfqVendorsRequest,
  type AwardRfqRequest,
  type ComparisonView,
  type CreateQuotationRequest,
  type CreateRfqRequest,
  type Paise,
  type QuotationView,
  RFQ_ERROR_CODES,
  type RfqAvailableLine,
  type RfqDetail,
  type RfqReasonRequest,
  type RfqSummary,
  type RfqVendorOption,
  type UpdateQuotationRequest,
  type UpdateRfqRequest,
  awardProblems,
  can,
  compareQuotes,
  quoteCosts,
  rfqGstCounts,
  rfqSendProblems,
} from '@erp/shared';
import { DEMO_PARTIES } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import {
  type RfqListFilter,
  type RfqsClient,
  type QuotationInput,
  setRfqsClient,
} from '@/data/rfqs';
import { fakeAuth } from './fake-auth';
import { fakeIndents } from './fake-indents';
import { P_ACTIVE, fakeProjectMaster } from './fake-project-master';

const err = (status: number, code: string, message: string, details: string[] = []) =>
  new ApiRequestError(status, code, message, details);

/** The fake "today" (quotes valid until before it have expired). */
export const FAKE_RFQ_TODAY = '2026-12-10';

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-12-10T05:00:00.000Z') + ++tick * 1000).toISOString();

/** Approved indent lines of the active project the fake offers for RFQs. */
const POOL: RfqAvailableLine[] = [
  {
    indentLineId: 'il-1',
    indentId: 'indent-1',
    indentNumber: 'IND/PRJ-001/2026-27/0006',
    position: 1,
    description: 'AAC blocks 600 x 200 x 150',
    unit: 'cum',
    quantity: '30.000',
    costCode: '04.01',
    estimatedRate: '420000',
    requiredBy: '2026-12-22',
  },
  {
    indentLineId: 'il-2',
    indentId: 'indent-1',
    indentNumber: 'IND/PRJ-001/2026-27/0006',
    position: 2,
    description: 'Block jointing mortar, 40 kg',
    unit: 'bags',
    quantity: '120.000',
    costCode: '04.01',
    estimatedRate: '42000',
    requiredBy: '2026-12-22',
  },
  {
    indentLineId: 'il-3',
    indentId: 'indent-1',
    indentNumber: 'IND/PRJ-001/2026-27/0006',
    position: 3,
    description: 'Gypsum plaster, 25 kg',
    unit: 'bags',
    quantity: '200.000',
    costCode: '04.02',
    estimatedRate: '38000',
    requiredBy: '2026-12-22',
  },
];

export const FAKE_VENDORS: RfqVendorOption[] = DEMO_PARTIES.filter(
  (p) => p.isCreditor && !p.inactiveReason,
).map((p, i) => ({
  id: `party-${i + 1}`,
  tallyName: p.tallyName,
  legalName: p.legalName,
  city: p.city ?? null,
  gstin: null,
}));

interface Line {
  id: string;
  position: number;
  pool: RfqAvailableLine;
}
interface Vendor {
  id: string;
  party: RfqVendorOption;
}
interface Quote {
  id: string;
  rfqVendorId: string;
  input: QuotationInput;
  enteredByName: string;
  updatedAt: string;
}
interface Award {
  at: string;
  byName: string;
  note: string | null;
  gstCounts: boolean;
  lines: { rfqLineId: string; quotationId: string; reason: string | null }[];
}
interface Row {
  id: string;
  projectId: string;
  number: string | null;
  title: string;
  status: RfqSummary['status'];
  dueDate: string;
  terms: string | null;
  rfqDate: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  sentByName: string | null;
  sentAt: string | null;
  closedByName: string | null;
  closedAt: string | null;
  reason: string | null;
  lines: Line[];
  vendors: Vendor[];
  quotes: Quote[];
  award: Award | null;
}

/** In-memory RFQs that follow the API's rules closely enough for the screens. */
export class FakeRfqs implements RfqsClient {
  rows: Row[] = [];
  exported = vi.fn(async (_filter?: RfqListFilter) => {});
  comparisonExported = vi.fn(async (_id: string, _name: string) => {});
  private seq = 0;
  private numbers = 0;

  private me() {
    return fakeAuth.current?.user;
  }

  private need(action: 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export') {
    const access = this.me()?.access;
    if (!access || !can(access, 'rfqs', action)) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
    return access;
  }

  private id(prefix: string) {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  private find(id: string): Row {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw err(404, RFQ_ERROR_CODES.notFound, 'There is no such RFQ.');
    return row;
  }

  private fresh(row: Row, expectedUpdatedAt: string, states: Row['status'][]) {
    if (!states.includes(row.status)) {
      throw err(409, RFQ_ERROR_CODES.locked, 'This RFQ cannot change now.');
    }
    if (row.updatedAt !== expectedUpdatedAt) {
      throw err(
        409,
        RFQ_ERROR_CODES.stale,
        'Someone else changed this RFQ after you opened it. Reload and try again.',
      );
    }
  }

  private touch(row: Row): RfqSummary {
    row.updatedAt = nextStamp();
    return this.summary(row);
  }

  private project(id: string) {
    return fakeProjectMaster.projects.find((p) => p.id === id);
  }

  private taken(): Set<string> {
    const out = new Set<string>();
    for (const r of this.rows) {
      for (const l of r.lines) {
        if (
          r.status === 'draft' ||
          r.status === 'sent' ||
          (r.status === 'awarded' && r.award?.lines.some((a) => a.rfqLineId === l.id))
        ) {
          out.add(l.pool.indentLineId);
        }
      }
    }
    return out;
  }

  private gstCounts(row: Row): boolean {
    if (row.award) return row.award.gstCounts;
    const type = this.project(row.projectId)?.type ?? 'contract';
    return rfqGstCounts(fakeIndents.settings.rfqGstInLandedCost, type);
  }

  private costs(row: Row, q: Quote, gst: boolean) {
    return quoteCosts(
      row.lines
        .map((l) => ({ l, ql: q.input.lines.find((x) => x.rfqLineId === l.id) }))
        .filter((x) => x.ql)
        .map(({ l, ql }) => ({
          key: l.id,
          quantity: l.pool.quantity,
          rate: BigInt(ql!.rate) as Paise,
          discountBp: ql!.discountBp,
          gstRateBp: ql!.gstRateBp,
        })),
      (BigInt(q.input.freight) + BigInt(q.input.otherCharges)) as Paise,
      gst,
    );
  }

  private compare(row: Row) {
    const gst = this.gstCounts(row);
    const date = row.award ? row.award.at.slice(0, 10) : FAKE_RFQ_TODAY;
    const costs = new Map(row.quotes.map((q) => [q.id, this.costs(row, q, gst)]));
    const comparison = compareQuotes(
      row.lines.map((l) => l.id),
      row.quotes.map((q) => ({
        quotationId: q.id,
        valid: q.input.validUntil >= date,
        costs: costs.get(q.id)!,
      })),
    );
    return { gst, date, costs, comparison };
  }

  summary(row: Row): RfqSummary {
    const project = this.project(row.projectId);
    const { costs } = this.compare(row);
    const awardedTotal = row.award
      ? row.award.lines
          .reduce((s, a) => {
            const c = costs.get(a.quotationId)!.lines.find((x) => x.key === a.rfqLineId)!;
            return s + c.landed;
          }, 0n)
          .toString()
      : null;
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: project?.code ?? '?',
      projectName: project?.name ?? '?',
      number: row.number,
      title: row.title,
      status: row.status,
      dueDate: row.dueDate,
      rfqDate: row.rfqDate,
      lineCount: row.lines.length,
      vendorCount: row.vendors.length,
      quoteCount: row.quotes.length,
      awardedTotal: row.status === 'awarded' ? awardedTotal : null,
      createdByName: row.createdByName,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private detail(row: Row): RfqDetail {
    const access = this.me()?.access;
    const has = (a: 'create' | 'edit' | 'approve' | 'delete' | 'export') =>
      !!access && can(access, 'rfqs', a);
    const { gst, date, costs, comparison } = this.compare(row);
    const name = (quotationId: string) =>
      row.vendors.find((v) => v.id === row.quotes.find((q) => q.id === quotationId)?.rfqVendorId)
        ?.party.tallyName ?? '';
    const quotations: QuotationView[] = row.quotes.map((q) => {
      const c = costs.get(q.id)!;
      const vendor = row.vendors.find((v) => v.id === q.rfqVendorId)!;
      return {
        id: q.id,
        rfqVendorId: q.rfqVendorId,
        partyId: vendor.party.id,
        vendorName: vendor.party.tallyName,
        vendorRef: q.input.vendorRef ?? null,
        quoteDate: q.input.quoteDate,
        validUntil: q.input.validUntil,
        valid: q.input.validUntil >= date,
        freight: q.input.freight,
        otherCharges: q.input.otherCharges,
        deliveryDays: q.input.deliveryDays ?? null,
        paymentTerms: q.input.paymentTerms ?? null,
        remarks: q.input.remarks ?? null,
        lines: c.lines.map((l) => {
          const ql = q.input.lines.find((x) => x.rfqLineId === l.key)!;
          return {
            id: `${q.id}:${l.key}`,
            rfqLineId: l.key,
            rate: ql.rate,
            discountBp: ql.discountBp,
            gstRateBp: ql.gstRateBp,
            gross: l.gross.toString(),
            discount: l.discount.toString(),
            net: l.net.toString(),
            chargesShare: l.chargesShare.toString(),
            gst: l.gst.toString(),
            landed: l.landed.toString(),
            landedPerUnit: l.landedPerUnit.toString(),
          };
        }),
        net: c.net.toString(),
        gst: c.gst.toString(),
        landed: c.landed.toString(),
        invoice: c.invoice.toString(),
        enteredByName: q.enteredByName,
        updatedAt: q.updatedAt,
      };
    });
    const view: ComparisonView = {
      date,
      gstCounts: gst,
      minQuotes: fakeIndents.settings.rfqMinQuotes,
      validQuotes: row.quotes.filter((q) => q.input.validUntil >= date).length,
      lines: comparison.lines.map((l) => ({
        rfqLineId: l.key,
        lowestLanded: l.lowestLanded?.toString() ?? null,
        entries: l.entries.map((e) => ({
          quotationId: e.quotationId,
          vendorName: name(e.quotationId),
          valid: e.valid,
          rank: e.rank,
          lowest: e.lowest,
          rate:
            row.quotes
              .find((q) => q.id === e.quotationId)
              ?.input.lines.find((x) => x.rfqLineId === l.key)?.rate ?? '0',
          landed: e.cost.landed.toString(),
          landedPerUnit: e.cost.landedPerUnit.toString(),
        })),
      })),
      vendors: comparison.vendors.map((v) => ({
        quotationId: v.quotationId,
        vendorName: name(v.quotationId),
        valid: v.valid,
        complete: v.complete,
        landed: v.landed.toString(),
        rank: v.rank,
      })),
    };
    const draft = row.status === 'draft';
    const sent = row.status === 'sent';
    return {
      ...this.summary(row),
      terms: row.terms,
      sentByName: row.sentByName,
      sentAt: row.sentAt,
      closedByName: row.closedByName,
      closedAt: row.closedAt,
      reason: row.reason,
      lines: row.lines.map((l) => ({
        id: l.id,
        position: l.position,
        indentId: l.pool.indentId,
        indentNumber: l.pool.indentNumber,
        indentLineId: l.pool.indentLineId,
        description: l.pool.description,
        unit: l.pool.unit,
        quantity: l.pool.quantity,
        costCodeId: null,
        costCode: l.pool.costCode,
        costCodeName: null,
        estimatedRate: l.pool.estimatedRate,
        estimatedAmount: null,
      })),
      vendors: row.vendors.map((v) => ({
        id: v.id,
        partyId: v.party.id,
        name: v.party.tallyName,
        legalName: v.party.legalName,
        city: v.party.city,
        gstin: v.party.gstin,
        quotationId: row.quotes.find((q) => q.rfqVendorId === v.id)?.id ?? null,
      })),
      quotations,
      comparison: draft ? null : view,
      award: row.award
        ? {
            awardedByName: row.award.byName,
            awardedAt: row.award.at,
            note: row.award.note,
            gstCounts: row.award.gstCounts,
            total: this.summary(row).awardedTotal ?? '0',
            lines: row.award.lines.map((a) => {
              const c = costs.get(a.quotationId)!.lines.find((x) => x.key === a.rfqLineId)!;
              const entry = view.lines
                .find((l) => l.rfqLineId === a.rfqLineId)!
                .entries.find((e) => e.quotationId === a.quotationId)!;
              return {
                rfqLineId: a.rfqLineId,
                quotationId: a.quotationId,
                vendorName: name(a.quotationId),
                rate: entry.rate,
                landed: c.landed.toString(),
                lowest: entry.lowest,
                reason: a.reason,
              };
            }),
          }
        : null,
      sendProblems: draft
        ? rfqSendProblems({
            lines: row.lines.length,
            vendors: row.vendors.length,
            dueDate: row.dueDate,
            today: FAKE_RFQ_TODAY,
          })
        : [],
      can: {
        edit: (draft || sent) && has('create'),
        send: draft && has('create'),
        delete: draft && has('delete'),
        addVendors: (draft || sent) && has('create'),
        enterQuotes: sent && has('edit'),
        award: sent && row.quotes.length > 0 && has('approve'),
        awardAboveLowest: !!access && can(access, 'rfq_award_exceptions', 'approve'),
        revokeAward: row.status === 'awarded' && has('approve'),
        cancel: sent && has('edit'),
        export: has('export'),
      },
    };
  }

  // ---- seeding for tests ---------------------------------------------------------------------

  /** A row as the API would hold it (tests then change it through the client). */
  seed(
    over: Partial<Omit<Row, 'lines' | 'vendors'>> & { lines?: string[]; vendors?: string[] } = {},
  ): Row {
    const { lines = ['il-1', 'il-2'], vendors = [], ...rest } = over;
    const at = nextStamp();
    const row: Row = {
      id: this.id('rfq'),
      projectId: P_ACTIVE,
      number: null,
      title: 'Blocks and mortar, block A1',
      status: 'draft',
      dueDate: '2026-12-15',
      terms: null,
      rfqDate: null,
      createdByName: 'Demo Purchase',
      createdAt: at,
      updatedAt: at,
      sentByName: null,
      sentAt: null,
      closedByName: null,
      closedAt: null,
      reason: null,
      lines: lines.map((id, i) => ({
        id: this.id('line'),
        position: i + 1,
        pool: POOL.find((p) => p.indentLineId === id)!,
      })),
      vendors: vendors.map((name) => ({
        id: this.id('vendor'),
        party: FAKE_VENDORS.find((v) => v.tallyName === name)!,
      })),
      quotes: [],
      award: null,
      ...rest,
    };
    if (row.status !== 'draft' && !row.number) {
      this.numbers += 1;
      row.number = `RFQ/2026-27/${String(this.numbers).padStart(4, '0')}`;
      row.rfqDate = '2026-12-08';
      row.sentAt = at;
      row.sentByName = 'Demo Purchase';
    }
    this.rows.unshift(row);
    return row;
  }

  /** Add a quote straight to a seeded row: rates in paise per RFQ line, in order. */
  seedQuote(
    row: Row,
    vendorName: string,
    rates: (string | null)[],
    extra: Partial<QuotationInput> = {},
  ): Quote {
    const vendor = row.vendors.find((v) => v.party.tallyName === vendorName)!;
    const q: Quote = {
      id: this.id('quote'),
      rfqVendorId: vendor.id,
      enteredByName: 'Demo Purchase',
      updatedAt: nextStamp(),
      input: {
        vendorRef: null,
        quoteDate: '2026-12-09',
        validUntil: '2026-12-31',
        freight: '0',
        otherCharges: '0',
        deliveryDays: null,
        paymentTerms: null,
        remarks: null,
        lines: rates.flatMap((rate, i) =>
          rate === null
            ? []
            : [{ rfqLineId: row.lines[i]!.id, rate, discountBp: 0, gstRateBp: 1800 }],
        ),
        ...extra,
      },
    };
    row.quotes.push(q);
    return q;
  }

  // ---- client ----------------------------------------------------------------------------------

  list = vi.fn(async (filter: RfqListFilter = {}) => {
    this.need('view');
    return this.rows
      .filter((r) => !filter.projectId || r.projectId === filter.projectId)
      .filter((r) => !filter.status || r.status === filter.status)
      .map((r) => this.summary(r));
  });

  get = vi.fn(async (id: string) => {
    this.need('view');
    return this.detail(this.find(id));
  });

  availableLines = vi.fn(async (projectId: string) => {
    this.need('view');
    const taken = this.taken();
    return projectId === P_ACTIVE ? POOL.filter((p) => !taken.has(p.indentLineId)) : [];
  });

  vendorOptions = vi.fn(async () => {
    this.need('view');
    return FAKE_VENDORS;
  });

  create = vi.fn(async (input: CreateRfqRequest) => {
    this.need('create');
    const taken = this.taken();
    if ((input.indentLineIds ?? []).some((id) => taken.has(id))) {
      throw err(409, RFQ_ERROR_CODES.lineTaken, 'Some lines are already on another RFQ.');
    }
    const row = this.seed({
      projectId: input.projectId,
      title: input.title,
      dueDate: input.dueDate,
      terms: input.terms ?? null,
      createdByName: this.me()?.displayName ?? 'Test User',
      lines: input.indentLineIds ?? [],
      vendors: (input.partyIds ?? []).map((id) => FAKE_VENDORS.find((v) => v.id === id)!.tallyName),
    });
    return this.summary(row);
  });

  update = vi.fn(async (id: string, input: UpdateRfqRequest) => {
    this.need('create');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['draft', 'sent']);
    if (input.title !== undefined) row.title = input.title;
    if (input.dueDate !== undefined) row.dueDate = input.dueDate;
    if (input.terms !== undefined) row.terms = input.terms;
    return this.touch(row);
  });

  addLines = vi.fn(async (id: string, input: AddRfqLinesRequest) => {
    this.need('create');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['draft']);
    for (const lineId of input.indentLineIds) {
      row.lines.push({
        id: this.id('line'),
        position: row.lines.length + 1,
        pool: POOL.find((p) => p.indentLineId === lineId)!,
      });
    }
    return this.touch(row);
  });

  removeLine = vi.fn(async (id: string, lineId: string, expectedUpdatedAt: string) => {
    this.need('create');
    const row = this.find(id);
    this.fresh(row, expectedUpdatedAt, ['draft']);
    row.lines = row.lines.filter((l) => l.id !== lineId).map((l, i) => ({ ...l, position: i + 1 }));
    return this.touch(row);
  });

  addVendors = vi.fn(async (id: string, input: AddRfqVendorsRequest) => {
    this.need('create');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['draft', 'sent']);
    for (const partyId of input.partyIds) {
      row.vendors.push({
        id: this.id('vendor'),
        party: FAKE_VENDORS.find((v) => v.id === partyId)!,
      });
    }
    return this.touch(row);
  });

  removeVendor = vi.fn(async (id: string, vendorId: string, expectedUpdatedAt: string) => {
    this.need('create');
    const row = this.find(id);
    this.fresh(row, expectedUpdatedAt, ['draft', 'sent']);
    if (row.quotes.some((q) => q.rfqVendorId === vendorId)) {
      throw err(
        409,
        RFQ_ERROR_CODES.vendorRefused,
        'This vendor has a quote entered. Delete the quote first.',
      );
    }
    row.vendors = row.vendors.filter((v) => v.id !== vendorId);
    return this.touch(row);
  });

  send = vi.fn(async (id: string, expectedUpdatedAt: string) => {
    this.need('create');
    const row = this.find(id);
    this.fresh(row, expectedUpdatedAt, ['draft']);
    const problems = rfqSendProblems({
      lines: row.lines.length,
      vendors: row.vendors.length,
      dueDate: row.dueDate,
      today: FAKE_RFQ_TODAY,
    });
    if (problems.length) {
      throw err(409, RFQ_ERROR_CODES.sendRefused, 'This RFQ cannot be sent yet.', problems);
    }
    this.numbers += 1;
    row.status = 'sent';
    row.number = `RFQ/2026-27/${String(this.numbers).padStart(4, '0')}`;
    row.rfqDate = FAKE_RFQ_TODAY;
    row.sentAt = nextStamp();
    row.sentByName = this.me()?.displayName ?? 'Test User';
    return this.touch(row);
  });

  createQuotation = vi.fn(async (id: string, input: CreateQuotationRequest) => {
    this.need('edit');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['sent']);
    if (row.quotes.some((q) => q.rfqVendorId === input.rfqVendorId)) {
      throw err(409, RFQ_ERROR_CODES.quoteRefused, 'This vendor already has a quote.');
    }
    if (input.quoteDate > FAKE_RFQ_TODAY) {
      throw err(400, 'VALIDATION_FAILED', 'Some fields are missing or invalid.', [
        'quoteDate: A quote cannot be dated after today.',
      ]);
    }
    const { rfqVendorId, expectedUpdatedAt: _e, ...rest } = input;
    row.quotes.push({
      id: this.id('quote'),
      rfqVendorId,
      input: rest,
      enteredByName: this.me()?.displayName ?? 'Test User',
      updatedAt: nextStamp(),
    });
    return this.touch(row);
  });

  updateQuotation = vi.fn(
    async (id: string, quotationId: string, input: UpdateQuotationRequest) => {
      this.need('edit');
      const row = this.find(id);
      this.fresh(row, input.expectedUpdatedAt, ['sent']);
      const q = row.quotes.find((x) => x.id === quotationId);
      if (!q) throw err(404, RFQ_ERROR_CODES.notFound, 'There is no such quote on this RFQ.');
      const { expectedUpdatedAt: _e, ...rest } = input;
      q.input = rest;
      q.updatedAt = nextStamp();
      return this.touch(row);
    },
  );

  deleteQuotation = vi.fn(async (id: string, quotationId: string, expectedUpdatedAt: string) => {
    this.need('edit');
    const row = this.find(id);
    this.fresh(row, expectedUpdatedAt, ['sent']);
    row.quotes = row.quotes.filter((q) => q.id !== quotationId);
    return this.touch(row);
  });

  award = vi.fn(async (id: string, input: AwardRfqRequest) => {
    const access = this.need('approve');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['sent']);
    const { comparison, gst } = this.compare(row);
    const problems = awardProblems(
      comparison,
      input.lines.map((l) => ({ key: l.rfqLineId, quotationId: l.quotationId, reason: l.reason })),
      new Map(row.lines.map((l) => [l.id, l.position])),
      {
        minQuotes: fakeIndents.settings.rfqMinQuotes,
        validQuotes: row.quotes.filter((q) => q.input.validUntil >= FAKE_RFQ_TODAY).length,
        note: input.note,
        mayAwardAboveLowest: can(access, 'rfq_award_exceptions', 'approve'),
      },
    );
    if (problems.length) {
      throw err(409, RFQ_ERROR_CODES.awardRefused, 'This award cannot be made.', problems);
    }
    row.status = 'awarded';
    row.award = {
      at: `${FAKE_RFQ_TODAY}T05:30:00.000Z`,
      byName: this.me()?.displayName ?? 'Test User',
      note: input.note?.trim() || null,
      gstCounts: gst,
      lines: input.lines
        .filter((l) => l.quotationId)
        .map((l) => ({
          rfqLineId: l.rfqLineId,
          quotationId: l.quotationId!,
          reason: l.reason?.trim() || null,
        })),
    };
    return this.touch(row);
  });

  revokeAward = vi.fn(async (id: string, input: RfqReasonRequest) => {
    this.need('approve');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['awarded']);
    row.status = 'sent';
    row.award = null;
    row.reason = input.reason;
    return this.touch(row);
  });

  cancel = vi.fn(async (id: string, input: RfqReasonRequest) => {
    this.need('edit');
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt, ['sent']);
    row.status = 'cancelled';
    row.reason = input.reason;
    row.closedAt = nextStamp();
    row.closedByName = this.me()?.displayName ?? 'Test User';
    return this.touch(row);
  });

  remove = vi.fn(async (id: string) => {
    this.need('delete');
    const row = this.find(id);
    if (row.status !== 'draft')
      throw err(409, RFQ_ERROR_CODES.locked, 'Only a draft can be deleted.');
    this.rows = this.rows.filter((r) => r.id !== id);
  });

  exportCsv = vi.fn(async (filter?: RfqListFilter) => {
    this.need('export');
    await this.exported(filter);
  });

  exportComparison = vi.fn(async (id: string, name: string) => {
    this.need('export');
    await this.comparisonExported(id, name);
  });
}

export let fakeRfqs = new FakeRfqs();

export function resetFakeRfqs(): void {
  tick = 0;
  fakeRfqs = new FakeRfqs();
  setRfqsClient(fakeRfqs);
}
