import { financialYearOf } from '@erp/shared';
import { type Seed } from './seeds';

const date = (v: string) => new Date(`${v}T00:00:00.000Z`);
const morning = (v: string) => new Date(`${v}T05:30:00.000Z`);

/** Adds a fake second location, one posted issue and one posted transfer for the Stores demo. */
export function demoStockMovementsSeed(): Seed {
  return {
    name: '0020-demo-stock-movements',
    description: 'Fake posted issue and location transfer against the demo receipt.',
    async run(tx) {
      const project = await tx.project.findUnique({ where: { code: 'PRJ-001' } });
      if (!project) return;
      const store = await tx.user.findUnique({ where: { username: 'demo.stores' } });
      const source = await tx.stockLocation.findUnique({
        where: { projectId_code: { projectId: project.id, code: 'MAIN' } },
      });
      if (!source || !store) return;
      const destination = await tx.stockLocation.upsert({
        where: { projectId_code: { projectId: project.id, code: 'SITE-A' } },
        create: { projectId: project.id, code: 'SITE-A', name: 'PRJ-001 Site Store A' },
        update: {},
      });
      const receipt = await tx.goodsReceipt.findFirst({
        where: { projectId: project.id, status: 'POSTED' },
        include: { lines: { orderBy: { position: 'asc' } } },
      });
      const received = receipt?.lines[0];
      if (!receipt || !received) return;
      const issuedOn = '2026-12-05';
      const issueNumber = 'MI/PRJ-001/2026-27/0001';
      const issueExists = await tx.stockIssue.findUnique({ where: { number: issueNumber } });
      if (!issueExists) {
        const issue = await tx.stockIssue.create({
          data: {
            projectId: project.id,
            locationId: source.id,
            number: issueNumber,
            issuedOn: date(issuedOn),
            issuedTo: 'Demo site team',
            purpose: 'Foundation work',
            status: 'DRAFT',
            createdById: store.id,
            createdByName: store.displayName,
            postedById: store.id,
            postedByName: store.displayName,
            postedAt: morning(issuedOn),
            createdAt: morning(issuedOn),
            updatedAt: morning(issuedOn),
            lines: {
              create: [
                {
                  purchaseOrderLineId: received.purchaseOrderLineId,
                  position: 0,
                  description: received.description,
                  unit: received.unit,
                  quantity: '4.000',
                },
              ],
            },
          },
          include: { lines: true },
        });
        await tx.stockIssue.update({ where: { id: issue.id }, data: { status: 'POSTED' } });
        await tx.stockLedgerEntry.create({
          data: {
            projectId: project.id,
            locationId: source.id,
            purchaseOrderLineId: received.purchaseOrderLineId,
            issueLineId: issue.lines[0]!.id,
            movementType: 'ISSUE',
            quantity: '-4.000',
            unitCostPaise:
              (await tx.stockLedgerEntry.findUnique({ where: { receiptLineId: received.id } }))
                ?.unitCostPaise ?? 0n,
            referenceNumber: issueNumber,
            occurredAt: morning(issuedOn),
            createdById: store.id,
            createdByName: store.displayName,
            createdAt: morning(issuedOn),
          },
        });
        await tx.issuedNumber.create({
          data: { seriesKey: 'material_issue', number: issueNumber, issuedAt: morning(issuedOn) },
        });
        const period = financialYearOf(issuedOn).label;
        await tx.numberCounter.upsert({
          where: {
            seriesKey_period_scopeKey: {
              seriesKey: 'material_issue',
              period,
              scopeKey: project.id,
            },
          },
          create: { seriesKey: 'material_issue', period, scopeKey: project.id, lastValue: 1n },
          update: {},
        });
      }
      const transferredOn = '2026-12-06';
      const transferNumber = 'TRF/2026-27/0001';
      const transferExists = await tx.stockTransfer.findUnique({
        where: { number: transferNumber },
      });
      if (!transferExists) {
        const transfer = await tx.stockTransfer.create({
          data: {
            projectId: project.id,
            sourceLocationId: source.id,
            destinationLocationId: destination.id,
            number: transferNumber,
            transferredOn: date(transferredOn),
            reason: 'Demo replenishment to site store',
            status: 'DRAFT',
            createdById: store.id,
            createdByName: store.displayName,
            postedById: store.id,
            postedByName: store.displayName,
            postedAt: morning(transferredOn),
            createdAt: morning(transferredOn),
            updatedAt: morning(transferredOn),
            lines: {
              create: [
                {
                  purchaseOrderLineId: received.purchaseOrderLineId,
                  position: 0,
                  description: received.description,
                  unit: received.unit,
                  quantity: '8.000',
                },
              ],
            },
          },
          include: { lines: true },
        });
        await tx.stockTransfer.update({ where: { id: transfer.id }, data: { status: 'POSTED' } });
        const rate =
          (await tx.stockLedgerEntry.findUnique({ where: { receiptLineId: received.id } }))
            ?.unitCostPaise ?? 0n;
        for (const [locationId, movementType, quantity] of [
          [source.id, 'TRANSFER_OUT', '-8.000'],
          [destination.id, 'TRANSFER_IN', '8.000'],
        ] as const) {
          await tx.stockLedgerEntry.create({
            data: {
              projectId: project.id,
              locationId,
              purchaseOrderLineId: received.purchaseOrderLineId,
              transferLineId: transfer.lines[0]!.id,
              movementType,
              quantity,
              unitCostPaise: rate,
              referenceNumber: transferNumber,
              occurredAt: morning(transferredOn),
              createdById: store.id,
              createdByName: store.displayName,
              createdAt: morning(transferredOn),
            },
          });
        }
        await tx.issuedNumber.create({
          data: {
            seriesKey: 'stock_transfer',
            number: transferNumber,
            issuedAt: morning(transferredOn),
          },
        });
        const period = financialYearOf(transferredOn).label;
        await tx.numberCounter.upsert({
          where: {
            seriesKey_period_scopeKey: { seriesKey: 'stock_transfer', period, scopeKey: 'company' },
          },
          create: { seriesKey: 'stock_transfer', period, scopeKey: 'company', lastValue: 1n },
          update: {},
        });
      }
    },
  };
}
