import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AcknowledgePoRequest,
  type AddPoLinesFromAwardsRequest,
  type AddPoLinesFromIndentRequest,
  type AddPoLinesRequest,
  addDays,
  addQuantities,
  APPROVAL_REFUSALS,
  approvalRefusal,
  approvalRoute,
  approvalState,
  type CreatePoRequest,
  describeCostCodes,
  formatRateBp,
  type GivenApproval,
  gstRatesOn,
  type GstRateVersion,
  hasGrant,
  indentAmountsByCode,
  type IndentBudgetCheck,
  indentBudgetCheck,
  indentRouteAmount,
  type IsoDate,
  type IssuePoRequest,
  normalizeUnit,
  openQuantity,
  quantityExceeds,
  type OrderableAwardView,
  type OrderableIndentView,
  type OverBudgetRule,
  type Paise,
  PO_AMOUNT_MAX_PAISE,
  PO_DELIVERY_MAX_DAYS,
  PO_ERROR_CODES,
  PO_MAX_LINES,
  type PoApprovalView,
  type PoBudgetView,
  type PoDetail,
  poDeliveryState,
  type PoHistoryEntry,
  type PoIssueMethod,
  poLabel,
  type PoLineChangeResult,
  type PoLineInput,
  poLineMoney,
  type PoLineView,
  type PoListQuery,
  type PoPartyBlock,
  type PoReasonRequest,
  type PoStatus,
  poSubmitProblems,
  type PoSummary,
  poSupplyType,
  poTotals,
  quantityText,
  quantityUnits,
  type ReschedulePoRequest,
  type SubmitPoRequest,
  type SupplyType,
  toIsoDateInIndia,
  type UpdatePoLineRequest,
  type UpdatePoRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import { BudgetService } from '../estimates/budget.service';
import {
  Prisma,
  type PurchaseOrder,
  type PurchaseOrderApproval,
  type PurchaseOrderLine,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { COST_CODE_LOCK } from '../projects/cost-codes.service';
import { ApprovalRulesService } from '../settings/approval-rules.service';
import { NumberingService } from '../settings/numbering.service';
import { committedByCode, orderedByIndentLine } from './commitments';
import { gstRateVersionsOf } from './gst-rates.service';
import { purchaseSettingsOf } from './purchase-settings.service';

type Db = Tx | PrismaService;
type LineRow = PurchaseOrderLine & {
  costCode?: { code: string; name: string } | null;
  indentLine?: { position: number; indent: { number: string | null } } | null;
  rfqAward?: { rfq: { number: string | null } } | null;
};
type Row = PurchaseOrder & {
  project: { code: string; name: string; type: 'CONTRACT' | 'DEVELOPMENT' };
  block: { name: string } | null;
  vendor: { tallyName: string; legalName: string } | null;
  _count?: { lines: number };
};

export const PO_SUBJECT = 'purchase_order';

const STATUS: Record<PurchaseOrder['status'], PoStatus> = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  APPROVED: 'approved',
  ISSUED: 'issued',
  CLOSED: 'closed',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};
const STATUS_DB: Record<PoStatus, PurchaseOrder['status']> = {
  draft: 'DRAFT',
  submitted: 'SUBMITTED',
  approved: 'APPROVED',
  issued: 'ISSUED',
  closed: 'CLOSED',
  rejected: 'REJECTED',
  cancelled: 'CANCELLED',
};

const qtyOf = (d: Prisma.Decimal): string => d.toFixed(3);
const isoOf = (d: Date): IsoDate => d.toISOString().slice(0, 10);
const dateOf = (iso: IsoDate) => new Date(`${iso}T00:00:00.000Z`);
const str = (v: bigint | null) => (v === null ? null : v.toString());
const WITH_HEAD = {
  project: { select: { code: true, name: true, type: true } },
  block: { select: { name: true } },
  vendor: { select: { tallyName: true, legalName: true } },
} as const;
const WITH_LINE = {
  costCode: { select: { code: true, name: true } },
  indentLine: { select: { position: true, indent: { select: { number: true } } } },
  rfqAward: { select: { rfq: { select: { number: true } } } },
} as const;

export function poNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    PO_ERROR_CODES.notFound,
    'There is no such purchase order.',
  );
}

function lineNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    PO_ERROR_CODES.lineNotFound,
    'There is no such line in this purchase order.',
  );
}

function conflict(code: string, message: string, problems?: string[]) {
  return apiError(HttpStatus.CONFLICT, code, message, problems);
}

function locked(status: PurchaseOrder['status']) {
  const why: Record<PurchaseOrder['status'], string> = {
    DRAFT: '',
    SUBMITTED:
      'This purchase order is waiting for approval, so it cannot change. Withdraw it first to edit it.',
    APPROVED: 'This purchase order is approved, so it cannot change. Revise it to change it.',
    ISSUED:
      'This purchase order was sent to the vendor, so it cannot change. Revise it to change it.',
    CLOSED: 'This purchase order is closed, so it cannot change.',
    REJECTED: 'This purchase order was rejected, so it cannot change.',
    CANCELLED: 'This purchase order was cancelled, so it cannot change.',
  };
  return conflict(PO_ERROR_CODES.locked, why[status]);
}

function notYours(
  message = 'Only the person who raised this purchase order, or Purchase, can change it.',
) {
  return apiError(HttpStatus.FORBIDDEN, PO_ERROR_CODES.notYours, message);
}

function invalid(problems: string[]) {
  return apiError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Some fields are missing or invalid.',
    problems,
  );
}

function refused(message: string) {
  return apiError(HttpStatus.FORBIDDEN, 'APPROVAL_REFUSED', message);
}

function toLineView(r: LineRow, hideRates = false): PoLineView {
  return {
    id: r.id,
    position: r.position,
    description: r.description,
    unit: r.unit,
    quantity: qtyOf(r.quantity),
    rate: hideRates ? null : str(r.ratePaise),
    discountBp: hideRates ? null : r.discountBp,
    gstRateBp: hideRates ? null : r.gstRateBp,
    taxable: hideRates ? null : str(r.taxablePaise),
    tax: hideRates ? null : str(r.taxPaise),
    total: hideRates ? null : str(r.totalPaise),
    costCodeId: r.costCodeId,
    costCode: r.costCode?.code ?? null,
    costCodeName: r.costCode?.name ?? null,
    indentLineId: r.indentLineId,
    indentNumber: r.indentLine?.indent.number ?? null,
    indentLinePosition: r.indentLine?.position ?? null,
    rfqAwardId: r.rfqAwardId,
    rfqNumber: r.rfqAward?.rfq.number ?? null,
    remarks: r.remarks,
  };
}

interface StoredBudgetCheck {
  hasBaseline: boolean;
  overBudget: boolean;
  rows: {
    costCodeId: string;
    code: string | null;
    name: string | null;
    budget: string;
    committed: string;
    thisOrder: string;
    remaining: string;
    status: 'within' | 'over' | 'no_budget';
  }[];
}

/** Money of one line for a supply type (null figures while the rate or GST rate is missing). */
function moneyData(
  quantity: string,
  rate: Paise | null,
  discountBp: number,
  gstRateBp: number | null,
  supply: SupplyType,
) {
  if (rate === null || gstRateBp === null) {
    return {
      taxablePaise: null,
      cgstPaise: null,
      sgstPaise: null,
      igstPaise: null,
      taxPaise: null,
      totalPaise: null,
    };
  }
  const m = poLineMoney(quantity, rate, discountBp, gstRateBp, supply);
  return {
    taxablePaise: m.taxable as bigint,
    cgstPaise: m.cgst as bigint,
    sgstPaise: m.sgst as bigint,
    igstPaise: m.igst as bigint,
    taxPaise: m.tax as bigint,
    totalPaise: m.total as bigint,
  };
}

/**
 * Purchase orders (Phase 12): drafted by Purchase (`purchase_orders` create; others' drafts with
 * edit), checked against the budget, numbered and submitted under the dated PO approval limits,
 * then sent to the vendor, tracked against the expected delivery date, revised, closed or
 * cancelled. Database triggers keep submitted and decided orders still.
 */
@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalRulesService,
    private readonly numbering: NumberingService,
    private readonly budgets: BudgetService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private label(row: Pick<Row, 'number' | 'revision' | 'project'>): string {
    return (
      poLabel(row.number, row.revision) ?? `Draft purchase order of project ${row.project.code}`
    );
  }

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  /** Stores may see order quantities for receiving; prices stay hidden at the API boundary. */
  private hideRates(auth: Authenticated): boolean {
    return (
      hasGrant(auth.role.grants, 'stock', 'approve') &&
      !hasGrant(auth.role.grants, 'purchase_orders', 'edit') &&
      !hasGrant(auth.role.grants, 'purchase_orders', 'approve')
    );
  }

  private summary(row: Row, dueSoonDays: number, lineCount?: number, hideRates = false): PoSummary {
    const status = STATUS[row.status];
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      projectName: row.project.name,
      number: row.number,
      revision: row.revision,
      status,
      vendorId: row.vendorId,
      vendorName: row.vendor?.tallyName ?? null,
      blockId: row.blockId,
      blockName: row.block?.name ?? null,
      expectedDelivery: isoOf(row.expectedDelivery),
      deliveryState: poDeliveryState(
        status,
        isoOf(row.expectedDelivery),
        this.today(),
        dueSoonDays,
      ),
      taxable: hideRates ? null : row.taxablePaise.toString(),
      tax: hideRates ? null : row.taxPaise.toString(),
      total: hideRates ? null : row.totalPaise.toString(),
      lineCount: lineCount ?? row._count?.lines ?? 0,
      overBudget: row.overBudget,
      poDate: row.poDate ? isoOf(row.poDate) : null,
      createdById: row.createdById,
      createdByName: row.createdByName,
      createdAt: row.createdAt.toISOString(),
      submittedByName: row.submittedByName,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      issuedOn: row.issuedOn ? isoOf(row.issuedOn) : null,
      issuedMethod: (row.issuedMethod as PoIssueMethod | null) ?? null,
      acknowledgedOn: row.acknowledgedOn ? isoOf(row.acknowledgedOn) : null,
      closedByName: row.closedByName,
      closedAt: row.closedAt?.toISOString() ?? null,
      reason: row.reason,
      nextRoleNames: [],
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async summaryOf(db: Db, row: Row): Promise<PoSummary> {
    const settings = await purchaseSettingsOf(db);
    const count = await db.purchaseOrderLine.count({ where: { poId: row.id } });
    const next = await this.nextRolesFor([row]);
    return {
      ...this.summary(row, settings.poDueSoonDays, count),
      nextRoleNames: next.get(row.id) ?? [],
    };
  }

  /**
   * The order if its project is visible, else 404. With lock, the project row and then the order
   * row are locked (always in that order; indents lock the same project row), so two budget
   * checks of one project never run side by side.
   */
  private async find(db: Db, auth: Authenticated, id: string, lock = false): Promise<Row> {
    if (!UUID.test(id)) throw poNotFound();
    const seen = await db.purchaseOrder.findUnique({ where: { id }, select: { projectId: true } });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw poNotFound();
    if (lock) {
      await (db as Tx)
        .$queryRaw`SELECT id FROM projects WHERE id = ${seen.projectId}::uuid FOR NO KEY UPDATE`;
      await (db as Tx)
        .$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const row = await db.purchaseOrder.findUnique({ where: { id }, include: WITH_HEAD });
    if (!row) throw poNotFound();
    return row;
  }

  private assertFresh(row: PurchaseOrder, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw conflict(
        PO_ERROR_CODES.stale,
        'Someone else changed this purchase order after you opened it. Reload and try again.',
      );
    }
  }

  private mayWork(auth: Authenticated, row: PurchaseOrder): boolean {
    return (
      hasGrant(auth.role.grants, 'purchase_orders', 'create') &&
      (row.createdById === auth.user.id || hasGrant(auth.role.grants, 'purchase_orders', 'edit'))
    );
  }

  private async lockDraft(
    tx: Tx,
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<Row> {
    const row = await this.find(tx, auth, id, true);
    if (!this.mayWork(auth, row)) throw notYours();
    if (row.status !== 'DRAFT') throw locked(row.status);
    this.assertFresh(row, expectedUpdatedAt);
    return row;
  }

  /** A numbered order at a stage only Purchase moves on (`purchase_orders` edit). */
  private async lockForPurchase(
    tx: Tx,
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    allowed: PurchaseOrder['status'][],
    what: string,
  ): Promise<Row> {
    const row = await this.find(tx, auth, id, true);
    if (!hasGrant(auth.role.grants, 'purchase_orders', 'edit')) {
      throw notYours(`Only Purchase can ${what}.`);
    }
    if (!allowed.includes(row.status)) {
      throw conflict(
        PO_ERROR_CODES.moveRefused,
        `This purchase order is ${STATUS[row.status] === 'issued' ? 'sent to the vendor' : STATUS[row.status]}, so you cannot ${what} now.`,
      );
    }
    this.assertFresh(row, expectedUpdatedAt);
    return row;
  }

  private stamp(row: PurchaseOrder): Date {
    const now = this.clock.now();
    return now.getTime() > row.updatedAt.getTime() ? now : new Date(row.updatedAt.getTime() + 1);
  }

  private async codesOf(db: Db, projectId: string) {
    const rows = await db.costCode.findMany({
      where: { OR: [{ projectId: null }, { projectId }] },
    });
    return new Map(describeCostCodes(rows).map((c) => [c.id, c]));
  }

  private codeProblem(
    codes: Map<string, { usable: boolean }>,
    costCodeId: string,
    field: string,
  ): string | null {
    const c = codes.get(costCodeId);
    if (!c) return `${field}: There is no such cost code in this project.`;
    if (!c.usable)
      return `${field}: This cost code is a heading or switched off; use a code under it.`;
    return null;
  }

  private assertProjectOpen(status: string, code: string): void {
    if (status === 'ON_HOLD' || status === 'COMPLETED') {
      throw conflict(
        PO_ERROR_CODES.createRefused,
        `Project ${code} is ${status === 'ON_HOLD' ? 'on hold' : 'completed'}, so it takes no new purchase orders.`,
      );
    }
  }

  private deliveryProblem(date: IsoDate): string | null {
    const today = this.today();
    if (date < today) return 'expectedDelivery: Choose today or a later date.';
    if (date > addDays(today, PO_DELIVERY_MAX_DAYS)) {
      return 'expectedDelivery: Choose a date within two years.';
    }
    return null;
  }

  private async blockProblem(db: Db, projectId: string, blockId: string): Promise<string | null> {
    const block = await db.projectBlock.findFirst({ where: { id: blockId, projectId } });
    if (!block) return 'blockId: There is no such block in this project.';
    if (!block.active) return 'blockId: This block is switched off.';
    return null;
  }

  /** A vendor that can be ordered from: an active creditor, not merged away. */
  private async vendorProblem(db: Db, vendorId: string): Promise<string | null> {
    const v = await db.party.findUnique({ where: { id: vendorId } });
    if (!v) return 'vendorId: There is no such party.';
    if (v.mergedIntoId) return 'vendorId: This party was merged into another; choose that one.';
    if (!v.active) return 'vendorId: This party is switched off.';
    if (!v.isCreditor) return 'vendorId: This party is not a creditor.';
    return null;
  }

  /** Where the goods are supplied: the project's state, else the company's (null if neither). */
  private async placeOfSupply(db: Db, projectId: string): Promise<string | null> {
    const project = await db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { stateCode: true },
    });
    if (project.stateCode) return project.stateCode;
    const company = await db.companyProfile.findUnique({
      where: { id: 1 },
      select: { stateCode: true },
    });
    return company?.stateCode ?? null;
  }

  private async supplyOf(db: Db, row: Pick<PurchaseOrder, 'projectId' | 'vendorId'>) {
    const place = await this.placeOfSupply(db, row.projectId);
    const vendor = row.vendorId
      ? await db.party.findUnique({
          where: { id: row.vendorId },
          select: { stateCode: true, gstin: true },
        })
      : null;
    return { place, ...poSupplyType(vendor ?? { stateCode: null, gstin: null }, place) };
  }

  /**
   * Work every line's money out again for the current supply type, add up the totals and move
   * updatedAt on (drafts only: lines of other orders never change).
   */
  private async recompute(tx: Tx, id: string): Promise<Row> {
    const row = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
    const { place, supply } = await this.supplyOf(tx, row);
    const lines = await tx.purchaseOrderLine.findMany({ where: { poId: id } });
    const figures = [];
    for (const l of lines) {
      const data = moneyData(
        qtyOf(l.quantity),
        l.ratePaise as Paise | null,
        l.discountBp,
        l.gstRateBp,
        supply,
      );
      if (
        data.totalPaise !== l.totalPaise ||
        data.taxPaise !== l.taxPaise ||
        data.cgstPaise !== l.cgstPaise ||
        data.igstPaise !== l.igstPaise ||
        data.taxablePaise !== l.taxablePaise
      ) {
        await tx.purchaseOrderLine.update({ where: { id: l.id }, data });
      }
      if (data.totalPaise !== null) {
        figures.push({
          taxable: data.taxablePaise as Paise,
          cgst: data.cgstPaise as Paise,
          sgst: data.sgstPaise as Paise,
          igst: data.igstPaise as Paise,
          tax: data.taxPaise as Paise,
          total: data.totalPaise as Paise,
        });
      }
    }
    const t = poTotals(figures);
    return tx.purchaseOrder.update({
      where: { id },
      data: {
        supplyType: supply,
        placeOfSupply: place,
        taxablePaise: t.taxable,
        cgstPaise: t.cgst,
        sgstPaise: t.sgst,
        igstPaise: t.igst,
        taxPaise: t.tax,
        totalPaise: t.total,
        updatedAt: this.stamp(row),
      },
      include: WITH_HEAD,
    });
  }

  /** Line rows to insert (normalised unit, three-decimal quantity, money), or problems. */
  private lineData(
    codes: Map<string, { usable: boolean }>,
    lines: readonly (PoLineInput & { indentLineId?: string | null; rfqAwardId?: string | null })[],
    startAt: number,
    supply: SupplyType,
    problems: string[],
  ) {
    return lines.map((l, i) => {
      const field = `lines.${i}`;
      if (l.costCodeId) {
        const p = this.codeProblem(codes, l.costCodeId, `${field}.costCodeId`);
        if (p) problems.push(p);
      }
      const quantity = quantityText(quantityUnits(l.quantity).units);
      const rate = l.rate === null ? null : (BigInt(l.rate) as Paise);
      const money = moneyData(quantity, rate, l.discountBp, l.gstRateBp, supply);
      if (money.totalPaise !== null && money.totalPaise > PO_AMOUNT_MAX_PAISE) {
        problems.push(`${field}.quantity: Quantity times rate is too large for one line.`);
      }
      return {
        position: startAt + i + 1,
        description: l.description,
        unit: normalizeUnit(l.unit),
        quantity: new Prisma.Decimal(quantity),
        ratePaise: rate,
        discountBp: l.discountBp,
        gstRateBp: l.gstRateBp,
        ...money,
        costCodeId: l.costCodeId,
        indentLineId: l.indentLineId ?? null,
        rfqAwardId: l.rfqAwardId ?? null,
        remarks: l.remarks ?? null,
      };
    });
  }

  private async gstVersions(db: Db): Promise<GstRateVersion[]> {
    return gstRateVersionsOf(db);
  }

  // ---- budget -------------------------------------------------------------------------------

  /** This order's lines ordering against indent lines: quantity per indent line. */
  private orderedHere(lines: PurchaseOrderLine[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const l of lines) {
      if (!l.indentLineId) continue;
      out.set(l.indentLineId, addQuantities(out.get(l.indentLineId) ?? '0', qtyOf(l.quantity)));
    }
    return out;
  }

  private async budgetCheck(
    db: Db,
    row: Row,
    lines: PurchaseOrderLine[],
  ): Promise<IndentBudgetCheck> {
    const gstRule = (await purchaseSettingsOf(db)).poGstInBudget;
    const includeGst =
      gstRule === 'always' || (gstRule === 'by_project_type' && row.project.type === 'DEVELOPMENT');
    const mine = indentAmountsByCode(
      lines.map((l) => ({
        costCodeId: l.costCodeId,
        amount: includeGst ? (l.totalPaise as Paise | null) : (l.taxablePaise as Paise | null),
      })),
    );
    const { estimateId, amounts } = await this.budgets.baselineByCostCode(row.projectId, db);
    const committed = await committedByCode(
      db,
      row.projectId,
      [...mine.keys()],
      { poId: row.id },
      this.orderedHere(lines),
    );
    return indentBudgetCheck(mine, amounts, committed, estimateId !== null);
  }

  private async storeCheck(db: Db, check: IndentBudgetCheck): Promise<StoredBudgetCheck> {
    const codes = await db.costCode.findMany({
      where: { id: { in: check.rows.map((r) => r.costCodeId) } },
      select: { id: true, code: true, name: true },
    });
    const byId = new Map(codes.map((c) => [c.id, c]));
    return {
      hasBaseline: check.hasBaseline,
      overBudget: check.overBudget,
      rows: check.rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: byId.get(r.costCodeId)?.code ?? null,
        name: byId.get(r.costCodeId)?.name ?? null,
        budget: r.budget.toString(),
        committed: r.committed.toString(),
        thisOrder: r.thisIndent.toString(),
        remaining: r.remaining.toString(),
        status: r.status,
      })),
    };
  }

  private budgetView(
    auth: Authenticated,
    stored: StoredBudgetCheck,
    hideRates = false,
  ): PoBudgetView {
    const visible = hasGrant(auth.role.grants, 'estimates', 'view');
    return {
      hasBaseline: stored.hasBaseline,
      overBudget: stored.overBudget,
      amountsVisible: visible,
      rows: stored.rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: r.code,
        name: r.name,
        budget: visible ? r.budget : null,
        committed: visible ? r.committed : null,
        thisOrder: hideRates ? null : r.thisOrder,
        remaining: visible ? r.remaining : null,
        status: r.status,
      })),
    };
  }

  // ---- indent links -------------------------------------------------------------------------

  /**
   * For each line from an indent: what that indent line still has open for this line, i.e. its
   * quantity less what other live orders and this order's OTHER lines already order. Also whether
   * the indent is still approved.
   */
  private async indentState(
    db: Db,
    row: PurchaseOrder,
    lines: PurchaseOrderLine[],
  ): Promise<Map<string, { open: string; approved: boolean }>> {
    const out = new Map<string, { open: string; approved: boolean }>();
    const ids = [...new Set(lines.map((l) => l.indentLineId).filter((x): x is string => !!x))];
    if (ids.length === 0) return out;
    const indentLines = await db.indentLine.findMany({
      where: { id: { in: ids } },
      select: { id: true, quantity: true, indent: { select: { status: true, projectId: true } } },
    });
    const byId = new Map(indentLines.map((l) => [l.id, l]));
    const elsewhere = await orderedByIndentLine(db, ids, row.id);
    for (const l of lines) {
      if (!l.indentLineId) continue;
      const il = byId.get(l.indentLineId);
      if (!il) continue;
      let used = elsewhere.get(l.indentLineId) ?? '0';
      for (const other of lines) {
        if (other.id !== l.id && other.indentLineId === l.indentLineId) {
          used = addQuantities(used, qtyOf(other.quantity));
        }
      }
      out.set(l.id, {
        open: openQuantity(qtyOf(il.quantity), used),
        approved: il.indent.status === 'APPROVED' && il.indent.projectId === row.projectId,
      });
    }
    return out;
  }

  private async problemsOf(
    db: Db,
    row: PurchaseOrder,
    lines: PurchaseOrderLine[],
  ): Promise<string[]> {
    const codes = await this.codesOf(db, row.projectId);
    const vendor = row.vendorId ? await db.party.findUnique({ where: { id: row.vendorId } }) : null;
    const versions = await this.gstVersions(db);
    const indents = await this.indentState(db, row, lines);
    const problems = poSubmitProblems(
      {
        vendor: vendor
          ? { isCreditor: vendor.isCreditor, active: vendor.active, merged: !!vendor.mergedIntoId }
          : null,
        lines: lines.map((l) => ({
          position: l.position,
          costCodeId: l.costCodeId,
          quantity: qtyOf(l.quantity),
          rate: l.ratePaise as Paise | null,
          gstRateBp: l.gstRateBp,
          openOnIndent: indents.get(l.id)?.open ?? null,
        })),
        expectedDelivery: isoOf(row.expectedDelivery),
        today: this.today(),
        gstRatesBp: gstRatesOn(versions, this.today()),
        total: row.totalPaise as Paise,
      },
      (codeId) => {
        const c = codes.get(codeId);
        return c === undefined ? undefined : c.usable ? 'usable' : 'not_usable';
      },
    );
    if (vendor) {
      const supply = await this.supplyOf(db, row);
      if (supply.place === null) {
        problems.push(
          "Set the project's state (or the company's state) so GST can be split correctly.",
        );
      } else if (!supply.vendorStateKnown) {
        problems.push(
          "Set the vendor's state or GSTIN in the party master so GST can be split correctly.",
        );
      }
    }
    for (const l of lines) {
      const s = indents.get(l.id);
      if (l.indentLineId && s && !s.approved && row.revision === 0) {
        problems.push(`Line ${l.position}: its indent is no longer approved; remove the line.`);
      }
    }
    return problems;
  }

  // ---- read ---------------------------------------------------------------------------------

  private listWhere(auth: Authenticated, q: PoListQuery): Prisma.PurchaseOrderWhereInput {
    const today = dateOf(this.today());
    return {
      project: this.access.projectWhere(auth),
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.status ? { status: STATUS_DB[q.status] } : {}),
      ...(q.overdue
        ? { status: { in: ['APPROVED', 'ISSUED'] }, expectedDelivery: { lt: today } }
        : {}),
    };
  }

  async list(auth: Authenticated, q: PoListQuery): Promise<PoSummary[]> {
    if (q.projectId) await this.access.assertVisible(auth, q.projectId);
    if (q.overdue && q.status && q.status !== 'approved' && q.status !== 'issued') return [];
    const where = this.listWhere(auth, q);
    if (q.overdue && q.status) where.status = STATUS_DB[q.status];
    const rows = await this.prisma.purchaseOrder.findMany({
      where,
      include: { ...WITH_HEAD, _count: { select: { lines: true } } },
      orderBy: [{ createdAt: 'desc' }],
      take: 2000,
    });
    const settings = await purchaseSettingsOf(this.prisma);
    const next = await this.nextRolesFor(rows);
    return rows.map((r) => ({
      ...this.summary(r, settings.poDueSoonDays, undefined, this.hideRates(auth)),
      nextRoleNames: next.get(r.id) ?? [],
    }));
  }

  private async nextRolesFor(rows: PurchaseOrder[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const pending = rows.filter((r) => r.status === 'SUBMITTED');
    if (pending.length === 0) return out;
    const given = await this.prisma.purchaseOrderApproval.findMany({
      where: { poId: { in: pending.map((r) => r.id) } },
    });
    const policies = new Map<string, Awaited<ReturnType<ApprovalRulesService['policyOn']>>>();
    for (const r of pending) {
      const date = isoOf(r.poDate!);
      let found = policies.get(date);
      if (!found) {
        try {
          found = await this.approvals.policyOn(PO_SUBJECT, date);
        } catch {
          continue;
        }
        policies.set(date, found);
      }
      const names = new Map(found.roleNames);
      const state = approvalState(found.policy, r.routeAmountPaise as Paise, {
        makerUserId: r.submittedById ?? '',
        approvals: given
          .filter((g) => g.poId === r.id && g.round === r.round)
          .map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
      });
      if (state.status === 'pending')
        out.set(
          r.id,
          state.roleKeys.map((k) => names.get(k) ?? k),
        );
    }
    return out;
  }

  private async partyBlocks(
    row: PurchaseOrder,
  ): Promise<{ vendor: PoPartyBlock | null; company: PoPartyBlock }> {
    const v = row.vendorId
      ? await this.prisma.party.findUnique({ where: { id: row.vendorId } })
      : null;
    const c = await this.prisma.companyProfile.findUnique({ where: { id: 1 } });
    const branding = await this.prisma.branding.findUnique({ where: { id: 1 } });
    const join = (...parts: (string | null | undefined)[]) =>
      parts.filter((p) => p && p.trim()).join(', ') || null;
    return {
      vendor: v
        ? {
            name: v.legalName,
            gstin: v.gstin,
            address: join(v.address, v.city, v.pinCode),
            stateCode: v.stateCode ?? (v.gstin ? v.gstin.slice(0, 2) : null),
            phone: v.phone,
            email: v.email,
          }
        : null,
      company: c
        ? {
            name: c.legalName,
            gstin: c.gstin,
            address: join(c.addressLine1, c.addressLine2, c.city, c.pinCode),
            stateCode: c.stateCode,
            phone: c.phone,
            email: c.email,
          }
        : {
            name: branding?.companyName ?? 'Company name',
            gstin: null,
            address: null,
            stateCode: null,
            phone: null,
            email: null,
          },
    };
  }

  private async history(id: string): Promise<PoHistoryEntry[]> {
    const rows = await this.prisma.auditEvent.findMany({
      where: { entityType: 'purchase_order', entityId: id },
      orderBy: { seq: 'asc' },
      take: 200,
      select: { occurredAt: true, actorName: true, summary: true },
    });
    return rows.map((r) => ({
      at: r.occurredAt.toISOString(),
      userName: r.actorName,
      summary: r.summary,
    }));
  }

  async get(auth: Authenticated, id: string): Promise<PoDetail> {
    const row = await this.find(this.prisma, auth, id);
    const lines = await this.prisma.purchaseOrderLine.findMany({
      where: { poId: id },
      include: WITH_LINE,
      orderBy: { position: 'asc' },
    });
    const settings = await purchaseSettingsOf(this.prisma);
    const stored = row.budgetCheck as unknown as StoredBudgetCheck | null;
    const draftLike = row.status === 'DRAFT' || row.status === 'SUBMITTED';
    const live =
      draftLike || stored === null
        ? await this.storeCheck(this.prisma, await this.budgetCheck(this.prisma, row, lines))
        : stored;
    let submitProblems: string[] = [];
    if (row.status === 'DRAFT') {
      submitProblems = await this.problemsOf(this.prisma, row, lines);
      if (settings.poOverBudget === 'block' && live.overBudget && submitProblems.length === 0) {
        submitProblems.push(
          'The order is over budget, and over-budget orders cannot be submitted (Admin > Settings > Purchase).',
        );
      }
    }
    const supply = await this.supplyOf(this.prisma, row);
    const approval = await this.approvalView(auth, row);
    const versions = await this.gstVersions(this.prisma);
    const revisions = await this.prisma.purchaseOrderRevision.findMany({
      where: { poId: id },
      orderBy: { revision: 'asc' },
    });
    const g = auth.role.grants;
    const isDraft = row.status === 'DRAFT';
    const mine = this.mayWork(auth, row);
    const purchase = hasGrant(g, 'purchase_orders', 'edit');
    const open = row.status === 'APPROVED' || row.status === 'ISSUED';
    const hideRates = this.hideRates(auth);
    return {
      ...this.summary(row, settings.poDueSoonDays, lines.length, hideRates),
      nextRoleNames: approval?.nextRoleNames ?? [],
      deliveryAddress: row.deliveryAddress,
      contactName: row.contactName,
      contactPhone: row.contactPhone,
      paymentTerms: row.paymentTerms,
      terms: row.terms,
      notes: row.notes,
      issuedNote: row.issuedNote,
      acknowledgedNote: row.acknowledgedNote,
      // Drafts show the supply as it stands now; others as stored with the order.
      supply: isDraft ? supply.supply : (row.supplyType as SupplyType),
      placeOfSupply: isDraft ? supply.place : row.placeOfSupply,
      vendorStateKnown: supply.vendorStateKnown,
      cgst: hideRates ? null : row.cgstPaise.toString(),
      sgst: hideRates ? null : row.sgstPaise.toString(),
      igst: hideRates ? null : row.igstPaise.toString(),
      ...(await this.partyBlocks(row)),
      lines: lines.map((line) => toLineView(line, hideRates)),
      budget: this.budgetView(auth, live, hideRates),
      budgetAtSubmit: stored ? this.budgetView(auth, stored, hideRates) : null,
      overBudgetReason: row.overBudgetReason,
      overBudgetRule: settings.poOverBudget,
      gstRatesBp: [...(gstRatesOn(versions, this.today()) ?? [])],
      submitProblems,
      approval: hideRates ? null : approval,
      revisions: revisions.map((r) => ({
        revision: r.revision,
        total: hideRates ? null : r.totalPaise.toString(),
        reason: r.reason,
        createdByName: r.createdByName,
        createdAt: r.createdAt.toISOString(),
      })),
      history: await this.history(id),
      can: {
        edit: isDraft && mine,
        submit: isDraft && mine,
        withdraw:
          row.status === 'SUBMITTED' &&
          hasGrant(g, 'purchase_orders', 'create') &&
          (row.submittedById === auth.user.id || purchase) &&
          (approval?.given.length ?? 0) === 0,
        delete:
          isDraft &&
          row.number === null &&
          hasGrant(g, 'purchase_orders', 'create') &&
          (row.createdById === auth.user.id || hasGrant(g, 'purchase_orders', 'delete')),
        cancel: this.mayCancel(auth, row),
        issue: row.status === 'APPROVED' && purchase,
        acknowledge: row.status === 'ISSUED' && purchase,
        reschedule: open && purchase,
        revise: open && purchase,
        close: row.status === 'ISSUED' && purchase,
        export: hasGrant(g, 'purchase_orders', 'export'),
      },
    };
  }

  /**
   * Cancel: a numbered draft (returned, withdrawn or a revision) by whoever may work on it; an
   * approved or sent order by Purchase (edit) or an approver.
   */
  private mayCancel(auth: Authenticated, row: PurchaseOrder): boolean {
    const g = auth.role.grants;
    if (row.status === 'DRAFT') return row.number !== null && this.mayWork(auth, row);
    if (row.status === 'APPROVED' || row.status === 'ISSUED') {
      return hasGrant(g, 'purchase_orders', 'edit') || hasGrant(g, 'purchase_orders', 'approve');
    }
    return false;
  }

  private async givenIn(db: Db, row: PurchaseOrder): Promise<PurchaseOrderApproval[]> {
    return db.purchaseOrderApproval.findMany({
      where: { poId: row.id, round: row.round },
      orderBy: { step: 'asc' },
    });
  }

  private async approvalView(
    auth: Authenticated,
    row: PurchaseOrder,
  ): Promise<PoApprovalView | null> {
    if (row.status === 'DRAFT' || !row.poDate || row.routeAmountPaise === null) return null;
    if (row.status === 'CANCELLED' && row.approvedAt === null) return null;
    const date = isoOf(row.poDate);
    const given = await this.givenIn(this.prisma, row);
    const amount = row.routeAmountPaise as Paise;
    let found: Awaited<ReturnType<ApprovalRulesService['policyOn']>>;
    try {
      found = await this.approvals.policyOn(PO_SUBJECT, date);
    } catch {
      return null;
    }
    const roleNames = new Map(found.roleNames);
    for (const g of given) roleNames.set(g.roleKey, g.roleName);
    const name = (k: string) => roleNames.get(k) ?? k;
    const ctx = {
      makerUserId: row.submittedById ?? '',
      approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
    };
    const pending = row.status === 'SUBMITTED';
    const state = pending ? approvalState(found.policy, amount, ctx) : null;
    const mayApproveModule = hasGrant(auth.role.grants, 'purchase_orders', 'approve');
    const refusal: string | null = !pending
      ? row.status === 'REJECTED'
        ? 'This purchase order was rejected.'
        : row.status === 'CANCELLED'
          ? 'This purchase order was cancelled.'
          : APPROVAL_REFUSALS.alreadyApproved
      : !mayApproveModule
        ? APPROVAL_REFUSALS.notYourLevel
        : this.refusalFor(found.policy, amount, row, ctx, {
            userId: auth.user.id,
            roleKey: auth.role.key,
          });
    return {
      amount: row.totalPaise.toString(),
      routeAmount: amount.toString(),
      topApproverForBudget: amount !== row.totalPaise,
      date,
      mode: found.policy.mode,
      steps: approvalRoute(found.policy, amount).map((s) => ({ roleNames: s.roleKeys.map(name) })),
      given: given.map((g) => ({
        step: g.step,
        userName: g.userName,
        roleName: g.roleName,
        note: g.note,
        at: g.createdAt.toISOString(),
      })),
      nextRoleNames: state && state.status === 'pending' ? state.roleKeys.map(name) : [],
      mayApprove: refusal === null,
      mayDecide:
        mayApproveModule &&
        pending &&
        (found.policy.selfApproval ||
          (row.createdById !== auth.user.id && row.submittedById !== auth.user.id)) &&
        (found.id !== row.approvalPolicyId ||
          (state !== null && state.status === 'pending' && state.roleKeys.includes(auth.role.key))),
      refusal,
    };
  }

  private refusalFor(
    policy: Parameters<typeof approvalRefusal>[0],
    amount: Paise,
    row: PurchaseOrder,
    ctx: { makerUserId: string; approvals: GivenApproval[] },
    approver: GivenApproval,
  ): string | null {
    const r = approvalRefusal(policy, amount, ctx, approver);
    if (r) return APPROVAL_REFUSALS[r];
    if (!policy.selfApproval && row.createdById === approver.userId) {
      return APPROVAL_REFUSALS.ownDocument;
    }
    return null;
  }

  /** Approved indents of a project with lines still open to order (for "add from indent"). */
  async orderableIndents(auth: Authenticated, projectId: string): Promise<OrderableIndentView[]> {
    await this.access.assertVisible(auth, projectId);
    const indents = await this.prisma.indent.findMany({
      where: { projectId, status: 'APPROVED' },
      include: {
        lines: {
          include: { costCode: { select: { code: true } } },
          orderBy: { position: 'asc' },
        },
      },
      orderBy: { approvedAt: 'desc' },
      take: 200,
    });
    const ordered = await orderedByIndentLine(
      this.prisma,
      indents.flatMap((i) => i.lines.map((l) => l.id)),
    );
    const out: OrderableIndentView[] = [];
    for (const i of indents) {
      const lines = i.lines
        .map((l) => {
          const done = ordered.get(l.id) ?? '0.000';
          return {
            id: l.id,
            position: l.position,
            description: l.description,
            unit: l.unit,
            quantity: qtyOf(l.quantity),
            ordered: done,
            open: openQuantity(qtyOf(l.quantity), done),
            rate: str(l.ratePaise),
            costCodeId: l.costCodeId,
            costCode: l.costCode?.code ?? null,
          };
        })
        .filter((l) => quantityUnits(l.open).units > 0n);
      if (lines.length) {
        out.push({ id: i.id, number: i.number!, requiredBy: isoOf(i.requiredBy), lines });
      }
    }
    return out;
  }

  // ---- create and edit ----------------------------------------------------------------------

  async create(auth: Authenticated, req: CreatePoRequest): Promise<PoSummary> {
    const project = await this.access.assertVisible(auth, req.projectId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${req.projectId}::uuid FOR NO KEY UPDATE`;
      const fresh = await tx.project.findUniqueOrThrow({ where: { id: req.projectId } });
      this.assertProjectOpen(fresh.status, fresh.code);
      const problems: string[] = [];
      const dateProblem = this.deliveryProblem(req.expectedDelivery);
      if (dateProblem) problems.push(dateProblem);
      if (req.blockId) {
        const p = await this.blockProblem(tx, req.projectId, req.blockId);
        if (p) problems.push(p);
      }
      let creditDays: number | null = null;
      if (req.vendorId) {
        const p = await this.vendorProblem(tx, req.vendorId);
        if (p) problems.push(p);
        creditDays =
          (await tx.party.findUnique({ where: { id: req.vendorId } }))?.creditPeriodDays ?? null;
      }
      const lines = req.lines ?? [];
      const { supply } = await this.supplyOf(tx, {
        projectId: req.projectId,
        vendorId: req.vendorId ?? null,
      });
      let data: ReturnType<PurchaseOrdersService['lineData']> = [];
      if (lines.length) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
        data = this.lineData(await this.codesOf(tx, req.projectId), lines, 0, supply, problems);
      }
      if (problems.length) throw invalid(problems);
      const settings = await purchaseSettingsOf(tx);
      const created = await tx.purchaseOrder.create({
        data: {
          projectId: req.projectId,
          blockId: req.blockId ?? null,
          vendorId: req.vendorId ?? null,
          expectedDelivery: dateOf(req.expectedDelivery),
          deliveryAddress:
            req.deliveryAddress !== undefined ? req.deliveryAddress : fresh.siteAddress,
          contactName: req.contactName ?? null,
          contactPhone: req.contactPhone ?? null,
          paymentTerms:
            req.paymentTerms !== undefined
              ? req.paymentTerms
              : creditDays
                ? `Within ${creditDays} days of the bill`
                : null,
          terms: req.terms !== undefined ? req.terms : settings.poTerms || null,
          notes: req.notes ?? null,
          placeOfSupply: await this.placeOfSupply(tx, req.projectId),
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
        },
      });
      if (data.length) {
        await tx.purchaseOrderLine.createMany({
          data: data.map((d) => ({ ...d, poId: created.id })),
        });
      }
      const saved = await this.recompute(tx, created.id);
      await this.audit.record(
        {
          event: 'po.created',
          area: 'purchase_orders',
          summary: `Started a purchase order for project ${project.code}${saved.vendor ? ` to ${saved.vendor.tallyName}` : ''}`,
          entityType: 'purchase_order',
          entityId: created.id,
          entityLabel: this.label(saved),
          projectId: req.projectId,
          details: { vendorId: req.vendorId ?? null, lines: data.length },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  async update(auth: Authenticated, id: string, req: UpdatePoRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const problems: string[] = [];
      const data: Prisma.PurchaseOrderUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      const text = (
        field:
          'deliveryAddress' | 'contactName' | 'contactPhone' | 'paymentTerms' | 'terms' | 'notes',
      ) => {
        const v = req[field];
        if (v !== undefined && v !== row[field]) {
          data[field] = v;
          changes.push({ field, from: row[field], to: v });
        }
      };
      if (
        req.expectedDelivery !== undefined &&
        req.expectedDelivery !== isoOf(row.expectedDelivery)
      ) {
        const p = this.deliveryProblem(req.expectedDelivery);
        if (p) problems.push(p);
        data.expectedDelivery = dateOf(req.expectedDelivery);
        changes.push({
          field: 'expectedDelivery',
          from: isoOf(row.expectedDelivery),
          to: req.expectedDelivery,
        });
      }
      if (req.blockId !== undefined && req.blockId !== row.blockId) {
        if (req.blockId) {
          const p = await this.blockProblem(tx, row.projectId, req.blockId);
          if (p) problems.push(p);
        }
        data.blockId = req.blockId;
        changes.push({ field: 'block', from: row.blockId, to: req.blockId });
      }
      let vendorChanged = false;
      if (req.vendorId !== undefined && req.vendorId !== row.vendorId) {
        if (req.vendorId) {
          const p = await this.vendorProblem(tx, req.vendorId);
          if (p) problems.push(p);
        }
        data.vendorId = req.vendorId;
        vendorChanged = true;
        changes.push({ field: 'vendor', from: row.vendorId, to: req.vendorId });
        if (req.paymentTerms === undefined && !row.paymentTerms && req.vendorId) {
          const v = await tx.party.findUnique({ where: { id: req.vendorId } });
          if (v?.creditPeriodDays)
            data.paymentTerms = `Within ${v.creditPeriodDays} days of the bill`;
        }
      }
      text('deliveryAddress');
      text('contactName');
      text('contactPhone');
      text('paymentTerms');
      text('terms');
      text('notes');
      if (problems.length) throw invalid(problems);
      if (changes.length === 0) return this.summaryOf(tx, row);
      await tx.purchaseOrder.update({ where: { id }, data });
      // A new vendor may change the supply type, and with it every line's GST.
      const saved = await this.recompute(tx, id);
      await this.audit.record(
        {
          event: 'po.updated',
          area: 'purchase_orders',
          summary: `Changed ${this.label(row)}${vendorChanged && saved.vendor ? `: vendor ${saved.vendor.tallyName}` : ''}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes,
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  private async assertRoom(tx: Tx, id: string, adding: number): Promise<number> {
    const count = await tx.purchaseOrderLine.count({ where: { poId: id } });
    if (count + adding > PO_MAX_LINES) {
      throw conflict(
        PO_ERROR_CODES.tooManyLines,
        `A purchase order holds at most ${PO_MAX_LINES} lines.`,
      );
    }
    const last = await tx.purchaseOrderLine.aggregate({
      where: { poId: id },
      _max: { position: true },
    });
    return last._max.position ?? 0;
  }

  private async linesAfter(tx: Tx, id: string, start: number): Promise<PoLineView[]> {
    const rows = await tx.purchaseOrderLine.findMany({
      where: { poId: id, position: { gt: start } },
      include: WITH_LINE,
      orderBy: { position: 'asc' },
    });
    return rows.map((row) => toLineView(row));
  }

  async addLines(
    auth: Authenticated,
    id: string,
    req: AddPoLinesRequest,
  ): Promise<PoLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const start = await this.assertRoom(tx, id, req.lines.length);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const codes = await this.codesOf(tx, row.projectId);
      const problems: string[] = [];
      const data = this.lineData(codes, req.lines, start, row.supplyType as SupplyType, problems);
      if (problems.length) throw invalid(problems);
      await tx.purchaseOrderLine.createMany({ data: data.map((d) => ({ ...d, poId: id })) });
      const saved = await this.recompute(tx, id);
      await this.audit.record(
        {
          event: 'po.updated',
          area: 'purchase_orders',
          summary: `Added ${data.length} line${data.length === 1 ? '' : 's'} to ${this.label(row)}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { added: data.length },
        },
        tx,
      );
      return {
        lines: await this.linesAfter(tx, id, start),
        poUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  /** Copy lines of an approved indent of the same project, each for what it still has open. */
  async addFromIndent(
    auth: Authenticated,
    id: string,
    req: AddPoLinesFromIndentRequest,
  ): Promise<PoLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const indent = await tx.indent.findUnique({
        where: { id: req.indentId },
        include: { lines: { orderBy: { position: 'asc' } } },
      });
      if (!indent || indent.projectId !== row.projectId) {
        throw invalid(['indentId: There is no such indent in this project.']);
      }
      if (indent.status !== 'APPROVED') {
        throw invalid([
          `indentId: Indent ${indent.number ?? ''} is not approved.`.replace('  ', ' '),
        ]);
      }
      let picked = indent.lines;
      if (req.indentLineIds) {
        const want = new Set(req.indentLineIds);
        picked = indent.lines.filter((l) => want.has(l.id));
        if (picked.length !== want.size) {
          throw invalid(['indentLineIds: Some lines are not in this indent.']);
        }
      }
      const current = await tx.purchaseOrderLine.findMany({ where: { poId: id } });
      const here = this.orderedHere(current);
      const elsewhere = await orderedByIndentLine(
        tx,
        picked.map((l) => l.id),
        id,
      );
      const inputs: (PoLineInput & { indentLineId: string })[] = [];
      for (const l of picked) {
        const used = addQuantities(elsewhere.get(l.id) ?? '0', here.get(l.id) ?? '0');
        const open = openQuantity(qtyOf(l.quantity), used);
        if (quantityUnits(open).units <= 0n) continue;
        inputs.push({
          costCodeId: l.costCodeId,
          description: l.description,
          unit: l.unit,
          quantity: open,
          rate: str(l.ratePaise),
          discountBp: 0,
          gstRateBp: req.gstRateBp ?? null,
          remarks: l.remarks,
          indentLineId: l.id,
        });
      }
      if (inputs.length === 0) {
        throw conflict(
          PO_ERROR_CODES.overOrdered,
          'Everything on those indent lines is already ordered or on this order.',
        );
      }
      const start = await this.assertRoom(tx, id, inputs.length);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const codes = await this.codesOf(tx, row.projectId);
      const problems: string[] = [];
      const data = this.lineData(codes, inputs, start, row.supplyType as SupplyType, problems);
      // A code switched off since the indent was approved is left empty, to be chosen again.
      for (const d of data) {
        if (d.costCodeId && !codes.get(d.costCodeId)?.usable) d.costCodeId = null;
      }
      await tx.purchaseOrderLine.createMany({ data: data.map((d) => ({ ...d, poId: id })) });
      const saved = await this.recompute(tx, id);
      await this.audit.record(
        {
          event: 'po.updated',
          area: 'purchase_orders',
          summary: `Added ${data.length} line${data.length === 1 ? '' : 's'} from indent ${indent.number} to ${this.label(row)}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { added: data.length, indentId: indent.id, indentNumber: indent.number },
        },
        tx,
      );
      return {
        lines: await this.linesAfter(tx, id, start),
        poUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  /** Awarded RFQ lines of this draft's project and vendor with something still open to order. */
  async orderableAwards(auth: Authenticated, id: string): Promise<OrderableAwardView[]> {
    const row = await this.find(this.prisma, auth, id);
    if (!row.vendorId) return [];
    const awards = await this.prisma.rfqAward.findMany({
      where: {
        rfq: { projectId: row.projectId, status: 'AWARDED' },
        quotation: { rfqVendor: { partyId: row.vendorId } },
      },
      include: {
        rfq: { select: { number: true, awardedAt: true } },
        rfqLine: {
          include: {
            indentLine: {
              include: {
                indent: { select: { number: true, status: true } },
                costCode: { select: { code: true } },
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });
    const usable = awards.filter((a) => a.rfqLine.indentLine.indent.status === 'APPROVED');
    const lineIds = usable.map((a) => a.rfqLine.indentLineId);
    const elsewhere = await orderedByIndentLine(this.prisma, lineIds, id);
    const here = this.orderedHere(
      await this.prisma.purchaseOrderLine.findMany({ where: { poId: id } }),
    );
    const out: OrderableAwardView[] = [];
    for (const a of usable) {
      const il = a.rfqLine.indentLine;
      const open = this.awardOpen(a.quantity, il.quantity, il.id, elsewhere, here);
      if (quantityUnits(open).units <= 0n) continue;
      out.push({
        id: a.id,
        rfqId: a.rfqId,
        rfqNumber: a.rfq.number ?? '',
        awardedAt: (a.rfq.awardedAt ?? a.createdAt).toISOString(),
        indentNumber: il.indent.number ?? '',
        indentLinePosition: il.position,
        description: il.description,
        unit: il.unit,
        awardedQuantity: qtyOf(a.quantity),
        open,
        rate: a.ratePaise.toString(),
        discountBp: a.discountBp,
        gstRateBp: a.gstRateBp,
        costCode: il.costCode?.code ?? null,
      });
    }
    return out;
  }

  /** What an award can still order: the smaller of the awarded quantity and the indent line's open. */
  private awardOpen(
    awarded: Prisma.Decimal,
    indentQty: Prisma.Decimal,
    indentLineId: string,
    elsewhere: Map<string, string>,
    here: Map<string, string>,
  ): string {
    const used = addQuantities(elsewhere.get(indentLineId) ?? '0', here.get(indentLineId) ?? '0');
    const fromIndent = openQuantity(qtyOf(indentQty), used);
    const fromAward = openQuantity(qtyOf(awarded), used);
    return quantityExceeds(fromAward, fromIndent) ? fromIndent : fromAward;
  }

  async addFromAwards(
    auth: Authenticated,
    id: string,
    req: AddPoLinesFromAwardsRequest,
  ): Promise<PoLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      if (!row.vendorId) {
        throw invalid(['awardIds: Choose the vendor first; awards are ordered from their vendor.']);
      }
      const ids = [...new Set(req.awardIds)];
      const awards = await tx.rfqAward.findMany({
        where: { id: { in: ids } },
        include: {
          rfq: { select: { id: true, number: true, projectId: true, status: true } },
          quotation: { select: { rfqVendor: { select: { partyId: true } } } },
          rfqLine: { include: { indentLine: { include: { indent: true } } } },
        },
      });
      const problems: string[] = [];
      if (awards.length !== ids.length) problems.push('awardIds: Some awarded lines do not exist.');
      for (const a of awards) {
        const where = `${a.rfq.number ?? 'RFQ'}, line of indent ${a.rfqLine.indentLine.indent.number ?? ''}`;
        if (a.rfq.projectId !== row.projectId || a.rfq.status !== 'AWARDED') {
          problems.push(`awardIds: ${where} is not an award of this project.`);
        } else if (a.quotation.rfqVendor.partyId !== row.vendorId) {
          problems.push(`awardIds: ${where} was awarded to another vendor.`);
        } else if (a.rfqLine.indentLine.indent.status !== 'APPROVED') {
          problems.push(`awardIds: ${where}: the indent is no longer approved.`);
        }
      }
      if (problems.length) throw invalid(problems);
      // Keep the order the RFQ lists them in.
      awards.sort((x, y) =>
        x.rfqId === y.rfqId ? x.rfqLine.position - y.rfqLine.position : x.rfqId < y.rfqId ? -1 : 1,
      );
      const current = await tx.purchaseOrderLine.findMany({ where: { poId: id } });
      const here = this.orderedHere(current);
      const elsewhere = await orderedByIndentLine(
        tx,
        awards.map((a) => a.rfqLine.indentLineId),
        id,
      );
      const inputs: (PoLineInput & { indentLineId: string; rfqAwardId: string })[] = [];
      for (const a of awards) {
        const il = a.rfqLine.indentLine;
        const open = this.awardOpen(a.quantity, il.quantity, il.id, elsewhere, here);
        if (quantityUnits(open).units <= 0n) continue;
        // Two awards cannot share an indent line, but count what this call adds all the same.
        here.set(il.id, addQuantities(here.get(il.id) ?? '0', open));
        inputs.push({
          costCodeId: il.costCodeId,
          description: il.description,
          unit: il.unit,
          quantity: open,
          rate: a.ratePaise.toString(),
          discountBp: a.discountBp,
          gstRateBp: a.gstRateBp,
          remarks: il.remarks,
          indentLineId: il.id,
          rfqAwardId: a.id,
        });
      }
      if (inputs.length === 0) {
        throw conflict(
          PO_ERROR_CODES.overOrdered,
          'Everything on those awarded lines is already ordered or on this order.',
        );
      }
      const start = await this.assertRoom(tx, id, inputs.length);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const codes = await this.codesOf(tx, row.projectId);
      const data = this.lineData(codes, inputs, start, row.supplyType as SupplyType, []);
      for (const d of data) {
        if (d.costCodeId && !codes.get(d.costCodeId)?.usable) d.costCodeId = null;
      }
      await tx.purchaseOrderLine.createMany({ data: data.map((d) => ({ ...d, poId: id })) });
      const saved = await this.recompute(tx, id);
      const rfqNumbers = [...new Set(awards.map((a) => a.rfq.number ?? ''))].join(', ');
      await this.audit.record(
        {
          event: 'po.updated',
          area: 'purchase_orders',
          summary: `Added ${data.length} line${data.length === 1 ? '' : 's'} from ${rfqNumbers} to ${this.label(row)}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { added: data.length, awardIds: inputs.map((i) => i.rfqAwardId), rfqNumbers },
        },
        tx,
      );
      return {
        lines: await this.linesAfter(tx, id, start),
        poUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  async updateLine(
    auth: Authenticated,
    id: string,
    lineId: string,
    req: UpdatePoLineRequest,
  ): Promise<PoLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      if (!UUID.test(lineId)) throw lineNotFound();
      const line = await tx.purchaseOrderLine.findFirst({
        where: { id: lineId, poId: id },
        include: WITH_LINE,
      });
      if (!line) throw lineNotFound();
      const problems: string[] = [];
      const data: Prisma.PurchaseOrderLineUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      const note = (field: string, from: unknown, to: unknown) => {
        if (from !== to) changes.push({ field, from, to });
      };
      if (req.description !== undefined) {
        data.description = req.description;
        note('description', line.description, req.description);
      }
      if (req.unit !== undefined) {
        const unit = normalizeUnit(req.unit);
        data.unit = unit;
        note('unit', line.unit, unit);
      }
      if (req.remarks !== undefined) {
        data.remarks = req.remarks;
        note('remarks', line.remarks, req.remarks);
      }
      let quantity = qtyOf(line.quantity);
      if (req.quantity !== undefined) {
        quantity = quantityText(quantityUnits(req.quantity).units);
        data.quantity = new Prisma.Decimal(quantity);
        note('quantity', qtyOf(line.quantity), quantity);
      }
      let rate = line.ratePaise as Paise | null;
      if (req.rate !== undefined) {
        rate = req.rate === null ? null : (BigInt(req.rate) as Paise);
        data.ratePaise = rate;
        note('rate', str(line.ratePaise), str(rate));
      }
      let discountBp = line.discountBp;
      if (req.discountBp !== undefined) {
        discountBp = req.discountBp;
        data.discountBp = discountBp;
        note('discount', line.discountBp, discountBp);
      }
      let gstRateBp = line.gstRateBp;
      if (req.gstRateBp !== undefined) {
        gstRateBp = req.gstRateBp;
        data.gstRateBp = gstRateBp;
        note(
          'gstRate',
          line.gstRateBp === null ? null : formatRateBp(line.gstRateBp),
          gstRateBp === null ? null : formatRateBp(gstRateBp),
        );
      }
      const money = moneyData(quantity, rate, discountBp, gstRateBp, row.supplyType as SupplyType);
      if (money.totalPaise !== null && money.totalPaise > PO_AMOUNT_MAX_PAISE) {
        problems.push('quantity: Quantity times rate is too large for one line.');
      }
      if (req.costCodeId !== undefined) {
        let code: string | null = null;
        if (req.costCodeId) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
          const codes = await this.codesOf(tx, row.projectId);
          const p = this.codeProblem(codes, req.costCodeId, 'costCodeId');
          if (p) problems.push(p);
          else code = codes.get(req.costCodeId)!.code;
        }
        data.costCodeId = req.costCodeId;
        note('costCode', line.costCode?.code ?? null, code);
      }
      if (problems.length) throw invalid(problems);
      if (changes.length === 0) {
        return {
          lines: [toLineView(line)],
          poUpdatedAt: row.updatedAt.toISOString(),
          total: row.totalPaise.toString(),
        };
      }
      await tx.purchaseOrderLine.update({ where: { id: lineId }, data: { ...data, ...money } });
      const saved = await this.recompute(tx, id);
      const savedLine = await tx.purchaseOrderLine.findUniqueOrThrow({
        where: { id: lineId },
        include: WITH_LINE,
      });
      await this.audit.record(
        {
          event: 'po.updated',
          area: 'purchase_orders',
          summary: `Changed line ${line.position} of ${this.label(row)}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes,
          details: { lineId, position: line.position },
        },
        tx,
      );
      return {
        lines: [toLineView(savedLine)],
        poUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  async removeLine(
    auth: Authenticated,
    id: string,
    lineId: string,
    expectedUpdatedAt: string,
  ): Promise<PoLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, expectedUpdatedAt);
      if (!UUID.test(lineId)) throw lineNotFound();
      const line = await tx.purchaseOrderLine.findFirst({ where: { id: lineId, poId: id } });
      if (!line) throw lineNotFound();
      await tx.purchaseOrderLine.delete({ where: { id: lineId } });
      await tx.$executeRaw`UPDATE purchase_order_lines SET position = position + 1000000
        WHERE po_id = ${id}::uuid AND position > ${line.position}`;
      await tx.$executeRaw`UPDATE purchase_order_lines SET position = position - 1000001
        WHERE po_id = ${id}::uuid AND position > 1000000`;
      const saved = await this.recompute(tx, id);
      await this.audit.record(
        {
          event: 'po.updated',
          area: 'purchase_orders',
          summary: `Removed line ${line.position} (${line.description.slice(0, 60)}) from ${this.label(row)}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { lineId, position: line.position },
        },
        tx,
      );
      return {
        lines: [],
        poUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  async remove(auth: Authenticated, id: string, expectedUpdatedAt: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      const g = auth.role.grants;
      if (
        !hasGrant(g, 'purchase_orders', 'create') ||
        (row.createdById !== auth.user.id && !hasGrant(g, 'purchase_orders', 'delete'))
      ) {
        throw notYours('Only the person who raised this draft, or Purchase, can delete it.');
      }
      if (row.status !== 'DRAFT') throw locked(row.status);
      this.assertFresh(row, expectedUpdatedAt);
      if (row.number !== null) {
        throw conflict(
          PO_ERROR_CODES.locked,
          `${row.number} already has its number, so it cannot be deleted. Cancel it instead.`,
        );
      }
      await tx.purchaseOrder.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'po.deleted',
          area: 'purchase_orders',
          summary: `Deleted a draft purchase order of project ${row.project.code}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
        },
        tx,
      );
    });
  }

  // ---- approval -----------------------------------------------------------------------------

  async submit(auth: Authenticated, id: string, req: SubmitPoRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      this.assertProjectOpen(project.status, project.code);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      // Work the money out again first: the vendor's or project's state may have changed.
      const fresh = await this.recompute(tx, id);
      const lines = await tx.purchaseOrderLine.findMany({
        where: { poId: id },
        orderBy: { position: 'asc' },
      });
      const problems = await this.problemsOf(tx, fresh, lines);
      if (problems.length) {
        throw conflict(
          PO_ERROR_CODES.submitRefused,
          'This purchase order is not ready to submit.',
          problems,
        );
      }
      const settings = await purchaseSettingsOf(tx);
      const check = await this.budgetCheck(tx, fresh, lines);
      const rule: OverBudgetRule = settings.poOverBudget;
      const reason = req.overBudgetReason?.trim() || null;
      if (check.overBudget) {
        if (rule === 'block') {
          throw conflict(
            PO_ERROR_CODES.submitRefused,
            'This purchase order is over budget, and over-budget orders cannot be submitted.',
          );
        }
        if (!reason) {
          throw conflict(
            PO_ERROR_CODES.submitRefused,
            'This purchase order is over budget. Say why it is needed.',
            ['overBudgetReason: Say why it is needed.'],
          );
        }
      }
      const date = this.today();
      const policy = await this.approvals.policyOn(PO_SUBJECT, date, tx);
      const total = fresh.totalPaise as Paise;
      const routeAmount = indentRouteAmount(policy.policy, total, check.overBudget, rule);
      const number =
        row.number ??
        (await this.numbering.next(tx, 'purchase_order', { date, projectId: row.projectId }));
      const stored = await this.storeCheck(tx, check);
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          number,
          round: fresh.round + 1,
          poDate: dateOf(date),
          approvalPolicyId: policy.id,
          routeAmountPaise: routeAmount,
          overBudget: check.overBudget,
          overBudgetReason: check.overBudget ? reason : null,
          budgetCheck: stored as unknown as Prisma.InputJsonValue,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          submittedAt: this.clock.now(),
          reason: null,
          updatedAt: this.stamp(fresh),
        },
        include: WITH_HEAD,
      });
      const label = poLabel(number, row.revision)!;
      const steps = approvalRoute(policy.policy, routeAmount);
      await this.audit.record(
        {
          event: 'po.submitted',
          area: 'purchase_orders',
          summary: `Submitted purchase order ${label} of project ${project.code} for approval${check.overBudget ? ' (over budget)' : ''}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: label,
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'draft', to: 'submitted' }],
          details: {
            lines: lines.length,
            total: total.toString(),
            poDate: date,
            revision: row.revision,
            approvalPolicyId: policy.id,
            overBudget: check.overBudget,
            overBudgetRule: rule,
            overBudgetReason: check.overBudget ? reason : null,
            steps: steps.map((s) => s.roleKeys),
          },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  async withdraw(auth: Authenticated, id: string, expectedUpdatedAt: string): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      const g = auth.role.grants;
      if (
        !hasGrant(g, 'purchase_orders', 'create') ||
        (row.submittedById !== auth.user.id && !hasGrant(g, 'purchase_orders', 'edit'))
      ) {
        throw notYours(
          'Only the person who submitted this purchase order, or Purchase, can withdraw it.',
        );
      }
      if (row.status !== 'SUBMITTED') {
        throw conflict(
          PO_ERROR_CODES.locked,
          'Only a purchase order waiting for approval can be withdrawn.',
        );
      }
      this.assertFresh(row, expectedUpdatedAt);
      if ((await this.givenIn(tx, row)).length > 0) {
        throw conflict(
          PO_ERROR_CODES.locked,
          'Someone has already approved part of this purchase order, so it cannot be withdrawn. Ask the next approver to return it.',
        );
      }
      const saved = await this.backToDraft(tx, row, null);
      await this.audit.record(
        {
          event: 'po.withdrawn',
          area: 'purchase_orders',
          summary: `Withdrew purchase order ${this.label(row)} of project ${row.project.code} from approval`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'submitted', to: 'draft' }],
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  private backToDraft(tx: Tx, row: PurchaseOrder, reason: string | null): Promise<Row> {
    return tx.purchaseOrder.update({
      where: { id: row.id },
      data: {
        status: 'DRAFT',
        poDate: null,
        approvalPolicyId: null,
        routeAmountPaise: null,
        overBudget: null,
        overBudgetReason: null,
        budgetCheck: Prisma.DbNull,
        submittedAt: null,
        submittedById: null,
        submittedByName: null,
        reason,
        updatedAt: this.stamp(row),
      },
      include: WITH_HEAD,
    });
  }

  private async approvalContext(tx: Tx, row: PurchaseOrder) {
    const date = isoOf(row.poDate!);
    const found = await this.approvals.policyOn(PO_SUBJECT, date, tx);
    if (found.id !== row.approvalPolicyId) {
      throw conflict(
        PO_ERROR_CODES.approveRefused,
        'The approval limits for purchase orders changed after this was submitted. An approver can return it to draft so it can be submitted again.',
      );
    }
    const given = await this.givenIn(tx, row);
    const ctx = {
      makerUserId: row.submittedById ?? '',
      approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
    };
    return { date, found, given, ctx, amount: row.routeAmountPaise as Paise };
  }

  private assertSubmitted(row: PurchaseOrder, verb: string): void {
    if (row.status !== 'SUBMITTED') {
      throw conflict(
        PO_ERROR_CODES.approveRefused,
        row.status === 'DRAFT'
          ? `Only a submitted purchase order can be ${verb}.`
          : `This purchase order is already ${STATUS[row.status] === 'issued' ? 'sent to the vendor' : STATUS[row.status]}.`,
      );
    }
  }

  async approve(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<PoSummary> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await this.find(tx, auth, id, true);
        this.assertSubmitted(row, 'approved');
        this.assertFresh(row, expectedUpdatedAt);
        const { date, found, given, ctx, amount } = await this.approvalContext(tx, row);
        await this.approvals.assertMayApprove(auth, PO_SUBJECT, amount, date, ctx, tx);
        const own = this.refusalFor(found.policy, amount, row, ctx, {
          userId: auth.user.id,
          roleKey: auth.role.key,
        });
        if (own) throw refused(own);
        const step = given.length + 1;
        await tx.purchaseOrderApproval.create({
          data: {
            poId: id,
            round: row.round,
            step,
            userId: auth.user.id,
            userName: auth.user.displayName,
            roleKey: auth.role.key,
            roleName: auth.role.name,
            note: note || null,
          },
        });
        const after = approvalState(found.policy, amount, {
          ...ctx,
          approvals: [...ctx.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
        });
        if (after.status === 'pending') {
          const saved = await tx.purchaseOrder.update({
            where: { id },
            data: { updatedAt: this.stamp(row) },
            include: WITH_HEAD,
          });
          await this.audit.record(
            {
              event: 'po.approvalgiven',
              area: 'purchase_orders',
              summary: `Gave approval ${step} of ${after.steps.length} for purchase order ${this.label(row)}`,
              entityType: 'purchase_order',
              entityId: id,
              entityLabel: this.label(row),
              projectId: row.projectId,
              details: { step, of: after.steps.length, note: note || null },
            },
            tx,
          );
          return this.summaryOf(tx, saved);
        }
        const saved = await tx.purchaseOrder.update({
          where: { id },
          data: { status: 'APPROVED', approvedAt: this.clock.now(), updatedAt: this.stamp(row) },
          include: WITH_HEAD,
        });
        await this.audit.record(
          {
            event: 'po.approved',
            area: 'purchase_orders',
            summary: `Approved purchase order ${this.label(row)} of project ${row.project.code}`,
            entityType: 'purchase_order',
            entityId: id,
            entityLabel: this.label(row),
            projectId: row.projectId,
            changes: [{ field: 'status', from: 'submitted', to: 'approved' }],
            details: { step, note: note || null, overBudget: row.overBudget },
          },
          tx,
        );
        return this.summaryOf(tx, saved);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw conflict(
          PO_ERROR_CODES.stale,
          'Someone else approved this purchase order at the same moment. Reload and try again.',
        );
      }
      throw e;
    }
  }

  /**
   * An approver at the current step: back to draft or rejected (final), with the reason. A
   * revision cannot be rejected (the order it revises stands); it is returned or cancelled.
   */
  async decide(
    auth: Authenticated,
    id: string,
    req: PoReasonRequest,
    outcome: 'return' | 'reject',
  ): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      this.assertSubmitted(row, outcome === 'return' ? 'returned' : 'rejected');
      this.assertFresh(row, req.expectedUpdatedAt);
      if (outcome === 'reject' && row.revision > 0) {
        throw conflict(
          PO_ERROR_CODES.approveRefused,
          'A revision cannot be rejected. Return it to draft; Purchase can then cancel the order if it is no longer needed.',
        );
      }
      const found = await this.approvals.policyOn(PO_SUBJECT, isoOf(row.poDate!), tx);
      if (!hasGrant(auth.role.grants, 'purchase_orders', 'approve')) {
        throw refused(APPROVAL_REFUSALS.notYourLevel);
      }
      if (found.id === row.approvalPolicyId) {
        const given = await this.givenIn(tx, row);
        const state = approvalState(found.policy, row.routeAmountPaise as Paise, {
          makerUserId: row.submittedById ?? '',
          approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
        });
        if (state.status !== 'pending' || !state.roleKeys.includes(auth.role.key)) {
          throw refused(APPROVAL_REFUSALS.notYourLevel);
        }
      }
      if (
        !found.policy.selfApproval &&
        (row.createdById === auth.user.id || row.submittedById === auth.user.id)
      ) {
        throw refused(APPROVAL_REFUSALS.ownDocument);
      }
      const saved =
        outcome === 'return'
          ? await this.backToDraft(tx, row, req.reason)
          : await tx.purchaseOrder.update({
              where: { id },
              data: {
                status: 'REJECTED',
                closedById: auth.user.id,
                closedByName: auth.user.displayName,
                closedAt: this.clock.now(),
                reason: req.reason,
                updatedAt: this.stamp(row),
              },
              include: WITH_HEAD,
            });
      await this.audit.record(
        {
          event: outcome === 'return' ? 'po.returned' : 'po.rejected',
          area: 'purchase_orders',
          summary: `${outcome === 'return' ? 'Returned' : 'Rejected'} purchase order ${this.label(row)} of project ${row.project.code}: ${req.reason}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [
            { field: 'status', from: 'submitted', to: outcome === 'return' ? 'draft' : 'rejected' },
          ],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  // ---- after approval -----------------------------------------------------------------------

  /** Sent to the vendor: on a date (today or earlier, not before approval) and by what means. */
  async issue(auth: Authenticated, id: string, req: IssuePoRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockForPurchase(
        tx,
        auth,
        id,
        req.expectedUpdatedAt,
        ['APPROVED'],
        'send it to the vendor',
      );
      const approvedOn = toIsoDateInIndia(row.approvedAt!);
      if (req.issuedOn > this.today())
        throw invalid(['issuedOn: The date cannot be in the future.']);
      if (req.issuedOn < approvedOn) {
        throw invalid(['issuedOn: The order was approved later than that date.']);
      }
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'ISSUED',
          issuedOn: dateOf(req.issuedOn),
          issuedMethod: req.method,
          issuedNote: req.note || null,
          issuedByName: auth.user.displayName,
          updatedAt: this.stamp(row),
        },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'po.issued',
          area: 'purchase_orders',
          summary: `Sent purchase order ${this.label(row)} to ${row.vendor?.tallyName ?? 'the vendor'}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'approved', to: 'issued' }],
          details: { issuedOn: req.issuedOn, method: req.method, note: req.note || null },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  /** The vendor accepted the order (date and a note, e.g. their reference). */
  async acknowledge(
    auth: Authenticated,
    id: string,
    req: AcknowledgePoRequest,
  ): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockForPurchase(
        tx,
        auth,
        id,
        req.expectedUpdatedAt,
        ['ISSUED'],
        'record the vendor accepting it',
      );
      if (req.acknowledgedOn > this.today()) {
        throw invalid(['acknowledgedOn: The date cannot be in the future.']);
      }
      if (row.issuedOn && req.acknowledgedOn < isoOf(row.issuedOn)) {
        throw invalid(['acknowledgedOn: The order was sent later than that date.']);
      }
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: {
          acknowledgedOn: dateOf(req.acknowledgedOn),
          acknowledgedNote: req.note || null,
          updatedAt: this.stamp(row),
        },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'po.acknowledged',
          area: 'purchase_orders',
          summary: `Recorded ${row.vendor?.tallyName ?? 'the vendor'} accepting purchase order ${this.label(row)}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [
            {
              field: 'acknowledgedOn',
              from: row.acknowledgedOn ? isoOf(row.acknowledgedOn) : null,
              to: req.acknowledgedOn,
            },
          ],
          details: { note: req.note || null },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  /** A new expected delivery date for an approved or sent order (no new approval needed). */
  async reschedule(auth: Authenticated, id: string, req: ReschedulePoRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockForPurchase(
        tx,
        auth,
        id,
        req.expectedUpdatedAt,
        ['APPROVED', 'ISSUED'],
        'change its delivery date',
      );
      const p = this.deliveryProblem(req.expectedDelivery);
      if (p) throw invalid([p]);
      const from = isoOf(row.expectedDelivery);
      if (from === req.expectedDelivery) return this.summaryOf(tx, row);
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: { expectedDelivery: dateOf(req.expectedDelivery), updatedAt: this.stamp(row) },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'po.rescheduled',
          area: 'purchase_orders',
          summary: `Moved the expected delivery of ${this.label(row)} to ${req.expectedDelivery}: ${req.reason}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'expectedDelivery', from, to: req.expectedDelivery }],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  /**
   * Revise an approved or sent order: the approved state is kept as a snapshot, and the order
   * goes back to draft as the next revision with the same number. It keeps committing budget
   * and its indent quantities while revised, and must be approved (and sent) again.
   */
  async revise(auth: Authenticated, id: string, req: PoReasonRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockForPurchase(
        tx,
        auth,
        id,
        req.expectedUpdatedAt,
        ['APPROVED', 'ISSUED'],
        'revise it',
      );
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      if (project.status === 'COMPLETED') {
        throw conflict(
          PO_ERROR_CODES.moveRefused,
          `Project ${project.code} is completed, so its orders cannot be revised.`,
        );
      }
      const lines = await tx.purchaseOrderLine.findMany({
        where: { poId: id },
        include: WITH_LINE,
        orderBy: { position: 'asc' },
      });
      const snapshot = {
        number: row.number,
        revision: row.revision,
        status: STATUS[row.status],
        vendorId: row.vendorId,
        vendorName: row.vendor?.tallyName ?? null,
        poDate: row.poDate ? isoOf(row.poDate) : null,
        approvedAt: row.approvedAt?.toISOString() ?? null,
        issuedOn: row.issuedOn ? isoOf(row.issuedOn) : null,
        expectedDelivery: isoOf(row.expectedDelivery),
        supplyType: row.supplyType,
        taxable: row.taxablePaise.toString(),
        tax: row.taxPaise.toString(),
        total: row.totalPaise.toString(),
        paymentTerms: row.paymentTerms,
        terms: row.terms,
        lines: lines.map((line) => toLineView(line)),
      };
      await tx.purchaseOrderRevision.create({
        data: {
          poId: id,
          revision: row.revision,
          totalPaise: row.totalPaise,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          reason: req.reason,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'DRAFT',
          revision: row.revision + 1,
          poDate: null,
          approvalPolicyId: null,
          routeAmountPaise: null,
          overBudget: null,
          overBudgetReason: null,
          budgetCheck: Prisma.DbNull,
          submittedAt: null,
          submittedById: null,
          submittedByName: null,
          approvedAt: null,
          issuedOn: null,
          issuedMethod: null,
          issuedNote: null,
          issuedByName: null,
          acknowledgedOn: null,
          acknowledgedNote: null,
          reason: req.reason,
          updatedAt: this.stamp(row),
        },
        include: WITH_HEAD,
      });
      const label = poLabel(row.number, row.revision + 1)!;
      await this.audit.record(
        {
          event: 'po.revised',
          area: 'purchase_orders',
          summary: `Opened ${label} of project ${row.project.code}: ${req.reason}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: label,
          projectId: row.projectId,
          changes: [
            { field: 'status', from: STATUS[row.status], to: 'draft' },
            { field: 'revision', from: row.revision, to: row.revision + 1 },
          ],
          details: { reason: req.reason, previousTotal: row.totalPaise.toString() },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  /**
   * Close a sent order: nothing more is expected (all delivered, or the rest no longer wanted).
   * Until goods receipts (Phase 13) a closed order keeps committing its full amount (A148).
   */
  async close(auth: Authenticated, id: string, req: PoReasonRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockForPurchase(
        tx,
        auth,
        id,
        req.expectedUpdatedAt,
        ['ISSUED'],
        'close it',
      );
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'CLOSED',
          closedById: auth.user.id,
          closedByName: auth.user.displayName,
          closedAt: this.clock.now(),
          reason: req.reason,
          updatedAt: this.stamp(row),
        },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'po.closed',
          area: 'purchase_orders',
          summary: `Closed purchase order ${this.label(row)}: ${req.reason}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'issued', to: 'closed' }],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  /** Cancel a numbered draft, or an approved or sent order, with the reason. */
  async cancel(auth: Authenticated, id: string, req: PoReasonRequest): Promise<PoSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (!['DRAFT', 'APPROVED', 'ISSUED'].includes(row.status)) {
        throw conflict(
          PO_ERROR_CODES.locked,
          row.status === 'SUBMITTED'
            ? 'This purchase order is waiting for approval. Withdraw it, or ask an approver to return it.'
            : `This purchase order is already ${STATUS[row.status]}.`,
        );
      }
      if (row.status === 'DRAFT' && row.number === null) {
        throw conflict(PO_ERROR_CODES.locked, 'This draft was never submitted. Delete it instead.');
      }
      if (!this.mayCancel(auth, row)) {
        throw notYours(
          row.status === 'DRAFT'
            ? 'Only the person who raised this purchase order, or Purchase, can cancel it.'
            : 'Only Purchase or an approver can cancel an approved purchase order.',
        );
      }
      this.assertFresh(row, req.expectedUpdatedAt);
      const saved = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          closedById: auth.user.id,
          closedByName: auth.user.displayName,
          closedAt: this.clock.now(),
          reason: req.reason,
          updatedAt: this.stamp(row),
        },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'po.cancelled',
          area: 'purchase_orders',
          summary: `Cancelled purchase order ${this.label(row)} of project ${row.project.code}: ${req.reason}`,
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: STATUS[row.status], to: 'cancelled' }],
          details: { reason: req.reason, wasIssued: row.status === 'ISSUED' },
        },
        tx,
      );
      return this.summaryOf(tx, saved);
    });
  }

  // ---- export ---------------------------------------------------------------------------------

  async exportRows(
    auth: Authenticated,
    q: PoListQuery,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    const hideRates = this.hideRates(auth);
    let projectCode: string | null = null;
    if (q.projectId) projectCode = (await this.access.assertVisible(auth, q.projectId)).code;
    const where = this.listWhere(auth, q);
    if (q.overdue && q.status) where.status = STATUS_DB[q.status];
    const orders = await this.prisma.purchaseOrder.findMany({
      where,
      include: { ...WITH_HEAD, lines: { include: WITH_LINE, orderBy: { position: 'asc' } } },
      orderBy: [{ createdAt: 'desc' }],
      take: 2000,
    });
    const rupee = (p: bigint | null) =>
      p === null ? '' : `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
    const pct = (bp: number | null) => (bp === null ? '' : formatRateBp(bp));
    const rows: (string | null)[][] = [];
    for (const o of orders) {
      for (const l of o.lines) {
        const row: (string | null)[] = [
          poLabel(o.number, o.revision) ?? 'Draft',
          o.project.code,
          o.vendor?.tallyName ?? null,
          STATUS[o.status],
          o.poDate ? isoOf(o.poDate) : null,
          isoOf(o.expectedDelivery),
          o.issuedOn ? isoOf(o.issuedOn) : null,
          String(l.position),
          l.description,
          l.costCode?.code ?? null,
          l.indentLine?.indent.number ?? null,
          l.unit,
          qtyOf(l.quantity),
        ];
        if (!hideRates)
          row.push(
            rupee(l.ratePaise),
            pct(l.discountBp),
            pct(l.gstRateBp),
            rupee(l.taxablePaise),
            rupee(l.taxPaise),
            rupee(l.totalPaise),
          );
        rows.push(row);
      }
    }
    await this.audit.record({
      event: 'po.exported',
      area: 'purchase_orders',
      summary: `Exported ${orders.length} purchase order${orders.length === 1 ? '' : 's'}${projectCode ? ` of project ${projectCode}` : ''}`,
      entityType: 'purchase_order',
      entityLabel: projectCode ? `Purchase orders of ${projectCode}` : 'Purchase orders',
      ...(q.projectId ? { projectId: q.projectId } : {}),
      details: { orders: orders.length, lines: rows.length, status: q.status ?? null },
    });
    return {
      name: `purchase-orders${projectCode ? `-${projectCode}` : ''}`,
      header: [
        'PO no',
        'Project',
        'Vendor',
        'Status',
        'PO date',
        'Expected delivery',
        'Sent on',
        'Line',
        'Item',
        'Cost code',
        'Indent',
        'Unit',
        'Quantity',
        ...(!hideRates ? ['Rate', 'Discount', 'GST rate', 'Taxable', 'GST', 'Line total'] : []),
      ],
      rows,
    };
  }
}
