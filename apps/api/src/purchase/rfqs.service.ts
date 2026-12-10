import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AddRfqLinesRequest,
  type AddRfqVendorsRequest,
  addDays,
  type AwardRfqRequest,
  awardProblems,
  basisPointsText,
  compareQuotes,
  type CompareQuote,
  type Comparison,
  type ComparisonView,
  type CreateQuotationRequest,
  type CreateRfqRequest,
  hasGrant,
  type IsoDate,
  type Paise,
  type QuotationView,
  quoteCosts,
  type QuoteCosts,
  RFQ_DUE_MAX_DAYS,
  RFQ_ERROR_CODES,
  RFQ_MAX_LINES,
  RFQ_MAX_VENDORS,
  type RfqAvailableLine,
  type RfqAwardView,
  type RfqDetail,
  rfqGstCounts,
  type RfqLineView,
  type RfqListQuery,
  type RfqReasonRequest,
  rfqSendProblems,
  type RfqStatus,
  type RfqSummary,
  type RfqVendorOption,
  type RfqVendorView,
  toIsoDateInIndia,
  type UpdateQuotationRequest,
  type UpdateRfqRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { type Tx, UUID } from '../common/db';
import { Prisma, type Rfq } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NumberingService } from '../settings/numbering.service';
import { purchaseSettingsOf } from './purchase-settings.service';

type Db = Tx | PrismaService;
type Row = Rfq & { project: { code: string; name: string; type: 'CONTRACT' | 'DEVELOPMENT' } };

const STATUS: Record<Rfq['status'], RfqStatus> = {
  DRAFT: 'draft',
  SENT: 'sent',
  AWARDED: 'awarded',
  CANCELLED: 'cancelled',
};
const STATUS_DB: Record<RfqStatus, Rfq['status']> = {
  draft: 'DRAFT',
  sent: 'SENT',
  awarded: 'AWARDED',
  cancelled: 'CANCELLED',
};

const qtyOf = (d: Prisma.Decimal): string => d.toFixed(3);
const isoOf = (d: Date): IsoDate => d.toISOString().slice(0, 10);
const dateOf = (iso: IsoDate) => new Date(`${iso}T00:00:00.000Z`);
const WITH_HEAD = { project: { select: { code: true, name: true, type: true } } } as const;
const LINE_INCLUDE = {
  indentLine: {
    include: {
      indent: { select: { id: true, number: true, requiredBy: true } },
      costCode: { select: { code: true, name: true } },
    },
  },
} as const;
const QUOTE_INCLUDE = {
  lines: true,
  rfqVendor: { include: { party: { select: { tallyName: true } } } },
} as const;
/** RFQ statuses in which an indent line is taken (awarded: only lines with an award). */
const LIVE: Rfq['status'][] = ['DRAFT', 'SENT'];

type LineRow = Prisma.RfqLineGetPayload<{ include: typeof LINE_INCLUDE }>;
type QuoteRow = Prisma.QuotationGetPayload<{ include: typeof QUOTE_INCLUDE }>;

export function rfqNotFound() {
  return apiError(HttpStatus.NOT_FOUND, RFQ_ERROR_CODES.notFound, 'There is no such RFQ.');
}

function invalid(problems: string[]) {
  return apiError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Some fields are missing or invalid.',
    problems,
  );
}

function locked(message: string) {
  return apiError(HttpStatus.CONFLICT, RFQ_ERROR_CODES.locked, message);
}

/** Why quotes cannot change outside "out for quotes" (used when the state check fails). */
const row0Why = 'Quotes can be entered only while the RFQ is out for quotes.';

const WHY_LOCKED: Record<Rfq['status'], string> = {
  DRAFT: 'This RFQ is still a draft.',
  SENT: 'This RFQ is out for quotes, so its lines cannot change.',
  AWARDED: 'This RFQ is awarded, so it cannot change. Revoke the award first.',
  CANCELLED: 'This RFQ was cancelled, so it cannot change.',
};

/**
 * RFQs and quotes (Phase 11): requests for quotation built from approved indent lines of one
 * project, the vendors invited, the quotations entered for them, the comparative statement
 * (landed cost, worked out on read) and the award. Database triggers keep sent, awarded and
 * cancelled RFQs, their quotes and award lines in step whatever the application does.
 */
@Injectable()
export class RfqsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private label(row: Pick<Row, 'number' | 'project'>): string {
    return row.number ?? `Draft RFQ of project ${row.project.code}`;
  }

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  /** The next updatedAt: now, but always later than the last one, so a stale read is caught. */
  private stamp(row: Rfq): Date {
    const now = this.clock.now();
    return now.getTime() > row.updatedAt.getTime() ? now : new Date(row.updatedAt.getTime() + 1);
  }

  private assertFresh(row: Rfq, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        RFQ_ERROR_CODES.stale,
        'Someone else changed this RFQ after you opened it. Reload and try again.',
      );
    }
  }

  /**
   * The RFQ if its project is visible to this user, else 404. With lock, the project row and then
   * the RFQ row are locked (always in that order, like indents), so two changes that check which
   * indent lines are taken cannot pass each other.
   */
  private async find(db: Db, auth: Authenticated, id: string, lock = false): Promise<Row> {
    if (!UUID.test(id)) throw rfqNotFound();
    const seen = await db.rfq.findUnique({ where: { id }, select: { projectId: true } });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw rfqNotFound();
    if (lock) {
      await (db as Tx)
        .$queryRaw`SELECT id FROM projects WHERE id = ${seen.projectId}::uuid FOR NO KEY UPDATE`;
      await (db as Tx).$queryRaw`SELECT id FROM rfqs WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const row = await db.rfq.findUnique({ where: { id }, include: WITH_HEAD });
    if (!row) throw rfqNotFound();
    return row;
  }

  /** Locked, fresh and in one of the given states, ready to change. */
  private async lockIn(
    tx: Tx,
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    states: Rfq['status'][],
    why?: string,
  ): Promise<Row> {
    const row = await this.find(tx, auth, id, true);
    if (!states.includes(row.status)) throw locked(why ?? WHY_LOCKED[row.status]);
    this.assertFresh(row, expectedUpdatedAt);
    return row;
  }

  private async bump(tx: Tx, row: Rfq): Promise<Row> {
    return tx.rfq.update({
      where: { id: row.id },
      data: { updatedAt: this.stamp(row) },
      include: WITH_HEAD,
    });
  }

  private dueProblem(dueDate: IsoDate): string | null {
    const today = this.today();
    if (dueDate < today) return 'dueDate: Choose today or a later date.';
    if (dueDate > addDays(today, RFQ_DUE_MAX_DAYS)) {
      return `dueDate: Choose a date within ${RFQ_DUE_MAX_DAYS} days.`;
    }
    return null;
  }

  private assertProjectOpen(status: string, code: string): void {
    if (status === 'ON_HOLD' || status === 'COMPLETED') {
      throw apiError(
        HttpStatus.CONFLICT,
        RFQ_ERROR_CODES.createRefused,
        `Project ${code} is ${status === 'ON_HOLD' ? 'on hold' : 'completed'}, so it takes no new RFQs.`,
      );
    }
  }

  // ---- reading --------------------------------------------------------------------------------

  private async summaries(rows: (Row & { _count: Record<string, number> })[]) {
    const ids = rows.filter((r) => r.status === 'AWARDED').map((r) => r.id);
    const totals = ids.length
      ? await this.prisma.rfqAward.groupBy({
          by: ['rfqId'],
          where: { rfqId: { in: ids } },
          _sum: { landedPaise: true },
        })
      : [];
    const byId = new Map(totals.map((t) => [t.rfqId, t._sum.landedPaise ?? 0n]));
    return rows.map((r) => this.summaryOf(r, r._count, byId.get(r.id) ?? null));
  }

  private summaryOf(
    row: Row,
    counts: Record<string, number>,
    awardedTotal: bigint | null,
  ): RfqSummary {
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      projectName: row.project.name,
      number: row.number,
      title: row.title,
      status: STATUS[row.status],
      dueDate: isoOf(row.dueDate),
      rfqDate: row.rfqDate ? isoOf(row.rfqDate) : null,
      lineCount: counts.lines ?? 0,
      vendorCount: counts.vendors ?? 0,
      quoteCount: counts.quotations ?? 0,
      awardedTotal:
        row.status === 'AWARDED' && awardedTotal !== null ? awardedTotal.toString() : null,
      createdByName: row.createdByName,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async summary(db: Db, id: string): Promise<RfqSummary> {
    const row = await db.rfq.findUniqueOrThrow({
      where: { id },
      include: {
        ...WITH_HEAD,
        _count: { select: { lines: true, vendors: true, quotations: true } },
      },
    });
    const total =
      row.status === 'AWARDED'
        ? ((await db.rfqAward.aggregate({ where: { rfqId: id }, _sum: { landedPaise: true } }))._sum
            .landedPaise ?? 0n)
        : null;
    return this.summaryOf(row, row._count, total);
  }

  async list(auth: Authenticated, q: RfqListQuery): Promise<RfqSummary[]> {
    if (q.projectId) await this.access.assertVisible(auth, q.projectId);
    const rows = await this.prisma.rfq.findMany({
      where: {
        project: this.access.projectWhere(auth),
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(q.status ? { status: STATUS_DB[q.status] } : {}),
      },
      include: {
        ...WITH_HEAD,
        _count: { select: { lines: true, vendors: true, quotations: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 2000,
    });
    return this.summaries(rows);
  }

  /** Lines of approved indents of the project that no live RFQ holds yet. */
  async availableLines(auth: Authenticated, projectId: string): Promise<RfqAvailableLine[]> {
    await this.access.assertVisible(auth, projectId);
    const rows = await this.prisma.indentLine.findMany({
      where: {
        indent: { projectId, status: 'APPROVED' },
        NOT: { rfqLines: { some: this.takenWhere() } },
      },
      include: {
        indent: { select: { id: true, number: true, requiredBy: true } },
        costCode: { select: { code: true } },
      },
      orderBy: [{ indent: { number: 'asc' } }, { position: 'asc' }],
      take: 2000,
    });
    return rows.map((l) => ({
      indentLineId: l.id,
      indentId: l.indent.id,
      indentNumber: l.indent.number,
      position: l.position,
      description: l.description,
      unit: l.unit,
      quantity: qtyOf(l.quantity),
      costCode: l.costCode?.code ?? null,
      estimatedRate: l.ratePaise?.toString() ?? null,
      requiredBy: isoOf(l.indent.requiredBy),
    }));
  }

  /** An RFQ line that takes its indent line: on a draft or sent RFQ, or awarded. */
  private takenWhere(): Prisma.RfqLineWhereInput {
    return {
      OR: [
        { rfq: { status: { in: LIVE } } },
        { rfq: { status: 'AWARDED' }, award: { isNot: null } },
      ],
    };
  }

  /** Active, not merged creditors, for the vendor picker. */
  async vendorOptions(): Promise<RfqVendorOption[]> {
    return this.prisma.party.findMany({
      where: { active: true, mergedIntoId: null, isCreditor: true },
      select: { id: true, tallyName: true, legalName: true, city: true, gstin: true },
      orderBy: { tallyName: 'asc' },
    });
  }

  private async linesOf(db: Db, rfqId: string): Promise<LineRow[]> {
    return db.rfqLine.findMany({
      where: { rfqId },
      include: LINE_INCLUDE,
      orderBy: { position: 'asc' },
    });
  }

  private async quotesOf(db: Db, rfqId: string): Promise<QuoteRow[]> {
    return db.quotation.findMany({
      where: { rfqId },
      include: QUOTE_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
  }

  private costsOf(q: QuoteRow, lines: LineRow[], gstCounts: boolean): QuoteCosts {
    const qty = new Map(lines.map((l) => [l.id, qtyOf(l.indentLine.quantity)]));
    const ordered = [...q.lines].sort(
      (a, b) =>
        lines.findIndex((l) => l.id === a.rfqLineId) - lines.findIndex((l) => l.id === b.rfqLineId),
    );
    return quoteCosts(
      ordered.map((ql) => ({
        key: ql.rfqLineId,
        quantity: qty.get(ql.rfqLineId) ?? '0.000',
        rate: ql.ratePaise as Paise,
        discountBp: ql.discountBp,
        gstRateBp: ql.gstRateBp,
      })),
      (q.freightPaise + q.otherChargesPaise) as Paise,
      gstCounts,
    );
  }

  /** The comparison on a day, and each quote's costs. */
  private compare(lines: LineRow[], quotes: QuoteRow[], date: IsoDate, gstCounts: boolean) {
    const costs = new Map(quotes.map((q) => [q.id, this.costsOf(q, lines, gstCounts)]));
    const input: CompareQuote[] = quotes.map((q) => ({
      quotationId: q.id,
      valid: isoOf(q.validUntil) >= date,
      costs: costs.get(q.id)!,
    }));
    return {
      comparison: compareQuotes(
        lines.map((l) => l.id),
        input,
      ),
      costs,
      input,
    };
  }

  /** Which day and GST rule the comparison of this RFQ is shown for. */
  private async comparisonBasis(
    db: Db,
    row: Row,
  ): Promise<{ date: IsoDate; gstCounts: boolean; minQuotes: number }> {
    const settings = await purchaseSettingsOf(db);
    const type = row.project.type === 'DEVELOPMENT' ? 'development' : 'contract';
    if (row.status === 'AWARDED' && row.awardedAt && row.awardGstCounts !== null) {
      return {
        date: toIsoDateInIndia(row.awardedAt),
        gstCounts: row.awardGstCounts,
        minQuotes: settings.rfqMinQuotes,
      };
    }
    const date =
      row.status === 'CANCELLED' && row.closedAt ? toIsoDateInIndia(row.closedAt) : this.today();
    return {
      date,
      gstCounts: rfqGstCounts(settings.rfqGstInLandedCost, type),
      minQuotes: settings.rfqMinQuotes,
    };
  }

  private lineView(l: LineRow): RfqLineView {
    const il = l.indentLine;
    return {
      id: l.id,
      position: l.position,
      indentId: il.indent.id,
      indentNumber: il.indent.number,
      indentLineId: il.id,
      description: il.description,
      unit: il.unit,
      quantity: qtyOf(il.quantity),
      costCodeId: il.costCodeId,
      costCode: il.costCode?.code ?? null,
      costCodeName: il.costCode?.name ?? null,
      estimatedRate: il.ratePaise?.toString() ?? null,
      estimatedAmount: il.amountPaise?.toString() ?? null,
    };
  }

  private quoteView(q: QuoteRow, costs: QuoteCosts, date: IsoDate): QuotationView {
    const byLine = new Map(costs.lines.map((c) => [c.key, c]));
    return {
      id: q.id,
      rfqVendorId: q.rfqVendorId,
      partyId: q.rfqVendor.partyId,
      vendorName: q.rfqVendor.party.tallyName,
      vendorRef: q.vendorRef,
      quoteDate: isoOf(q.quoteDate),
      validUntil: isoOf(q.validUntil),
      valid: isoOf(q.validUntil) >= date,
      freight: q.freightPaise.toString(),
      otherCharges: q.otherChargesPaise.toString(),
      deliveryDays: q.deliveryDays,
      paymentTerms: q.paymentTerms,
      remarks: q.remarks,
      lines: q.lines.map((ql) => {
        const c = byLine.get(ql.rfqLineId)!;
        return {
          id: ql.id,
          rfqLineId: ql.rfqLineId,
          rate: ql.ratePaise.toString(),
          discountBp: ql.discountBp,
          gstRateBp: ql.gstRateBp,
          gross: c.gross.toString(),
          discount: c.discount.toString(),
          net: c.net.toString(),
          chargesShare: c.chargesShare.toString(),
          gst: c.gst.toString(),
          landed: c.landed.toString(),
          landedPerUnit: c.landedPerUnit.toString(),
        };
      }),
      net: costs.net.toString(),
      gst: costs.gst.toString(),
      landed: costs.landed.toString(),
      invoice: costs.invoice.toString(),
      enteredByName: q.enteredByName,
      updatedAt: q.updatedAt.toISOString(),
    };
  }

  private comparisonView(
    comparison: Comparison,
    quotes: QuoteRow[],
    basis: { date: IsoDate; gstCounts: boolean; minQuotes: number },
  ): ComparisonView {
    const names = new Map(quotes.map((q) => [q.id, q.rfqVendor.party.tallyName]));
    const rates = new Map(
      quotes.flatMap((q) => q.lines.map((l) => [`${q.id}:${l.rfqLineId}`, l.ratePaise.toString()])),
    );
    return {
      date: basis.date,
      gstCounts: basis.gstCounts,
      minQuotes: basis.minQuotes,
      validQuotes: quotes.filter((q) => isoOf(q.validUntil) >= basis.date).length,
      lines: comparison.lines.map((l) => ({
        rfqLineId: l.key,
        lowestLanded: l.lowestLanded?.toString() ?? null,
        entries: l.entries.map((e) => ({
          quotationId: e.quotationId,
          vendorName: names.get(e.quotationId) ?? '',
          valid: e.valid,
          rank: e.rank,
          lowest: e.lowest,
          rate: rates.get(`${e.quotationId}:${l.key}`) ?? '0',
          landed: e.cost.landed.toString(),
          landedPerUnit: e.cost.landedPerUnit.toString(),
        })),
      })),
      vendors: comparison.vendors.map((v) => ({
        quotationId: v.quotationId,
        vendorName: names.get(v.quotationId) ?? '',
        valid: v.valid,
        complete: v.complete,
        landed: v.landed.toString(),
        rank: v.rank,
      })),
    };
  }

  private async awardView(db: Db, row: Row): Promise<RfqAwardView | null> {
    if (row.status !== 'AWARDED' || !row.awardedAt) return null;
    const awards = await db.rfqAward.findMany({
      where: { rfqId: row.id },
      include: {
        quotation: {
          include: { rfqVendor: { include: { party: { select: { tallyName: true } } } } },
        },
        rfqLine: { select: { position: true } },
      },
    });
    awards.sort((a, b) => a.rfqLine.position - b.rfqLine.position);
    return {
      awardedByName: row.awardedByName,
      awardedAt: row.awardedAt.toISOString(),
      note: row.awardNote,
      gstCounts: row.awardGstCounts ?? false,
      total: awards.reduce((s, a) => s + a.landedPaise, 0n).toString(),
      lines: awards.map((a) => ({
        rfqLineId: a.rfqLineId,
        quotationId: a.quotationId,
        vendorName: a.quotation.rfqVendor.party.tallyName,
        rate: a.ratePaise.toString(),
        landed: a.landedPaise.toString(),
        lowest: a.lowest,
        reason: a.reason,
      })),
    };
  }

  async get(auth: Authenticated, id: string): Promise<RfqDetail> {
    const row = await this.find(this.prisma, auth, id);
    const [lines, quotes, vendors] = await Promise.all([
      this.linesOf(this.prisma, id),
      this.quotesOf(this.prisma, id),
      this.prisma.rfqVendor.findMany({
        where: { rfqId: id },
        include: {
          party: { select: { tallyName: true, legalName: true, city: true, gstin: true } },
          quotation: { select: { id: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const basis = await this.comparisonBasis(this.prisma, row);
    const { comparison, costs } = this.compare(lines, quotes, basis.date, basis.gstCounts);
    const grants = auth.role.grants;
    const draft = row.status === 'DRAFT';
    const sent = row.status === 'SENT';
    const vendorViews: RfqVendorView[] = vendors.map((v) => ({
      id: v.id,
      partyId: v.partyId,
      name: v.party.tallyName,
      legalName: v.party.legalName,
      city: v.party.city,
      gstin: v.party.gstin,
      quotationId: v.quotation?.id ?? null,
    }));
    return {
      ...(await this.summary(this.prisma, id)),
      terms: row.terms,
      sentByName: row.sentByName,
      sentAt: row.sentAt?.toISOString() ?? null,
      closedByName: row.closedByName,
      closedAt: row.closedAt?.toISOString() ?? null,
      reason: row.reason,
      lines: lines.map((l) => this.lineView(l)),
      vendors: vendorViews,
      quotations: quotes.map((q) => this.quoteView(q, costs.get(q.id)!, basis.date)),
      comparison: draft ? null : this.comparisonView(comparison, quotes, basis),
      award: await this.awardView(this.prisma, row),
      sendProblems: draft
        ? rfqSendProblems({
            lines: lines.length,
            vendors: vendors.length,
            dueDate: isoOf(row.dueDate),
            today: this.today(),
          })
        : [],
      can: {
        edit: (draft || sent) && hasGrant(grants, 'rfqs', 'create'),
        send: draft && hasGrant(grants, 'rfqs', 'create'),
        delete: draft && hasGrant(grants, 'rfqs', 'delete'),
        addVendors: (draft || sent) && hasGrant(grants, 'rfqs', 'create'),
        enterQuotes: sent && hasGrant(grants, 'rfqs', 'edit'),
        award: sent && quotes.length > 0 && hasGrant(grants, 'rfqs', 'approve'),
        awardAboveLowest: hasGrant(grants, 'rfq_award_exceptions', 'approve'),
        revokeAward: row.status === 'AWARDED' && hasGrant(grants, 'rfqs', 'approve'),
        cancel: sent && hasGrant(grants, 'rfqs', 'edit'),
        export: hasGrant(grants, 'rfqs', 'export'),
      },
    };
  }

  // ---- drafting -------------------------------------------------------------------------------

  /** Indent lines to add: approved lines of this project, not taken, not already on this RFQ. */
  private async checkIndentLines(
    tx: Tx,
    projectId: string,
    ids: readonly string[],
    rfqId: string | null,
  ): Promise<string[]> {
    const unique = [...new Set(ids)];
    if (unique.length !== ids.length) throw invalid(['indentLineIds: A line is listed twice.']);
    const found = await tx.indentLine.findMany({
      where: { id: { in: unique } },
      include: { indent: { select: { projectId: true, status: true, number: true } } },
    });
    const problems: string[] = [];
    for (const id of unique) {
      const l = found.find((f) => f.id === id);
      if (!l || l.indent.projectId !== projectId) {
        problems.push('indentLineIds: A line is not an indent line of this project.');
      } else if (l.indent.status !== 'APPROVED') {
        problems.push(`indentLineIds: ${l.indent.number ?? 'A draft indent'} is not approved.`);
      }
    }
    if (problems.length) throw invalid([...new Set(problems)]);
    const taken = await tx.rfqLine.findMany({
      where: { indentLineId: { in: unique }, ...this.takenWhere() },
      include: { rfq: { select: { id: true, number: true } } },
    });
    const elsewhere = taken.filter((t) => t.rfqId !== rfqId);
    if (elsewhere.length) {
      const names = [...new Set(elsewhere.map((t) => t.rfq.number ?? 'a draft RFQ'))];
      throw apiError(
        HttpStatus.CONFLICT,
        RFQ_ERROR_CODES.lineTaken,
        `Some lines are already on ${names.join(', ')}. Refresh the list of lines.`,
      );
    }
    if (taken.some((t) => t.rfqId === rfqId)) {
      throw invalid(['indentLineIds: A line is already on this RFQ.']);
    }
    return unique;
  }

  private async checkVendors(
    tx: Tx,
    partyIds: readonly string[],
  ): Promise<{ id: string; tallyName: string }[]> {
    const unique = [...new Set(partyIds)];
    if (unique.length !== partyIds.length) throw invalid(['partyIds: A vendor is listed twice.']);
    const found = await tx.party.findMany({
      where: { id: { in: unique } },
      select: { id: true, tallyName: true, active: true, mergedIntoId: true, isCreditor: true },
    });
    const problems: string[] = [];
    for (const id of unique) {
      const p = found.find((f) => f.id === id);
      if (!p) problems.push('partyIds: There is no such party.');
      else if (!p.isCreditor) problems.push(`partyIds: ${p.tallyName} is not a creditor (vendor).`);
      else if (!p.active || p.mergedIntoId)
        problems.push(`partyIds: ${p.tallyName} is switched off.`);
    }
    if (problems.length) throw invalid(problems);
    return unique.map((id) => found.find((f) => f.id === id)!);
  }

  async create(auth: Authenticated, req: CreateRfqRequest): Promise<RfqSummary> {
    const project = await this.access.assertVisible(auth, req.projectId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${req.projectId}::uuid FOR NO KEY UPDATE`;
      const fresh = await tx.project.findUniqueOrThrow({ where: { id: req.projectId } });
      this.assertProjectOpen(fresh.status, fresh.code);
      const due = this.dueProblem(req.dueDate);
      if (due) throw invalid([due]);
      const lineIds = req.indentLineIds?.length
        ? await this.checkIndentLines(tx, req.projectId, req.indentLineIds, null)
        : [];
      const vendors = req.partyIds?.length ? await this.checkVendors(tx, req.partyIds) : [];
      const created = await tx.rfq.create({
        data: {
          projectId: req.projectId,
          title: req.title,
          dueDate: dateOf(req.dueDate),
          terms: req.terms ?? null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
        },
        include: WITH_HEAD,
      });
      if (lineIds.length) {
        await tx.rfqLine.createMany({
          data: lineIds.map((indentLineId, i) => ({
            rfqId: created.id,
            position: i + 1,
            indentLineId,
          })),
        });
      }
      if (vendors.length) {
        await tx.rfqVendor.createMany({
          data: vendors.map((v) => ({ rfqId: created.id, partyId: v.id })),
        });
      }
      await this.audit.record(
        {
          event: 'rfq.created',
          area: 'rfqs',
          summary: `Started an RFQ for project ${project.code}: ${req.title}`,
          entityType: 'rfq',
          entityId: created.id,
          entityLabel: this.label(created),
          projectId: req.projectId,
          details: {
            lines: lineIds.length,
            vendors: vendors.map((v) => v.tallyName),
            dueDate: req.dueDate,
          },
        },
        tx,
      );
      return this.summary(tx, created.id);
    });
  }

  async update(auth: Authenticated, id: string, req: UpdateRfqRequest): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, req.expectedUpdatedAt, ['DRAFT', 'SENT']);
      const data: Prisma.RfqUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      if (req.title !== undefined && req.title !== row.title) {
        data.title = req.title;
        changes.push({ field: 'title', from: row.title, to: req.title });
      }
      if (req.dueDate !== undefined && req.dueDate !== isoOf(row.dueDate)) {
        const p = this.dueProblem(req.dueDate);
        if (p) throw invalid([p]);
        data.dueDate = dateOf(req.dueDate);
        changes.push({ field: 'dueDate', from: isoOf(row.dueDate), to: req.dueDate });
      }
      if (req.terms !== undefined && req.terms !== row.terms) {
        data.terms = req.terms;
        changes.push({ field: 'terms', from: row.terms, to: req.terms });
      }
      if (changes.length === 0) return this.summary(tx, id);
      await tx.rfq.update({ where: { id }, data: { ...data, updatedAt: this.stamp(row) } });
      await this.audit.record(
        {
          event: 'rfq.updated',
          area: 'rfqs',
          summary: `Changed ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes,
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async addLines(auth: Authenticated, id: string, req: AddRfqLinesRequest): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, req.expectedUpdatedAt, ['DRAFT']);
      const ids = await this.checkIndentLines(tx, row.projectId, req.indentLineIds, id);
      const count = await tx.rfqLine.count({ where: { rfqId: id } });
      if (count + ids.length > RFQ_MAX_LINES) {
        throw invalid([`indentLineIds: An RFQ holds at most ${RFQ_MAX_LINES} lines.`]);
      }
      const last = await tx.rfqLine.aggregate({ where: { rfqId: id }, _max: { position: true } });
      const start = last._max.position ?? 0;
      await tx.rfqLine.createMany({
        data: ids.map((indentLineId, i) => ({ rfqId: id, position: start + i + 1, indentLineId })),
      });
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'rfq.updated',
          area: 'rfqs',
          summary: `Added ${ids.length} line${ids.length === 1 ? '' : 's'} to ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { addedIndentLines: ids },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async removeLine(
    auth: Authenticated,
    id: string,
    lineId: string,
    expectedUpdatedAt: string,
  ): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, expectedUpdatedAt, ['DRAFT']);
      const line = UUID.test(lineId)
        ? await tx.rfqLine.findFirst({ where: { id: lineId, rfqId: id }, include: LINE_INCLUDE })
        : null;
      if (!line) {
        throw apiError(
          HttpStatus.NOT_FOUND,
          RFQ_ERROR_CODES.notFound,
          'There is no such line in this RFQ.',
        );
      }
      await tx.rfqLine.delete({ where: { id: lineId } });
      // Close the gap so positions stay 1..n (moved out of the way first: positions are unique).
      await tx.$executeRaw`UPDATE rfq_lines SET position = position + 100000 WHERE rfq_id = ${id}::uuid`;
      await tx.$executeRaw`
        UPDATE rfq_lines l SET position = o.rn
        FROM (SELECT id, row_number() OVER (ORDER BY position) AS rn FROM rfq_lines WHERE rfq_id = ${id}::uuid) o
        WHERE l.id = o.id`;
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'rfq.updated',
          area: 'rfqs',
          summary: `Removed line ${line.position} (${line.indentLine.description}) from ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { removedIndentLine: line.indentLineId },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async addVendors(
    auth: Authenticated,
    id: string,
    req: AddRfqVendorsRequest,
  ): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, req.expectedUpdatedAt, ['DRAFT', 'SENT']);
      const vendors = await this.checkVendors(tx, req.partyIds);
      const existing = await tx.rfqVendor.findMany({
        where: { rfqId: id },
        select: { partyId: true },
      });
      const already = vendors.filter((v) => existing.some((e) => e.partyId === v.id));
      if (already.length) {
        throw invalid(already.map((v) => `partyIds: ${v.tallyName} is already invited.`));
      }
      if (existing.length + vendors.length > RFQ_MAX_VENDORS) {
        throw invalid([`partyIds: An RFQ invites at most ${RFQ_MAX_VENDORS} vendors.`]);
      }
      await tx.rfqVendor.createMany({ data: vendors.map((v) => ({ rfqId: id, partyId: v.id })) });
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'rfq.updated',
          area: 'rfqs',
          summary: `Invited ${vendors.map((v) => v.tallyName).join(', ')} to ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { invited: vendors.map((v) => v.tallyName) },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async removeVendor(
    auth: Authenticated,
    id: string,
    vendorId: string,
    expectedUpdatedAt: string,
  ): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, expectedUpdatedAt, ['DRAFT', 'SENT']);
      const vendor = UUID.test(vendorId)
        ? await tx.rfqVendor.findFirst({
            where: { id: vendorId, rfqId: id },
            include: {
              party: { select: { tallyName: true } },
              quotation: { select: { id: true } },
            },
          })
        : null;
      if (!vendor) {
        throw apiError(
          HttpStatus.NOT_FOUND,
          RFQ_ERROR_CODES.notFound,
          'This vendor is not invited to this RFQ.',
        );
      }
      if (vendor.quotation) {
        throw apiError(
          HttpStatus.CONFLICT,
          RFQ_ERROR_CODES.vendorRefused,
          `${vendor.party.tallyName} has a quote entered. Delete the quote first.`,
        );
      }
      await tx.rfqVendor.delete({ where: { id: vendorId } });
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'rfq.updated',
          area: 'rfqs',
          summary: `Took ${vendor.party.tallyName} off ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { uninvited: vendor.party.tallyName },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT') {
        throw locked(
          row.status === 'SENT'
            ? 'This RFQ was sent, so it stays on record. Cancel it instead.'
            : WHY_LOCKED[row.status],
        );
      }
      await tx.rfq.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'rfq.deleted',
          area: 'rfqs',
          summary: `Deleted a draft RFQ of project ${row.project.code}: ${row.title}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
        },
        tx,
      );
    });
  }

  async send(auth: Authenticated, id: string, expectedUpdatedAt: string): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, expectedUpdatedAt, ['DRAFT']);
      const today = this.today();
      const [lines, vendors] = await Promise.all([
        tx.rfqLine.count({ where: { rfqId: id } }),
        tx.rfqVendor.findMany({
          where: { rfqId: id },
          include: { party: { select: { tallyName: true, active: true, mergedIntoId: true } } },
        }),
      ]);
      const problems = rfqSendProblems({
        lines,
        vendors: vendors.length,
        dueDate: isoOf(row.dueDate),
        today,
      });
      for (const v of vendors) {
        if (!v.party.active || v.party.mergedIntoId) {
          problems.push(`${v.party.tallyName} is switched off; take them off the RFQ.`);
        }
      }
      if (problems.length) {
        throw apiError(
          HttpStatus.CONFLICT,
          RFQ_ERROR_CODES.sendRefused,
          'This RFQ cannot be sent yet.',
          problems,
        );
      }
      const number = await this.numbering.next(tx, 'rfq', {
        date: today,
        projectId: row.projectId,
      });
      const now = this.clock.now();
      await tx.rfq.update({
        where: { id },
        data: {
          status: 'SENT',
          number,
          rfqDate: dateOf(today),
          sentById: auth.user.id,
          sentByName: auth.user.displayName,
          sentAt: now,
          updatedAt: this.stamp(row),
        },
      });
      await this.audit.record(
        {
          event: 'rfq.sent',
          area: 'rfqs',
          summary: `Sent RFQ ${number} of project ${row.project.code} to ${vendors.length} vendor${vendors.length === 1 ? '' : 's'}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: number,
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'draft', to: 'sent' }],
          details: {
            vendors: vendors.map((v) => v.party.tallyName),
            lines,
            dueDate: isoOf(row.dueDate),
          },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async cancel(auth: Authenticated, id: string, req: RfqReasonRequest): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'SENT') {
        throw locked(
          row.status === 'DRAFT'
            ? 'This draft was never sent. Delete it instead.'
            : row.status === 'AWARDED'
              ? 'This RFQ is awarded. Revoke the award first.'
              : WHY_LOCKED[row.status],
        );
      }
      this.assertFresh(row, req.expectedUpdatedAt);
      await tx.rfq.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          closedById: auth.user.id,
          closedByName: auth.user.displayName,
          closedAt: this.clock.now(),
          reason: req.reason,
          updatedAt: this.stamp(row),
        },
      });
      await this.audit.record(
        {
          event: 'rfq.cancelled',
          area: 'rfqs',
          summary: `Cancelled RFQ ${row.number} of project ${row.project.code}: ${req.reason}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: STATUS[row.status], to: 'cancelled' }],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  // ---- quotations -----------------------------------------------------------------------------

  private async quoteData(
    tx: Tx,
    rfqId: string,
    req: UpdateQuotationRequest,
  ): Promise<{
    lines: { rfqLineId: string; ratePaise: bigint; discountBp: number; gstRateBp: number }[];
  }> {
    const problems: string[] = [];
    if (req.quoteDate > this.today())
      problems.push('quoteDate: A quote cannot be dated after today.');
    if (req.validUntil < req.quoteDate) problems.push('validUntil: Use the quote date or later.');
    const lines = await tx.rfqLine.findMany({ where: { rfqId }, select: { id: true } });
    const known = new Set(lines.map((l) => l.id));
    const seen = new Set<string>();
    for (const l of req.lines) {
      if (!known.has(l.rfqLineId)) problems.push('lines: A line is not a line of this RFQ.');
      else if (seen.has(l.rfqLineId)) problems.push('lines: A line is priced twice.');
      seen.add(l.rfqLineId);
    }
    if (problems.length) throw invalid([...new Set(problems)]);
    return {
      lines: req.lines.map((l) => ({
        rfqLineId: l.rfqLineId,
        ratePaise: BigInt(l.rate),
        discountBp: l.discountBp,
        gstRateBp: l.gstRateBp,
      })),
    };
  }

  private quoteFields(req: UpdateQuotationRequest) {
    return {
      vendorRef: req.vendorRef ?? null,
      quoteDate: dateOf(req.quoteDate),
      validUntil: dateOf(req.validUntil),
      freightPaise: BigInt(req.freight),
      otherChargesPaise: BigInt(req.otherCharges),
      deliveryDays: req.deliveryDays ?? null,
      paymentTerms: req.paymentTerms ?? null,
      remarks: req.remarks ?? null,
    };
  }

  private quoteAuditDetails(req: UpdateQuotationRequest) {
    return {
      vendorRef: req.vendorRef ?? null,
      quoteDate: req.quoteDate,
      validUntil: req.validUntil,
      freight: req.freight,
      otherCharges: req.otherCharges,
      lines: req.lines.map((l) => ({
        rfqLineId: l.rfqLineId,
        rate: l.rate,
        discount: basisPointsText(l.discountBp),
        gst: basisPointsText(l.gstRateBp),
      })),
    };
  }

  async createQuotation(
    auth: Authenticated,
    id: string,
    req: CreateQuotationRequest,
  ): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, req.expectedUpdatedAt, ['SENT'], row0Why);
      const vendor = await tx.rfqVendor.findFirst({
        where: { id: req.rfqVendorId, rfqId: id },
        include: { party: { select: { tallyName: true } }, quotation: { select: { id: true } } },
      });
      if (!vendor) throw invalid(['rfqVendorId: This vendor is not invited to this RFQ.']);
      if (vendor.quotation) {
        throw apiError(
          HttpStatus.CONFLICT,
          RFQ_ERROR_CODES.quoteRefused,
          `${vendor.party.tallyName} already has a quote. Change that quote instead.`,
        );
      }
      const { lines } = await this.quoteData(tx, id, req);
      const now = this.clock.now();
      const created = await tx.quotation.create({
        data: {
          rfqId: id,
          rfqVendorId: vendor.id,
          ...this.quoteFields(req),
          enteredById: auth.user.id,
          enteredByName: auth.user.displayName,
          updatedAt: now,
        },
      });
      await tx.quotationLine.createMany({
        data: lines.map((l) => ({ ...l, quotationId: created.id })),
      });
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'quotation.entered',
          area: 'rfqs',
          summary: `Entered the quote of ${vendor.party.tallyName} on ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: {
            vendor: vendor.party.tallyName,
            quotationId: created.id,
            ...this.quoteAuditDetails(req),
          },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  private async findQuote(tx: Tx, rfqId: string, quotationId: string) {
    const q = UUID.test(quotationId)
      ? await tx.quotation.findFirst({
          where: { id: quotationId, rfqId },
          include: { rfqVendor: { include: { party: { select: { tallyName: true } } } } },
        })
      : null;
    if (!q)
      throw apiError(
        HttpStatus.NOT_FOUND,
        RFQ_ERROR_CODES.notFound,
        'There is no such quote on this RFQ.',
      );
    return q;
  }

  async updateQuotation(
    auth: Authenticated,
    id: string,
    quotationId: string,
    req: UpdateQuotationRequest,
  ): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, req.expectedUpdatedAt, ['SENT'], row0Why);
      const q = await this.findQuote(tx, id, quotationId);
      const { lines } = await this.quoteData(tx, id, req);
      await tx.quotationLine.deleteMany({ where: { quotationId } });
      await tx.quotationLine.createMany({ data: lines.map((l) => ({ ...l, quotationId })) });
      await tx.quotation.update({
        where: { id: quotationId },
        data: {
          ...this.quoteFields(req),
          enteredById: auth.user.id,
          enteredByName: auth.user.displayName,
          updatedAt: this.clock.now(),
        },
      });
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'quotation.changed',
          area: 'rfqs',
          summary: `Changed the quote of ${q.rfqVendor.party.tallyName} on ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: {
            vendor: q.rfqVendor.party.tallyName,
            quotationId,
            ...this.quoteAuditDetails(req),
          },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async deleteQuotation(
    auth: Authenticated,
    id: string,
    quotationId: string,
    expectedUpdatedAt: string,
  ): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, expectedUpdatedAt, ['SENT'], row0Why);
      const q = await this.findQuote(tx, id, quotationId);
      await tx.quotation.delete({ where: { id: quotationId } });
      await this.bump(tx, row);
      await this.audit.record(
        {
          event: 'quotation.deleted',
          area: 'rfqs',
          summary: `Deleted the quote of ${q.rfqVendor.party.tallyName} on ${this.label(row)}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { vendor: q.rfqVendor.party.tallyName, quotationId },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  // ---- award ----------------------------------------------------------------------------------

  async award(auth: Authenticated, id: string, req: AwardRfqRequest): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(tx, auth, id, req.expectedUpdatedAt, ['SENT']);
      const [lines, quotes] = await Promise.all([this.linesOf(tx, id), this.quotesOf(tx, id)]);
      const basis = await this.comparisonBasis(tx, row);
      const { comparison, costs, input } = this.compare(lines, quotes, basis.date, basis.gstCounts);
      const positions = new Map(lines.map((l) => [l.id, l.position]));
      const choices = req.lines.map((l) => ({
        key: l.rfqLineId,
        quotationId: l.quotationId,
        reason: l.reason,
      }));
      const problems = awardProblems(comparison, choices, positions, {
        minQuotes: basis.minQuotes,
        validQuotes: input.filter((q) => q.valid).length,
        note: req.note,
        // Q13: a vendor that is not the lowest needs the Director.
        mayAwardAboveLowest: hasGrant(auth.role.grants, 'rfq_award_exceptions', 'approve'),
      });
      // Vendors switched off or merged since they were invited cannot be awarded.
      const parties = await tx.party.findMany({
        where: { id: { in: quotes.map((q) => q.rfqVendor.partyId) } },
        select: { id: true, tallyName: true, active: true, mergedIntoId: true },
      });
      for (const c of choices) {
        if (!c.quotationId) continue;
        const q = quotes.find((x) => x.id === c.quotationId);
        const p = q && parties.find((x) => x.id === q.rfqVendor.partyId);
        if (p && (!p.active || p.mergedIntoId)) {
          problems.push(`Line ${positions.get(c.key) ?? '?'}: ${p.tallyName} is switched off.`);
        }
      }
      if (problems.length) {
        throw apiError(
          HttpStatus.CONFLICT,
          RFQ_ERROR_CODES.awardRefused,
          'This award cannot be made.',
          [...new Set(problems)],
        );
      }
      const awarded: {
        line: number;
        vendor: string;
        landed: string;
        lowest: boolean;
        reason: string | null;
      }[] = [];
      for (const c of choices) {
        if (!c.quotationId) continue;
        const q = quotes.find((x) => x.id === c.quotationId)!;
        const ql = q.lines.find((x) => x.rfqLineId === c.key)!;
        const cost = costs.get(q.id)!.lines.find((x) => x.key === c.key)!;
        const entry = comparison.lines
          .find((l) => l.key === c.key)!
          .entries.find((e) => e.quotationId === q.id)!;
        const line = lines.find((l) => l.id === c.key)!;
        // A reason is only kept for a choice that is not the lowest.
        const reason = entry.lowest ? null : c.reason!.trim();
        await tx.rfqAward.create({
          data: {
            rfqId: id,
            rfqLineId: c.key,
            quotationId: q.id,
            quotationLineId: ql.id,
            quantity: line.indentLine.quantity,
            ratePaise: ql.ratePaise,
            discountBp: ql.discountBp,
            gstRateBp: ql.gstRateBp,
            netPaise: cost.net,
            chargesSharePaise: cost.chargesShare,
            gstPaise: cost.gst,
            landedPaise: cost.landed,
            lowest: entry.lowest,
            reason,
          },
        });
        awarded.push({
          line: line.position,
          vendor: q.rfqVendor.party.tallyName,
          landed: cost.landed.toString(),
          lowest: entry.lowest,
          reason,
        });
      }
      await tx.rfq.update({
        where: { id },
        data: {
          status: 'AWARDED',
          awardedById: auth.user.id,
          awardedByName: auth.user.displayName,
          awardedAt: this.clock.now(),
          awardNote: req.note?.trim() || null,
          awardGstCounts: basis.gstCounts,
          updatedAt: this.stamp(row),
        },
      });
      const vendors = [...new Set(awarded.map((a) => a.vendor))];
      await this.audit.record(
        {
          event: 'rfq.awarded',
          area: 'rfqs',
          summary: `Awarded RFQ ${row.number} to ${vendors.join(', ')}${awarded.some((a) => !a.lowest) ? ' (not all lowest)' : ''}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'sent', to: 'awarded' }],
          details: {
            lines: awarded,
            unawarded: choices.filter((c) => !c.quotationId).map((c) => positions.get(c.key)),
            note: req.note ?? null,
            gstCounts: basis.gstCounts,
            validQuotes: input.filter((q) => q.valid).length,
          },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  async revokeAward(auth: Authenticated, id: string, req: RfqReasonRequest): Promise<RfqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockIn(
        tx,
        auth,
        id,
        req.expectedUpdatedAt,
        ['AWARDED'],
        'Only an awarded RFQ can have its award revoked.',
      );
      // Lines left unawarded were freed; one may since be on another RFQ. Going back to "out for
      // quotes" would put that indent line on two live RFQs, so refuse.
      const mine = await tx.rfqLine.findMany({
        where: { rfqId: id },
        select: { indentLineId: true },
      });
      const elsewhere = await tx.rfqLine.findMany({
        where: {
          indentLineId: { in: mine.map((l) => l.indentLineId) },
          rfqId: { not: id },
          ...this.takenWhere(),
        },
        include: { rfq: { select: { number: true } } },
      });
      if (elsewhere.length) {
        const names = [...new Set(elsewhere.map((t) => t.rfq.number ?? 'a draft RFQ'))];
        throw apiError(
          HttpStatus.CONFLICT,
          RFQ_ERROR_CODES.lineTaken,
          `Lines of this RFQ that were not awarded are now on ${names.join(', ')}. Take them off there, or cancel it, before revoking this award.`,
        );
      }
      // Phase 12: an award a purchase order was raised from stays (the order would lose its source).
      const ordered = await tx.purchaseOrderLine.findMany({
        where: { rfqAward: { rfqId: id } },
        select: { po: { select: { number: true, revision: true } } },
      });
      if (ordered.length) {
        const names = [
          ...new Set(
            ordered.map((l) =>
              l.po.number === null
                ? 'a draft purchase order'
                : l.po.revision > 0
                  ? `${l.po.number} Rev ${l.po.revision}`
                  : l.po.number,
            ),
          ),
        ];
        throw apiError(
          HttpStatus.CONFLICT,
          RFQ_ERROR_CODES.locked,
          `Purchase orders were raised from this award (${names.join(', ')}), so it cannot be revoked. Remove those lines from a draft, or cancel the order and raise a new RFQ.`,
        );
      }
      const removed = await tx.rfqAward.deleteMany({ where: { rfqId: id } });
      await tx.rfq.update({
        where: { id },
        data: {
          status: 'SENT',
          awardedById: null,
          awardedByName: null,
          awardedAt: null,
          awardNote: null,
          awardGstCounts: null,
          reason: req.reason,
          updatedAt: this.stamp(row),
        },
      });
      await this.audit.record(
        {
          event: 'rfq.awardrevoked',
          area: 'rfqs',
          summary: `Revoked the award of RFQ ${row.number}: ${req.reason}`,
          entityType: 'rfq',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'awarded', to: 'sent' }],
          details: { reason: req.reason, awardLines: removed.count },
        },
        tx,
      );
      return this.summary(tx, id);
    });
  }

  // ---- export ---------------------------------------------------------------------------------

  async exportList(
    auth: Authenticated,
    q: RfqListQuery,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    let projectCode: string | null = null;
    if (q.projectId) projectCode = (await this.access.assertVisible(auth, q.projectId)).code;
    const list = await this.list(auth, q);
    await this.audit.record({
      event: 'rfq.exported',
      area: 'rfqs',
      summary: `Exported ${list.length} RFQ${list.length === 1 ? '' : 's'}${projectCode ? ` of project ${projectCode}` : ''}`,
      entityType: 'rfq',
      entityLabel: projectCode ? `RFQs of ${projectCode}` : 'RFQs',
      ...(q.projectId ? { projectId: q.projectId } : {}),
      details: { rfqs: list.length, status: q.status ?? null },
    });
    return {
      name: `rfqs${projectCode ? `-${projectCode}` : ''}`,
      header: [
        'RFQ no',
        'Project',
        'Title',
        'Status',
        'Sent on',
        'Quotes due',
        'Lines',
        'Vendors',
        'Quotes',
        'Awarded landed cost',
        'Started by',
      ],
      rows: list.map((r) => [
        r.number ?? 'Draft',
        r.projectCode,
        r.title,
        STATUS[STATUS_DB[r.status]],
        r.rfqDate,
        r.dueDate,
        String(r.lineCount),
        String(r.vendorCount),
        String(r.quoteCount),
        r.awardedTotal === null ? '' : rupee(BigInt(r.awardedTotal)),
        r.createdByName,
      ]),
    };
  }

  /** The comparative statement as CSV: one row per line and quote. */
  async exportComparison(
    auth: Authenticated,
    id: string,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    const detail = await this.get(auth, id);
    if (!detail.comparison) {
      throw locked('A draft RFQ has no comparative statement yet. Send it first.');
    }
    const awardBy = new Map((detail.award?.lines ?? []).map((a) => [a.rfqLineId, a]));
    const quotes = new Map(detail.quotations.map((q) => [q.id, q]));
    const rows: (string | null)[][] = [];
    for (const line of detail.lines) {
      const cmp = detail.comparison.lines.find((l) => l.rfqLineId === line.id)!;
      if (cmp.entries.length === 0) {
        rows.push([
          String(line.position),
          line.description,
          line.unit,
          line.quantity,
          'No quote',
          ...Array(11).fill(''),
        ]);
        continue;
      }
      for (const e of cmp.entries) {
        const q = quotes.get(e.quotationId)!;
        const ql = q.lines.find((l) => l.rfqLineId === line.id)!;
        rows.push([
          String(line.position),
          line.description,
          line.unit,
          line.quantity,
          e.vendorName,
          rupee(BigInt(ql.rate)),
          basisPointsText(ql.discountBp),
          basisPointsText(ql.gstRateBp),
          rupee(BigInt(ql.net)),
          rupee(BigInt(ql.chargesShare)),
          rupee(BigInt(ql.gst)),
          rupee(BigInt(ql.landed)),
          rupee(BigInt(ql.landedPerUnit)),
          e.valid ? (e.rank === null ? '' : String(e.rank)) : 'Expired',
          e.lowest ? 'Yes' : '',
          awardBy.get(line.id)?.quotationId === e.quotationId ? 'Awarded' : '',
        ]);
      }
    }
    await this.audit.record({
      event: 'rfq.exported',
      area: 'rfqs',
      summary: `Exported the comparative statement of ${detail.number ?? 'a draft RFQ'}`,
      entityType: 'rfq',
      entityId: id,
      entityLabel: detail.number ?? 'Draft RFQ',
      projectId: detail.projectId,
      details: { quotes: detail.quotations.length, gstCounts: detail.comparison.gstCounts },
    });
    return {
      name: `comparative-statement-${detail.number ?? 'draft'}`,
      header: [
        'Line',
        'Material',
        'Unit',
        'Quantity',
        'Vendor',
        'Rate',
        'Discount %',
        'GST %',
        'Net',
        'Freight and charges share',
        'GST',
        detail.comparison.gstCounts ? 'Landed cost (with GST)' : 'Landed cost (without GST)',
        'Landed per unit',
        'Rank',
        'Lowest',
        'Award',
      ],
      rows,
    };
  }
}

const rupee = (p: bigint) =>
  `${p < 0n ? '-' : ''}${(p < 0n ? -p : p) / 100n}.${((p < 0n ? -p : p) % 100n).toString().padStart(2, '0')}`;
