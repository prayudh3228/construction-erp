import { DEMO_PURCHASE_ORDERS } from '@erp/shared/demo';
import {
  financialYearOf,
  indentAmountsByCode,
  indentBudgetCheck,
  indentRouteAmount,
  type Paise,
  poLineMoney,
  poSupplyType,
  poTotals,
  rupees,
} from '@erp/shared';
import { type Tx } from '../../src/common/db';
import { Prisma } from '../../src/generated/prisma/client';
import { committedByCode } from '../../src/purchase/commitments';
import { type Seed } from './seeds';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** 11:00 in India on a day. */
const morning = (iso: string) => new Date(`${iso}T05:30:00.000Z`);

/**
 * FAKE Phase 12 data: purchase orders on PRJ-001 (sent and overdue, approved not sent, waiting
 * for the Director, a draft), two of them ordering against the approved demo indent, worked out
 * and budget-checked the way the API does it. Numbered PO/{FY}/0001 onwards in submission order.
 */
export function demoPurchaseOrdersSeed(): Seed {
  return {
    name: '0016-demo-purchase-orders',
    description: 'Demo purchase orders in each state, against the demo indent (all fake).',
    async run(tx) {
      const db = tx as unknown as Tx;
      const policy = await tx.approvalPolicyVersion.findFirst({
        where: { subject: 'purchase_order' },
        orderBy: { effectiveFrom: 'asc' },
        include: { levels: { orderBy: { position: 'asc' } } },
      });
      const purchase = await tx.user.findUnique({ where: { username: 'demo.purchase' } });
      const director = await tx.user.findUnique({
        where: { username: 'demo.director' },
        include: { role: { select: { name: true } } },
      });
      const settings = await tx.purchaseSettings.findUnique({ where: { id: 1 } });
      if (!policy || !purchase || !director) return;
      const rules = {
        mode: policy.mode as 'single' | 'chain',
        selfApproval: policy.selfApproval,
        levels: policy.levels.map((l) => ({
          roleKey: l.roleKey,
          upTo: l.upToPaise as Paise | null,
        })),
      };
      const ordered = [...DEMO_PURCHASE_ORDERS].sort((a, b) =>
        (a.submittedOn ?? '9999').localeCompare(b.submittedOn ?? '9999'),
      );
      for (const d of ordered) {
        const project = await tx.project.findUnique({ where: { code: d.projectCode } });
        const vendor = await tx.party.findFirst({ where: { tallyName: d.vendor } });
        if (!project || !vendor) continue;
        const indent = d.indentPurpose
          ? await tx.indent.findFirst({
              where: { projectId: project.id, purpose: d.indentPurpose, status: 'APPROVED' },
              include: { lines: true },
            })
          : null;
        const codes = new Map(
          (
            await tx.costCode.findMany({
              where: { OR: [{ projectId: null }, { projectId: project.id }] },
              select: { id: true, code: true, name: true },
            })
          ).map((c) => [c.code, c]),
        );
        const place = project.stateCode;
        const { supply } = poSupplyType(vendor, place);
        const lines = d.lines.map((l, i) => {
          const quantity = Number(l.quantity).toFixed(3);
          const rate = rupees(l.rate);
          const m = poLineMoney(quantity, rate, l.discountBp, l.gstRateBp, supply);
          return {
            position: i + 1,
            description: l.description,
            unit: l.unit,
            quantity: new Prisma.Decimal(quantity),
            ratePaise: rate as bigint,
            discountBp: l.discountBp,
            gstRateBp: l.gstRateBp,
            taxablePaise: m.taxable as bigint,
            cgstPaise: m.cgst as bigint,
            sgstPaise: m.sgst as bigint,
            igstPaise: m.igst as bigint,
            taxPaise: m.tax as bigint,
            totalPaise: m.total as bigint,
            costCodeId: codes.get(l.costCode)?.id ?? null,
            indentLineId: l.indentLine
              ? (indent?.lines.find((x) => x.position === l.indentLine)?.id ?? null)
              : null,
          };
        });
        const t = poTotals(
          lines.map((l) => ({
            taxable: l.taxablePaise as Paise,
            cgst: l.cgstPaise as Paise,
            sgst: l.sgstPaise as Paise,
            igst: l.igstPaise as Paise,
            tax: l.taxPaise as Paise,
            total: l.totalPaise as Paise,
          })),
        );
        const createdAt = morning(d.submittedOn ?? '2026-12-09');
        const po = await tx.purchaseOrder.create({
          data: {
            projectId: project.id,
            vendorId: vendor.id,
            expectedDelivery: day(d.expectedDelivery),
            deliveryAddress: project.siteAddress,
            paymentTerms: d.paymentTerms,
            terms: settings?.poTerms || null,
            notes: d.notes ?? null,
            supplyType: supply,
            placeOfSupply: place,
            taxablePaise: t.taxable,
            cgstPaise: t.cgst,
            sgstPaise: t.sgst,
            igstPaise: t.igst,
            taxPaise: t.tax,
            totalPaise: t.total,
            createdById: purchase.id,
            createdByName: purchase.displayName,
            createdAt,
            updatedAt: createdAt,
          },
        });
        await tx.purchaseOrderLine.createMany({ data: lines.map((l) => ({ ...l, poId: po.id })) });
        if (!d.submittedOn) continue;

        // Budget check as the API does it (live orders and open indents, this one left out).
        const baseline = await tx.estimate.findFirst({
          where: { projectId: project.id, status: 'APPROVED' },
          include: { lines: true },
        });
        const budget = new Map<string, Paise>();
        for (const l of baseline?.lines ?? []) {
          if (l.costCodeId && l.amountPaise !== null) {
            budget.set(l.costCodeId, ((budget.get(l.costCodeId) ?? 0n) + l.amountPaise) as Paise);
          }
        }
        const mine = indentAmountsByCode(
          lines.map((l) => ({ costCodeId: l.costCodeId, amount: l.taxablePaise as Paise })),
        );
        const extra = new Map<string, string>();
        for (const l of lines) if (l.indentLineId) extra.set(l.indentLineId, l.quantity.toFixed(3));
        const committed = await committedByCode(
          db,
          project.id,
          [...mine.keys()],
          { poId: po.id },
          extra,
        );
        const check = indentBudgetCheck(mine, budget, committed, baseline !== null);
        const byId = new Map([...codes.values()].map((c) => [c.id, c]));
        const stored = {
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
        const routeAmount = indentRouteAmount(rules, t.total, check.overBudget, 'top_approver');
        const fy = financialYearOf(d.submittedOn).label;
        // The next number of the company-wide series (a counter already in use carries on).
        const counter = await tx.$queryRaw<{ last_value: bigint }[]>`
          INSERT INTO number_counters (series_key, period, scope_key, last_value)
          VALUES ('purchase_order', ${fy}, 'company', 1)
          ON CONFLICT (series_key, period, scope_key)
          DO UPDATE SET last_value = number_counters.last_value + 1
          RETURNING last_value`;
        const number = `PO/${fy}/${String(counter[0]!.last_value).padStart(4, '0')}`;
        await tx.issuedNumber.create({
          data: { seriesKey: 'purchase_order', number, issuedAt: morning(d.submittedOn) },
        });
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            status: 'SUBMITTED',
            number,
            round: 1,
            poDate: day(d.submittedOn),
            approvalPolicyId: policy.id,
            routeAmountPaise: routeAmount,
            overBudget: check.overBudget,
            overBudgetReason: check.overBudget ? 'Budget revision to follow.' : null,
            budgetCheck: stored as unknown as Prisma.InputJsonValue,
            submittedById: purchase.id,
            submittedByName: purchase.displayName,
            submittedAt: morning(d.submittedOn),
          },
        });
        if (!d.approvedOn) continue;
        const at = morning(d.approvedOn);
        await tx.purchaseOrderApproval.create({
          data: {
            poId: po.id,
            round: 1,
            step: 1,
            userId: director.id,
            userName: director.displayName,
            roleKey: director.roleKey,
            roleName: director.role.name,
            createdAt: at,
          },
        });
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: { status: 'APPROVED', approvedAt: at, updatedAt: at },
        });
        if (!d.issuedOn) continue;
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            status: 'ISSUED',
            issuedOn: day(d.issuedOn),
            issuedMethod: 'email',
            issuedByName: purchase.displayName,
            acknowledgedOn: d.acknowledgedOn ? day(d.acknowledgedOn) : null,
            acknowledgedNote: d.acknowledgedOn ? 'Vendor confirmed by phone (demo).' : null,
            updatedAt: morning(d.acknowledgedOn ?? d.issuedOn),
          },
        });
      }
    },
  };
}
