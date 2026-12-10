import {
  addQuantities,
  indentOpenAmount,
  type Paise,
} from '@erp/shared';
import { type Tx } from '../common/db';
import { type Prisma } from '../generated/prisma/client';
import { type PrismaService } from '../prisma/prisma.service';

type Db = Tx | PrismaService;

/**
 * What is already committed against a project's budget (Phase 12, A134):
 *   - live purchase orders: their lines' taxable amounts (GST left out);
 *   - live indents: the estimated rate on what each line has NOT yet been ordered.
 * A purchase order is live once submitted (submitted, approved, sent, closed), and while a
 * revision of it is being drafted. Indents are live while submitted or approved.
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
  const rows = await db.purchaseOrderLine.groupBy({
    by: ['indentLineId'],
    where: {
      indentLineId: { in: [...indentLineIds] },
      po: { ...PO_LIVE_WHERE, ...(excludePoId ? { id: { not: excludePoId } } : {}) },
    },
    _sum: { quantity: true },
  });
  for (const r of rows) if (r.indentLineId) out.set(r.indentLineId, qty(r._sum.quantity));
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

  const poRows = await db.purchaseOrderLine.groupBy({
    by: ['costCodeId'],
    where: {
      costCodeId: { in: [...codeIds] },
      po: {
        projectId,
        ...PO_LIVE_WHERE,
        ...(exclude.poId ? { id: { not: exclude.poId } } : {}),
      },
    },
    _sum: { taxablePaise: true },
  });
  for (const r of poRows) if (r.costCodeId) add(r.costCodeId, r._sum.taxablePaise ?? 0n);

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
