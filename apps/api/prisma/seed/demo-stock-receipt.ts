import { type Seed } from './seeds';
import { financialYearOf } from '@erp/shared';

const businessDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const indiaMorning = (iso: string) => new Date(`${iso}T05:30:00.000Z`);

/** One fake, partially accepted delivery on the issued demo cement order. */
export function demoStockReceiptSeed(): Seed {
  return {
    name: '0018-demo-stock-receipt',
    description: 'One fake partial goods receipt with rejected material recorded.',
    async run(tx) {
      const project = await tx.project.findUnique({ where: { code: 'PRJ-001' } });
      const location = project
        ? await tx.stockLocation.findUnique({
            where: { projectId_code: { projectId: project.id, code: 'MAIN' } },
          })
        : null;
      const po = project
        ? await tx.purchaseOrder.findFirst({
            where: { projectId: project.id, status: 'ISSUED', number: 'PO/2026-27/0001' },
            include: { lines: { orderBy: { position: 'asc' } } },
          })
        : null;
      const storeUser = await tx.user.findUnique({ where: { username: 'demo.stores' } });
      if (!project || !location || !po || !storeUser || po.lines.length === 0) return;
      const existing = await tx.goodsReceipt.findUnique({
        where: { number: 'GRN/PRJ-001/2026-27/0001' },
      });
      if (existing) return;
      const line = po.lines[0]!;
      await tx.numberSeries.upsert({
        where: { key: 'goods_receipt' },
        create: {
          key: 'goods_receipt',
          pattern: 'GRN/{PROJECT}/{FY}/{SEQ:4}',
          reset: 'yearly',
          scope: 'project',
          startAt: 1,
        },
        update: {},
      });
      const created = await tx.goodsReceipt.create({
        data: {
          projectId: project.id,
          locationId: location.id,
          purchaseOrderId: po.id,
          number: 'GRN/PRJ-001/2026-27/0001',
          receivedOn: businessDay('2026-12-04'),
          deliveryNote: 'DEMO-DC-1042',
          status: 'DRAFT',
          createdById: storeUser.id,
          createdByName: storeUser.displayName,
          postedById: storeUser.id,
          postedByName: storeUser.displayName,
          postedAt: indiaMorning('2026-12-04'),
          createdAt: indiaMorning('2026-12-04'),
          updatedAt: indiaMorning('2026-12-04'),
          lines: {
            create: [
              {
                purchaseOrderLineId: line.id,
                position: 0,
                description: line.description,
                unit: line.unit,
                receivedQty: '70.000',
                acceptedQty: '64.000',
                rejectedQty: '6.000',
                rejectionNote: 'Demo: damaged during unloading.',
              },
            ],
          },
        },
        include: { lines: true },
      });
      await tx.goodsReceipt.update({ where: { id: created.id }, data: { status: 'POSTED' } });
      await tx.stockLedgerEntry.create({
        data: {
          projectId: project.id,
          locationId: location.id,
          purchaseOrderLineId: line.id,
          receiptLineId: created.lines[0]!.id,
          movementType: 'GOODS_RECEIPT',
          quantity: '64.000',
          unitCostPaise: line.ratePaise,
          referenceNumber: created.number,
          occurredAt: indiaMorning('2026-12-04'),
          createdById: storeUser.id,
          createdByName: storeUser.displayName,
          createdAt: indiaMorning('2026-12-04'),
        },
      });
      await tx.issuedNumber.create({
        data: {
          seriesKey: 'goods_receipt',
          number: created.number,
          issuedAt: indiaMorning('2026-12-04'),
        },
      });
      const period = financialYearOf('2026-12-04').label;
      await tx.numberCounter.upsert({
        where: {
          seriesKey_period_scopeKey: { seriesKey: 'goods_receipt', period, scopeKey: project.id },
        },
        create: { seriesKey: 'goods_receipt', period, scopeKey: project.id, lastValue: 1n },
        update: {},
      });
    },
  };
}
