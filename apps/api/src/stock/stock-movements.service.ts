import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../access/project-access.service';
import { NumberingService } from '../settings/numbering.service';
import { AuditService } from '../audit/audit.service';
import { type CreateStockIssue, type CreateStockTransfer } from '@erp/shared';
import { toIsoDateInIndia, type StockIssueView, type StockTransferView } from '@erp/shared';

const dec = (v: string) => new Prisma.Decimal(v);
const keyOf = (description: string, unit: string) =>
  `${description.trim().replace(/\s+/g, ' ').toLocaleLowerCase()}\u0000${unit.trim().toLocaleLowerCase()}`;
const quantityUnits = (v: Prisma.Decimal) => {
  const [whole, fraction = ''] = v.toFixed(3).split('.');
  return BigInt(whole!) * 1000n + BigInt(fraction);
};
const roundDiv = (n: bigint, d: bigint): bigint => (n < 0n ? -roundDiv(-n, d) : (n + d / 2n) / d);
const issueInclude = {
  project: { select: { code: true } },
  location: { select: { name: true } },
  lines: { orderBy: { position: 'asc' as const } },
} as const;
const transferInclude = {
  project: { select: { code: true } },
  sourceLocation: { select: { name: true } },
  destinationLocation: { select: { name: true } },
  lines: { orderBy: { position: 'asc' as const } },
} as const;

@Injectable()
export class StockMovementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly numbering: NumberingService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private issueView(
    row: Prisma.StockIssueGetPayload<{ include: typeof issueInclude }>,
  ): StockIssueView {
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      locationId: row.locationId,
      locationName: row.location.name,
      number: row.number,
      issuedOn: toIsoDateInIndia(row.issuedOn),
      issuedTo: row.issuedTo,
      purpose: row.purpose,
      status: row.status.toLowerCase() as StockIssueView['status'],
      lines: row.lines.map((l) => ({
        id: l.id,
        purchaseOrderLineId: l.purchaseOrderLineId,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity.toFixed(3),
      })),
      createdByName: row.createdByName,
      postedByName: row.postedByName,
      postedAt: row.postedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private transferView(
    row: Prisma.StockTransferGetPayload<{ include: typeof transferInclude }>,
  ): StockTransferView {
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      sourceLocationId: row.sourceLocationId,
      sourceLocationName: row.sourceLocation.name,
      destinationLocationId: row.destinationLocationId,
      destinationLocationName: row.destinationLocation.name,
      number: row.number,
      transferredOn: toIsoDateInIndia(row.transferredOn),
      reason: row.reason,
      status: row.status.toLowerCase() as StockTransferView['status'],
      lines: row.lines.map((l) => ({
        id: l.id,
        purchaseOrderLineId: l.purchaseOrderLineId,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity.toFixed(3),
      })),
      createdByName: row.createdByName,
      postedByName: row.postedByName,
      postedAt: row.postedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async itemLines(
    projectId: string,
    lines: { purchaseOrderLineId: string; quantity: string }[],
  ) {
    const source = await this.prisma.purchaseOrderLine.findMany({
      where: { id: { in: lines.map((l) => l.purchaseOrderLineId) }, po: { projectId } },
      select: { id: true, description: true, unit: true },
    });
    if (source.length !== lines.length)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'STOCK_ITEM_NOT_IN_PROJECT',
        'Choose items that belong to this project.',
      );
    const byId = new Map(source.map((l) => [l.id, l]));
    const keys = lines.map((l) =>
      keyOf(byId.get(l.purchaseOrderLineId)!.description, byId.get(l.purchaseOrderLineId)!.unit),
    );
    if (new Set(keys).size !== keys.length)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'STOCK_DUPLICATE_ITEM',
        'Add each item and unit only once per document.',
      );
    return lines.map((l, position) => ({
      ...byId.get(l.purchaseOrderLineId)!,
      position,
      quantity: dec(l.quantity),
    }));
  }

  async listIssues(auth: Authenticated, projectId?: string): Promise<StockIssueView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.stockIssue.findMany({
      where: projectId ? { projectId } : { project: this.projects.projectWhere(auth) },
      include: issueInclude,
      orderBy: [{ issuedOn: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    for (const id of new Set(rows.map((r) => r.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((r) => this.issueView(r));
  }

  async listTransfers(auth: Authenticated, projectId?: string): Promise<StockTransferView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.stockTransfer.findMany({
      where: projectId ? { projectId } : { project: this.projects.projectWhere(auth) },
      include: transferInclude,
      orderBy: [{ transferredOn: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    for (const id of new Set(rows.map((r) => r.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((r) => this.transferView(r));
  }

  private async positionFor(
    tx: Prisma.TransactionClient,
    locationId: string,
    description: string,
    unit: string,
  ) {
    const [row] = await tx.$queryRaw<Array<{ quantity: string; value_paise: string }>>`
      SELECT COALESCE(SUM(e."quantity"), 0)::text AS quantity,
             COALESCE(SUM(ROUND(e."quantity" * COALESCE(e."unit_cost_paise", 0)::numeric / 1000)), 0)::text AS value_paise
      FROM "stock_ledger_entries" e
      JOIN "purchase_order_lines" p ON p."id" = e."purchase_order_line_id"
      WHERE e."location_id" = ${locationId}::uuid
        AND lower(regexp_replace(btrim(p."description"), '[[:space:]]+', ' ', 'g')) = ${keyOf(description, unit).split('\u0000')[0]}
        AND lower(btrim(p."unit")) = ${unit.trim().toLocaleLowerCase()}
    `;
    const quantity = new Prisma.Decimal(row?.quantity ?? '0');
    const units = quantityUnits(quantity);
    const valuePaise = BigInt(row?.value_paise ?? '0');
    return { quantity, averageRatePaise: units > 0n ? roundDiv(valuePaise * 1000n, units) : 0n };
  }

  async createIssue(auth: Authenticated, req: CreateStockIssue): Promise<StockIssueView> {
    await this.projects.assertVisible(auth, req.projectId);
    const location = await this.prisma.stockLocation.findFirst({
      where: { id: req.locationId, projectId: req.projectId, active: true },
    });
    if (!location)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'STOCK_LOCATION_NOT_FOUND',
        'Choose an active location in this project.',
      );
    const lines = await this.itemLines(req.projectId, req.lines);
    return this.prisma.$transaction(async (tx) => {
      const number = await this.numbering.next(tx, 'material_issue', {
        date: req.issuedOn,
        projectId: req.projectId,
      });
      const row = await tx.stockIssue.create({
        data: {
          projectId: req.projectId,
          locationId: req.locationId,
          number,
          issuedOn: new Date(`${req.issuedOn}T00:00:00Z`),
          issuedTo: req.issuedTo,
          purpose: req.purpose,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
          lines: {
            create: lines.map((l) => ({
              position: l.position,
              purchaseOrderLineId: l.id,
              description: l.description,
              unit: l.unit,
              quantity: l.quantity,
            })),
          },
        },
        include: issueInclude,
      });
      await this.audit.record(
        {
          event: 'stock_issue.created',
          area: 'stock',
          actor: auth,
          projectId: row.projectId,
          entityType: 'stock_issue',
          entityId: row.id,
          entityLabel: row.number,
          summary: `Created stock issue ${row.number}.`,
        },
        tx,
      );
      return this.issueView(row);
    });
  }

  async postIssue(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<StockIssueView> {
    const snapshot = await this.prisma.stockIssue.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!snapshot)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'STOCK_ISSUE_NOT_FOUND',
        'There is no such stock issue.',
      );
    await this.projects.assertVisible(auth, snapshot.projectId);
    if (
      snapshot.status !== 'DRAFT' ||
      snapshot.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString()
    )
      throw apiError(
        HttpStatus.CONFLICT,
        'STOCK_DOCUMENT_STALE',
        'Reload this draft before posting.',
      );
    const now = this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM stock_locations WHERE id = ${snapshot.locationId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM stock_issues WHERE id = ${id}::uuid FOR UPDATE`;
      const fresh = await tx.stockIssue.findUnique({ where: { id }, include: { lines: true } });
      if (
        !fresh ||
        fresh.status !== 'DRAFT' ||
        fresh.updatedAt.getTime() !== snapshot.updatedAt.getTime()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'STOCK_DOCUMENT_STALE',
          'Reload this draft before posting.',
        );
      const issueRates = new Map<string, bigint>();
      for (const line of fresh.lines) {
        const position = await this.positionFor(tx, fresh.locationId, line.description, line.unit);
        if (position.quantity.lt(line.quantity))
          throw apiError(
            HttpStatus.CONFLICT,
            'STOCK_INSUFFICIENT',
            `There is not enough ${line.description} at this location.`,
          );
        issueRates.set(line.id, position.averageRatePaise);
      }
      for (const line of fresh.lines)
        await tx.stockLedgerEntry.create({
          data: {
            projectId: fresh.projectId,
            locationId: fresh.locationId,
            purchaseOrderLineId: line.purchaseOrderLineId,
            issueLineId: line.id,
            movementType: 'ISSUE',
            quantity: line.quantity.negated(),
            unitCostPaise: issueRates.get(line.id) ?? 0n,
            referenceNumber: fresh.number,
            occurredAt: now,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
      const row = await tx.stockIssue.update({
        where: { id },
        data: {
          status: 'POSTED',
          postedAt: now,
          postedById: auth.user.id,
          postedByName: auth.user.displayName,
          updatedAt: now,
        },
        include: issueInclude,
      });
      await this.audit.record(
        {
          event: 'stock_issue.posted',
          area: 'stock',
          actor: auth,
          projectId: row.projectId,
          entityType: 'stock_issue',
          entityId: row.id,
          entityLabel: row.number,
          summary: `Posted stock issue ${row.number}.`,
        },
        tx,
      );
      return this.issueView(row);
    });
  }

  async createTransfer(auth: Authenticated, req: CreateStockTransfer): Promise<StockTransferView> {
    await this.projects.assertVisible(auth, req.projectId);
    const locations = await this.prisma.stockLocation.findMany({
      where: {
        id: { in: [req.sourceLocationId, req.destinationLocationId] },
        projectId: req.projectId,
        active: true,
      },
    });
    if (locations.length !== 2)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'STOCK_LOCATION_NOT_FOUND',
        'Choose two active locations in this project.',
      );
    const lines = await this.itemLines(req.projectId, req.lines);
    return this.prisma.$transaction(async (tx) => {
      const number = await this.numbering.next(tx, 'stock_transfer', {
        date: req.transferredOn,
        projectId: req.projectId,
      });
      const row = await tx.stockTransfer.create({
        data: {
          projectId: req.projectId,
          sourceLocationId: req.sourceLocationId,
          destinationLocationId: req.destinationLocationId,
          number,
          transferredOn: new Date(`${req.transferredOn}T00:00:00Z`),
          reason: req.reason,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
          lines: {
            create: lines.map((l) => ({
              position: l.position,
              purchaseOrderLineId: l.id,
              description: l.description,
              unit: l.unit,
              quantity: l.quantity,
            })),
          },
        },
        include: transferInclude,
      });
      await this.audit.record(
        {
          event: 'stock_transfer.created',
          area: 'stock',
          actor: auth,
          projectId: row.projectId,
          entityType: 'stock_transfer',
          entityId: row.id,
          entityLabel: row.number,
          summary: `Created stock transfer ${row.number}.`,
        },
        tx,
      );
      return this.transferView(row);
    });
  }

  async postTransfer(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<StockTransferView> {
    const snapshot = await this.prisma.stockTransfer.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!snapshot)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'STOCK_TRANSFER_NOT_FOUND',
        'There is no such stock transfer.',
      );
    await this.projects.assertVisible(auth, snapshot.projectId);
    if (
      snapshot.status !== 'DRAFT' ||
      snapshot.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString()
    )
      throw apiError(
        HttpStatus.CONFLICT,
        'STOCK_DOCUMENT_STALE',
        'Reload this draft before posting.',
      );
    const now = this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      const ids = [snapshot.sourceLocationId, snapshot.destinationLocationId].sort();
      for (const locId of ids)
        await tx.$queryRaw`SELECT id FROM stock_locations WHERE id = ${locId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM stock_transfers WHERE id = ${id}::uuid FOR UPDATE`;
      const fresh = await tx.stockTransfer.findUnique({ where: { id }, include: { lines: true } });
      if (
        !fresh ||
        fresh.status !== 'DRAFT' ||
        fresh.updatedAt.getTime() !== snapshot.updatedAt.getTime()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'STOCK_DOCUMENT_STALE',
          'Reload this draft before posting.',
        );
      const transferRates = new Map<string, bigint>();
      for (const line of fresh.lines) {
        const position = await this.positionFor(
          tx,
          fresh.sourceLocationId,
          line.description,
          line.unit,
        );
        if (position.quantity.lt(line.quantity))
          throw apiError(
            HttpStatus.CONFLICT,
            'STOCK_INSUFFICIENT',
            `There is not enough ${line.description} at the source location.`,
          );
        transferRates.set(line.id, position.averageRatePaise);
      }
      for (const line of fresh.lines) {
        const rate = transferRates.get(line.id) ?? 0n;
        await tx.stockLedgerEntry.create({
          data: {
            projectId: fresh.projectId,
            locationId: fresh.sourceLocationId,
            purchaseOrderLineId: line.purchaseOrderLineId,
            transferLineId: line.id,
            movementType: 'TRANSFER_OUT',
            quantity: line.quantity.negated(),
            unitCostPaise: rate,
            referenceNumber: fresh.number,
            occurredAt: now,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
        await tx.stockLedgerEntry.create({
          data: {
            projectId: fresh.projectId,
            locationId: fresh.destinationLocationId,
            purchaseOrderLineId: line.purchaseOrderLineId,
            transferLineId: line.id,
            movementType: 'TRANSFER_IN',
            quantity: line.quantity,
            unitCostPaise: rate,
            referenceNumber: fresh.number,
            occurredAt: now,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
      }
      const row = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'POSTED',
          postedAt: now,
          postedById: auth.user.id,
          postedByName: auth.user.displayName,
          updatedAt: now,
        },
        include: transferInclude,
      });
      await this.audit.record(
        {
          event: 'stock_transfer.posted',
          area: 'stock',
          actor: auth,
          projectId: row.projectId,
          entityType: 'stock_transfer',
          entityId: row.id,
          entityLabel: row.number,
          summary: `Posted stock transfer ${row.number}.`,
        },
        tx,
      );
      return this.transferView(row);
    });
  }
}
