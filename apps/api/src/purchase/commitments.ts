import { addQuantities, indentOpenAmount, poLineMoney, type Paise } from '@erp/shared';
import { type Tx } from '../common/db';
import { Prisma } from '../generated/prisma/client';
import { type PrismaService } from '../prisma/prisma.service';
import { purchaseSettingsOf } from './purchase-settings.service';

type Db = Tx | PrismaService;

/**
 * What is already committed against a project's budget (Phase 12, A145):
 *   - live purchase orders: taxable amounts on contract projects, GST-inclusive on development projects;
 *   - live indents: the estimated rate on what each line has NOT yet been ordered.
 * A purchase order is live once submitted (submitted, approved, sent, closed), and while a
 * revision of it is being drafted. A closed order commits only accepted receipts. Indents are live
 * while submitted or approved.
 */
export const PO_LIVE_WHERE: Prisma.PurchaseOrderWhereInput = {
  OR: [
    { status: { in: ['SUBMITTED', 'APPROVED', 'ISSUED', 'CLOSED'] } },
    { status: 'DRAFT', revision: { gt: 0 } },
  ],
};
export const INDENT_LIVE: ('SUBMITTED' | 'APPROVED')[] = ['SUBMITTED', 'APPROVED'];

const qty = (d: Prisma.Decimal | null | undefined): string => (d ? d.toFixed(3) : '0.000');

/** Quantity ordered on live purchase orders per indent line (optionally leaving one order out). */
export async function orderedByIndentLine(
  db: Db,
  indentLineIds: readonly string[],
  excludePoId?: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (indentLineIds.length === 0) return out;
  const rows = await db.purchaseOrderLine.findMany({
    where: {
      indentLineId: { in: [...indentLineIds] },
      po: { ...PO_LIVE_WHERE, ...(excludePoId ? { id: { not: excludePoId } } : {}) },
    },
    include: {
      po: { select: { status: true } },
      goodsReceiptLines: {
        where: { receipt: { status: 'POSTED' } },
        select: { acceptedQty: true },
      },
    },
  });
  for (const row of rows) {
    if (!row.indentLineId) continue;
    const quantity =
      row.po.status === 'CLOSED'
        ? row.goodsReceiptLines.reduce(
            (total, receipt) => total.add(receipt.acceptedQty),
            new Prisma.Decimal(0),
          )
        : row.quantity;
    const next = new Prisma.Decimal(out.get(row.indentLineId) ?? '0').add(quantity);
    out.set(row.indentLineId, next.toFixed(3));
  }
  return out;
}

/**
 * Committed amounts per cost code of a project, leaving out one indent or one purchase order
 * (the document being checked). `extraOrdered` adds quantities the document being checked orders
 * against indent lines, so those lines stop committing that part.
 */
export async function committedByCode(
  db: Db,
  projectId: string,
  codeIds: readonly string[],
  exclude: { indentId?: string; poId?: string },
  extraOrdered: ReadonlyMap<string, string> = new Map(),
): Promise<Map<string, Paise>> {
  const out = new Map<string, Paise>();
  if (codeIds.length === 0) return out;
  const add = (code: string, amount: bigint) =>
    out.set(code, ((out.get(code) ?? 0n) + amount) as Paise);
  const gstRule = (await purchaseSettingsOf(db)).poGstInBudget;
  const includeGst = (projectType: 'CONTRACT' | 'DEVELOPMENT') =>
    gstRule === 'always' || (gstRule === 'by_project_type' && projectType === 'DEVELOPMENT');

  const poRows = await db.purchaseOrderLine.findMany({
    where: {
      costCodeId: { in: [...codeIds] },
      po: {
        projectId,
        ...PO_LIVE_WHERE,
        ...(exclude.poId ? { id: { not: exclude.poId } } : {}),
      },
    },
    include: {
      po: { select: { status: true, supplyType: true, project: { select: { type: true } } } },
      goodsReceiptLines: {
        where: { receipt: { status: 'POSTED' } },
        select: { acceptedQty: true },
      },
    },
  });
  for (const row of poRows) {
    if (!row.costCodeId) continue;
    let amount = row.taxablePaise ?? 0n;
    if (row.po.status === 'CLOSED') {
      const received = row.goodsReceiptLines
        .reduce((total, receipt) => total.add(receipt.acceptedQty), new Prisma.Decimal(0))
        .toFixed(3);
      if (row.ratePaise === null) amount = 0n;
      else {
        const money = poLineMoney(
          received,
          row.ratePaise as Paise,
          row.discountBp,
          row.gstRateBp ?? 0,
          row.po.supplyType === 'inter' ? 'inter' : 'intra',
        );
        amount = includeGst(row.po.project.type) ? money.total : money.taxable;
      }
    } else if (includeGst(row.po.project.type)) {
      amount = row.totalPaise ?? 0n;
    }
    add(row.costCodeId, amount);
  }

  const indentLines = await db.indentLine.findMany({
    where: {
      costCodeId: { in: [...codeIds] },
      indent: {
        projectId,
        status: { in: INDENT_LIVE },
        ...(exclude.indentId ? { id: { not: exclude.indentId } } : {}),
      },
    },
    select: { id: true, quantity: true, ratePaise: true, costCodeId: true },
  });
  const ordered = await orderedByIndentLine(
    db,
    indentLines.map((l) => l.id),
    exclude.poId,
  );
  for (const l of indentLines) {
    let o = ordered.get(l.id) ?? '0.000';
    const extra = extraOrdered.get(l.id);
    if (extra) o = addQuantities(o, extra);
    add(l.costCodeId!, indentOpenAmount(qty(l.quantity), o, l.ratePaise as Paise | null));
  }
  return out;
}

/** The live purchase orders ordering against an indent (an indent with any cannot be cancelled). */
export async function liveOrdersOfIndent(db: Db, indentId: string): Promise<string[]> {
  const rows = await db.purchaseOrder.findMany({
    where: { ...PO_LIVE_WHERE, lines: { some: { indentLine: { indentId } } } },
    select: { number: true, revision: true },
    orderBy: { number: 'asc' },
  });
  return rows.map((r) => (r.revision > 0 ? `${r.number} Rev ${r.revision}` : (r.number ?? '')));
}
