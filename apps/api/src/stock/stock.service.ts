import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CreateGoodsReceiptRequest,
  type CreateStockLocationRequest,
  type GoodsReceiptView,
  type OrderableStockLineView,
  type StockBalanceView,
  type StockLocationView,
  availableReceiptQuantity,
  toIsoDateInIndia,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../access/project-access.service';
import { NumberingService } from '../settings/numbering.service';
import { AuditService } from '../audit/audit.service';

const decimal = (value: string) => new Prisma.Decimal(value);
const receiptInclude = {
  project: { select: { code: true } },
  location: { select: { name: true } },
  purchaseOrder: {
    select: { number: true, vendor: { select: { tallyName: true, legalName: true } } },
  },
  lines: {
    include: { purchaseOrderLine: { select: { quantity: true } } },
    orderBy: { position: 'asc' as const },
  },
} as const;

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly numbering: NumberingService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private present(
    row: Prisma.GoodsReceiptGetPayload<{ include: typeof receiptInclude }>,
  ): GoodsReceiptView {
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      locationId: row.locationId,
      locationName: row.location.name,
      purchaseOrderId: row.purchaseOrderId,
      purchaseOrderNumber: row.purchaseOrder.number ?? '',
      vendorName: row.purchaseOrder.vendor?.tallyName ?? row.purchaseOrder.vendor?.legalName ?? '',
      number: row.number,
      receivedOn: toIsoDateInIndia(row.receivedOn),
      deliveryNote: row.deliveryNote,
      status: row.status.toLowerCase() as GoodsReceiptView['status'],
      notes: row.notes,
      lines: row.lines.map((line) => ({
        id: line.id,
        purchaseOrderLineId: line.purchaseOrderLineId,
        description: line.description,
        unit: line.unit,
        orderedQty: line.purchaseOrderLine.quantity.toFixed(3),
        receivedQty: line.receivedQty.toFixed(3),
        acceptedQty: line.acceptedQty.toFixed(3),
        rejectedQty: line.rejectedQty.toFixed(3),
        rejectionNote: line.rejectionNote,
      })),
      createdByName: row.createdByName,
      postedByName: row.postedByName,
      postedAt: row.postedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async createLocation(
    auth: Authenticated,
    req: CreateStockLocationRequest,
  ): Promise<StockLocationView> {
    await this.projects.assertVisible(auth, req.projectId);
    if (req.blockId) {
      const block = await this.prisma.projectBlock.findFirst({
        where: { id: req.blockId, projectId: req.projectId },
      });
      if (!block)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'STOCK_LOCATION_NOT_FOUND',
          'Choose a block in this project.',
        );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.stockLocation.create({
        data: {
          projectId: req.projectId,
          blockId: req.blockId ?? null,
          code: req.code.trim().toUpperCase(),
          name: req.name.trim(),
        },
      });
      await this.audit.record(
        {
          event: 'stock_location.created',
          area: 'stock',
          actor: auth,
          projectId: req.projectId,
          entityType: 'stock_location',
          entityId: saved.id,
          entityLabel: saved.code,
          summary: `Created stock location ${saved.code}.`,
        },
        tx,
      );
      return saved;
    });
    return {
      id: row.id,
      projectId: row.projectId,
      blockId: row.blockId,
      code: row.code,
      name: row.name,
      active: row.active,
    };
  }

  async locations(auth: Authenticated, projectId?: string): Promise<StockLocationView[]> {
    const where = projectId
      ? { projectId, active: true }
      : { project: this.projects.projectWhere(auth), active: true };
    const rows = await this.prisma.stockLocation.findMany({
      where,
      orderBy: [{ projectId: 'asc' }, { code: 'asc' }],
    });
    for (const id of new Set(rows.map((row) => row.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      blockId: row.blockId,
      code: row.code,
      name: row.name,
      active: row.active,
    }));
  }

  async createReceipt(
    auth: Authenticated,
    req: CreateGoodsReceiptRequest,
  ): Promise<GoodsReceiptView> {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id: req.purchaseOrderId },
      include: { lines: true },
    });
    if (!po || po.status !== 'ISSUED')
      throw apiError(
        HttpStatus.CONFLICT,
        'GOODS_RECEIPT_REFUSED',
        'Goods can be received only against an issued purchase order.',
      );
    await this.projects.assertVisible(auth, po.projectId);
    const location = await this.prisma.stockLocation.findFirst({
      where: { id: req.locationId, projectId: po.projectId, active: true },
    });
    if (!location)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'STOCK_LOCATION_NOT_FOUND',
        'Choose an active stock location in this project.',
      );
    const lineById = new Map(po.lines.map((line) => [line.id, line]));
    const used = new Set<string>();
    for (const input of req.lines) {
      const source = lineById.get(input.purchaseOrderLineId);
      if (!source || used.has(source.id))
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'GOODS_RECEIPT_REFUSED',
          'Each receipt line must refer to a different line on this purchase order.',
        );
      used.add(source.id);
      const total = decimal(input.acceptedQty).add(decimal(input.rejectedQty));
      if (
        !decimal(input.receivedQty).eq(total) ||
        (decimal(input.rejectedQty).gt(0) && !input.rejectionNote?.trim())
      )
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'GOODS_RECEIPT_REFUSED',
          'Accepted plus rejected quantity must equal received quantity; rejected items need a note.',
        );
      const received = await this.prisma.goodsReceiptLine.findMany({
        where: { purchaseOrderLineId: source.id, receipt: { status: 'POSTED' } },
        select: { receivedQty: true },
      });
      const prior = received.reduce(
        (sum, item) => sum.add(item.receivedQty),
        new Prisma.Decimal(0),
      );
      if (decimal(input.receivedQty).gt(source.quantity.sub(prior)))
        throw apiError(
          HttpStatus.CONFLICT,
          'GOODS_RECEIPT_EXCEEDS_PO',
          'This receipt exceeds the quantity still due on the purchase order.',
        );
    }
    const now = this.clock.now();
    const receipt = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbering.next(tx, 'goods_receipt', {
        date: req.receivedOn,
        projectId: po.projectId,
      });
      const saved = await tx.goodsReceipt.create({
        data: {
          projectId: po.projectId,
          locationId: req.locationId,
          purchaseOrderId: po.id,
          number,
          receivedOn: new Date(`${req.receivedOn}T00:00:00.000Z`),
          deliveryNote: req.deliveryNote ?? null,
          notes: req.notes ?? null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: now,
          lines: {
            create: req.lines.map((line, position) => {
              const source = lineById.get(line.purchaseOrderLineId)!;
              return {
                purchaseOrderLineId: source.id,
                position,
                description: source.description,
                unit: source.unit,
                receivedQty: decimal(line.receivedQty),
                acceptedQty: decimal(line.acceptedQty),
                rejectedQty: decimal(line.rejectedQty),
                rejectionNote: line.rejectionNote ?? null,
              };
            }),
          },
        },
        include: receiptInclude,
      });
      await this.audit.record(
        {
          event: 'goods_receipt.created',
          area: 'stock',
          actor: auth,
          projectId: po.projectId,
          entityType: 'goods_receipt',
          entityId: saved.id,
          entityLabel: number,
          summary: `Started goods receipt ${number}.`,
        },
        tx,
      );
      return saved;
    });
    return this.present(receipt);
  }

  async postReceipt(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<GoodsReceiptView> {
    const row = await this.prisma.goodsReceipt.findUnique({
      where: { id },
      include: receiptInclude,
    });
    if (!row)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'GOODS_RECEIPT_NOT_FOUND',
        'There is no such goods receipt.',
      );
    await this.projects.assertVisible(auth, row.projectId);
    if (row.status !== 'DRAFT')
      throw apiError(
        HttpStatus.CONFLICT,
        'GOODS_RECEIPT_LOCKED',
        'Only a draft receipt can be posted.',
      );
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime())
      throw apiError(
        HttpStatus.CONFLICT,
        'GOODS_RECEIPT_CHANGED_SINCE_READ',
        'Reload the receipt before posting it.',
      );
    const now = this.clock.now();
    const posted = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM goods_receipts WHERE id = ${id}::uuid FOR UPDATE`;
      const fresh = await tx.goodsReceipt.findUnique({ where: { id }, include: receiptInclude });
      if (
        !fresh ||
        fresh.status !== 'DRAFT' ||
        fresh.updatedAt.getTime() !== row.updatedAt.getTime()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'GOODS_RECEIPT_CHANGED_SINCE_READ',
          'Reload the receipt before posting it.',
        );
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${fresh.purchaseOrderId}::uuid FOR UPDATE`;
      const currentPo = await tx.purchaseOrder.findUnique({
        where: { id: fresh.purchaseOrderId },
        select: { status: true },
      });
      if (currentPo?.status !== 'ISSUED')
        throw apiError(
          HttpStatus.CONFLICT,
          'GOODS_RECEIPT_REFUSED',
          'The purchase order is no longer open for deliveries.',
        );
      for (const line of fresh.lines) {
        const others = await tx.goodsReceiptLine.findMany({
          where: { purchaseOrderLineId: line.purchaseOrderLineId, receipt: { status: 'POSTED' } },
          select: { receivedQty: true },
        });
        const prior = others.reduce(
          (sum, item) => sum.add(item.receivedQty),
          new Prisma.Decimal(0),
        );
        if (line.receivedQty.gt(line.purchaseOrderLine.quantity.sub(prior)))
          throw apiError(
            HttpStatus.CONFLICT,
            'GOODS_RECEIPT_EXCEEDS_PO',
            'A concurrent receipt used this purchase order quantity.',
          );
        if (line.acceptedQty.gt(0))
          await tx.stockLedgerEntry.create({
            data: {
              projectId: fresh.projectId,
              locationId: fresh.locationId,
              purchaseOrderLineId: line.purchaseOrderLineId,
              receiptLineId: line.id,
              movementType: 'GOODS_RECEIPT',
              quantity: line.acceptedQty,
              unitCostPaise: (
                await tx.purchaseOrderLine.findUniqueOrThrow({
                  where: { id: line.purchaseOrderLineId },
                  select: { ratePaise: true },
                })
              ).ratePaise,
              referenceNumber: fresh.number,
              occurredAt: now,
              createdById: auth.user.id,
              createdByName: auth.user.displayName,
            },
          });
      }
      const saved = await tx.goodsReceipt.update({
        where: { id },
        data: {
          status: 'POSTED',
          postedAt: now,
          postedById: auth.user.id,
          postedByName: auth.user.displayName,
          updatedAt: now,
        },
        include: receiptInclude,
      });
      await this.audit.record(
        {
          event: 'goods_receipt.posted',
          area: 'stock',
          actor: auth,
          projectId: saved.projectId,
          entityType: 'goods_receipt',
          entityId: saved.id,
          entityLabel: saved.number,
          summary: `Posted goods receipt ${saved.number} to stock.`,
        },
        tx,
      );
      return saved;
    });
    return this.present(posted);
  }

  async listReceipts(auth: Authenticated, projectId?: string): Promise<GoodsReceiptView[]> {
    const rows = await this.prisma.goodsReceipt.findMany({
      where: projectId ? { projectId } : { project: this.projects.projectWhere(auth) },
      include: receiptInclude,
      orderBy: [{ receivedOn: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    for (const id of new Set(rows.map((row) => row.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((row) => this.present(row));
  }

  async orderableLines(auth: Authenticated, projectId?: string): Promise<OrderableStockLineView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.purchaseOrder.findMany({
      where: {
        status: 'ISSUED',
        ...(projectId ? { projectId } : { project: this.projects.projectWhere(auth) }),
      },
      include: {
        project: { select: { code: true } },
        vendor: { select: { tallyName: true, legalName: true } },
        lines: true,
      },
      orderBy: [{ issuedOn: 'desc' }, { number: 'desc' }],
      take: 500,
    });
    const ids = rows.flatMap((po) => po.lines.map((line) => line.id));
    const receipts = ids.length
      ? await this.prisma.goodsReceiptLine.findMany({
          where: { purchaseOrderLineId: { in: ids }, receipt: { status: 'POSTED' } },
          select: { purchaseOrderLineId: true, receivedQty: true },
        })
      : [];
    const received = new Map<string, Prisma.Decimal>();
    for (const line of receipts)
      received.set(
        line.purchaseOrderLineId,
        (received.get(line.purchaseOrderLineId) ?? new Prisma.Decimal(0)).add(line.receivedQty),
      );
    return rows.flatMap((po) =>
      po.lines.flatMap((line) => {
        const orderedQty = line.quantity.toFixed(3);
        const receivedQty = (received.get(line.id) ?? new Prisma.Decimal(0)).toFixed(3);
        const remainingQty = availableReceiptQuantity(orderedQty, receivedQty);
        return remainingQty === '0'
          ? []
          : [
              {
                projectId: po.projectId,
                projectCode: po.project.code,
                purchaseOrderId: po.id,
                purchaseOrderNumber: po.number ?? '',
                vendorName: po.vendor?.tallyName ?? po.vendor?.legalName ?? '',
                lineId: line.id,
                description: line.description,
                unit: line.unit,
                orderedQty,
                receivedQty,
                remainingQty,
              },
            ];
      }),
    );
  }

  async balances(
    auth: Authenticated,
    projectId?: string,
    locationId?: string,
  ): Promise<StockBalanceView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.stockLedgerEntry.findMany({
      where: {
        ...(projectId ? { projectId } : { project: this.projects.projectWhere(auth) }),
        ...(locationId ? { locationId } : {}),
      },
      include: { purchaseOrderLine: true },
      orderBy: { occurredAt: 'asc' },
    });
    const sums = new Map<string, { row: (typeof rows)[number]; quantity: Prisma.Decimal }>();
    for (const row of rows) {
      const description = row.purchaseOrderLine?.description.trim() ?? 'Stock item';
      const unit = row.purchaseOrderLine?.unit.trim() ?? '';
      const key = `${row.locationId}:${description.toLocaleLowerCase()}:${unit.toLocaleLowerCase()}`;
      const current = sums.get(key);
      if (current) current.quantity = current.quantity.add(row.quantity);
      else sums.set(key, { row, quantity: row.quantity });
    }
    return [...sums.values()]
      .map(({ row, quantity }) => ({
        projectId: row.projectId,
        locationId: row.locationId,
        purchaseOrderLineId: row.purchaseOrderLineId,
        description: row.purchaseOrderLine?.description ?? 'Stock item',
        unit: row.purchaseOrderLine?.unit ?? '',
        quantity: quantity.toFixed(3),
      }))
      .filter((row) => decimal(row.quantity).gt(0));
  }
}
