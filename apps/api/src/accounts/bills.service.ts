import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  approvalState,
  DEFAULT_PAYMENT_METHODS,
  gstRatesOn,
  poLineMoney,
  poSupplyType,
  sumPaise,
  toIsoDateInIndia,
  type CreatePayment,
  type CreateVendorBill,
  type HireVendorView,
  type IsoDate,
  type Paise,
  type UpdateVendorBill,
  type UpdatePayment,
  type BillMatchOptions,
  type PaymentView,
  type VendorBillView,
} from '@erp/shared';
import { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { ApprovalRulesService } from '../settings/approval-rules.service';
import { NumberingService } from '../settings/numbering.service';
import { PrismaService } from '../prisma/prisma.service';
import { GstRatesService } from '../purchase/gst-rates.service';

const include = {
  project: { select: { code: true } },
  vendor: { select: { tallyName: true, legalName: true, gstin: true } },
  purchaseOrder: { select: { number: true } },
  lines: { orderBy: { position: 'asc' as const } },
  approvals: { orderBy: [{ round: 'asc' as const }, { step: 'asc' as const }] },
  allocations: { where: { payment: { status: 'PAID' } } },
} satisfies Prisma.VendorBillInclude;
type BillRow = Prisma.VendorBillGetPayload<{ include: typeof include }>;
const dateOf = (d: IsoDate) => new Date(`${d}T00:00:00.000Z`);
const qtyMilli = (d: Prisma.Decimal) => {
  const [w, f = ''] = d.toFixed(3).split('.');
  return BigInt(w!) * 1000n + BigInt(f);
};

@Injectable()
export class BillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly numbering: NumberingService,
    private readonly approvals: ApprovalRulesService,
    private readonly audit: AuditService,
    private readonly gst: GstRatesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private view(r: BillRow): VendorBillView {
    const paid = r.allocations.reduce((s, a) => s + a.amountPaise, 0n);
    const total = r.totalPaise;
    return {
      id: r.id,
      projectId: r.projectId,
      projectCode: r.project.code,
      vendorId: r.vendorId,
      vendorName: r.vendor.tallyName || r.vendor.legalName,
      number: r.number,
      supplierInvoiceNumber: r.supplierInvoiceNumber,
      invoiceDate: toIsoDateInIndia(r.invoiceDate),
      dueDate: toIsoDateInIndia(r.dueDate),
      purchaseOrderId: r.purchaseOrderId,
      purchaseOrderNumber: r.purchaseOrder?.number ?? null,
      nonPoReason: r.nonPoReason,
      taxablePaise: r.taxablePaise.toString(),
      taxPaise: r.taxPaise.toString(),
      totalPaise: total.toString(),
      paidPaise: paid.toString(),
      outstandingPaise: (total - paid).toString(),
      status: r.status.toLowerCase() as VendorBillView['status'],
      note: r.note,
      updatedAt: r.updatedAt.toISOString(),
      lines: r.lines.map((l) => ({
        id: l.id,
        purchaseOrderLineId: l.purchaseOrderLineId ?? undefined,
        receiptLineId: l.receiptLineId ?? undefined,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity.toFixed(3),
        ratePaise: l.ratePaise.toString(),
        taxablePaise: l.taxablePaise.toString(),
        gstRateBp: l.gstRateBp,
        cgstPaise: l.cgstPaise.toString(),
        sgstPaise: l.sgstPaise.toString(),
        igstPaise: l.igstPaise.toString(),
        totalPaise: l.totalPaise.toString(),
      })),
    };
  }

  async list(
    auth: Authenticated,
    projectId?: string,
    status?: string,
    vendorId?: string,
  ): Promise<VendorBillView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.vendorBill.findMany({
      where: {
        ...(projectId ? { projectId } : { project: this.projects.projectWhere(auth) }),
        ...(status ? { status: status.toUpperCase() as never } : {}),
        ...(vendorId ? { vendorId } : {}),
      },
      include,
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    for (const id of new Set(rows.map((r) => r.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((r) => this.view(r));
  }

  async get(auth: Authenticated, id: string): Promise<VendorBillView> {
    const row = await this.prisma.vendorBill.findUnique({ where: { id }, include });
    if (!row)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'VENDOR_BILL_NOT_FOUND',
        'There is no such vendor bill.',
      );
    await this.projects.assertVisible(auth, row.projectId);
    return this.view(row);
  }

  async vendors(): Promise<HireVendorView[]> {
    const rows = await this.prisma.party.findMany({
      where: { active: true, isCreditor: true },
      orderBy: { tallyName: 'asc' },
      select: { id: true, tallyName: true, legalName: true },
    });
    return rows.map((r) => ({ id: r.id, name: r.tallyName || r.legalName }));
  }

  async matchOptions(auth: Authenticated, projectId?: string): Promise<BillMatchOptions> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const liveStatuses = ['SUBMITTED', 'APPROVED', 'PART_PAID', 'PAID'] as const;
    const [vendors, pos, projects, company] = await Promise.all([
      this.prisma.party.findMany({
        where: { active: true, isCreditor: true },
        orderBy: { tallyName: 'asc' },
        select: { id: true, tallyName: true, legalName: true, stateCode: true },
      }),
      this.prisma.purchaseOrder.findMany({
        where: {
          status: { in: ['APPROVED', 'ISSUED', 'CLOSED'] },
          ...(projectId ? { projectId } : { project: this.projects.projectWhere(auth) }),
          vendorId: { not: null },
        },
        include: {
          project: { select: { code: true } },
          vendor: { select: { id: true, tallyName: true, legalName: true } },
          lines: {
            orderBy: { position: 'asc' },
            include: {
              goodsReceiptLines: {
                where: { receipt: { status: 'POSTED' } },
                include: {
                  receipt: { select: { number: true } },
                  vendorBillLines: {
                    where: { bill: { status: { in: [...liveStatuses] } } },
                    select: { quantity: true },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 500,
      }),
      this.prisma.project.findMany({
        where: projectId ? { id: projectId } : this.projects.projectWhere(auth),
        select: { id: true, code: true, name: true, stateCode: true },
        orderBy: { code: 'asc' },
        take: 500,
      }),
      this.prisma.companyProfile.findUnique({ where: { id: 1 }, select: { stateCode: true } }),
    ]);
    const purchaseOrders = pos.flatMap((po) => {
      if (!po.vendorId || !po.vendor) return [];
      return [
        {
          id: po.id,
          number: po.number ?? `Draft ${po.id.slice(0, 8)}`,
          projectId: po.projectId,
          projectCode: po.project.code,
          vendorId: po.vendorId,
          vendorName: po.vendor.tallyName || po.vendor.legalName,
          supplyType: (po.supplyType === 'inter' ? 'inter' : 'intra') as 'intra' | 'inter',
          lines: po.lines.flatMap((l) => {
            if (l.ratePaise === null || l.gstRateBp === null) return [];
            const receipts = l.goodsReceiptLines
              .map((receipt) => {
                const already = receipt.vendorBillLines.reduce(
                  (s, bl) => s + qtyMilli(bl.quantity),
                  0n,
                );
                const remaining = qtyMilli(receipt.acceptedQty) - already;
                return remaining > 0n
                  ? {
                      receiptLineId: receipt.id,
                      receiptNumber: receipt.receipt.number,
                      acceptedRemaining: `${remaining / 1000n}.${(remaining % 1000n).toString().padStart(3, '0')}`,
                    }
                  : null;
              })
              .filter((x): x is NonNullable<typeof x> => x !== null);
            return receipts.length
              ? [
                  {
                    purchaseOrderLineId: l.id,
                    description: l.description,
                    unit: l.unit,
                    ratePaise: l.ratePaise.toString(),
                    discountBp: l.discountBp,
                    gstRateBp: l.gstRateBp,
                    receipts,
                  },
                ]
              : [];
          }),
        },
      ];
    });
    for (const id of new Set(purchaseOrders.map((po) => po.projectId)))
      await this.projects.assertVisible(auth, id);
    return {
      vendors: vendors.map((v) => ({
        id: v.id,
        name: v.tallyName || v.legalName,
        stateCode: v.stateCode,
      })),
      projects,
      companyStateCode: company?.stateCode ?? null,
      purchaseOrders,
    };
  }

  private async validateLines(
    tx: Prisma.TransactionClient,
    req: CreateVendorBill,
  ): Promise<Prisma.VendorBillLineCreateWithoutBillInput[]> {
    const po = req.purchaseOrderId
      ? await tx.purchaseOrder.findUnique({
          where: { id: req.purchaseOrderId },
          include: { lines: true },
        })
      : null;
    if (
      req.purchaseOrderId &&
      (!po ||
        po.projectId !== req.projectId ||
        po.vendorId !== req.vendorId ||
        !['APPROVED', 'ISSUED', 'CLOSED'].includes(po.status))
    ) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'BILL_PO_MISMATCH',
        'Choose an approved purchase order for this project and vendor.',
      );
    }
    const project = await tx.project.findUnique({
      where: { id: req.projectId },
      select: { stateCode: true },
    });
    const company = await tx.companyProfile.findUnique({
      where: { id: 1 },
      select: { stateCode: true },
    });
    const vendor = await tx.party.findUnique({
      where: { id: req.vendorId },
      select: { stateCode: true, gstin: true },
    });
    const supply = po
      ? po.supplyType === 'inter'
        ? 'inter'
        : 'intra'
      : poSupplyType(
          vendor ?? { stateCode: null, gstin: null },
          project?.stateCode ?? company?.stateCode ?? null,
        ).supply;
    const activeRates = gstRatesOn(await this.gst.list(), req.invoiceDate);
    const acceptedLines: Prisma.VendorBillLineCreateWithoutBillInput[] = [];
    for (const [i, line] of req.lines.entries()) {
      const poLine = line.purchaseOrderLineId
        ? po?.lines.find((l) => l.id === line.purchaseOrderLineId)
        : undefined;
      if (
        req.purchaseOrderId &&
        (!poLine || !line.receiptLineId || poLine.ratePaise === null || poLine.gstRateBp === null)
      ) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'BILL_PO_LINE_MISMATCH',
          'Choose a received line from this purchase order.',
        );
      }
      if (poLine) {
        const receiptLine = await tx.goodsReceiptLine.findUnique({
          where: { id: line.receiptLineId! },
          include: { receipt: true },
        });
        if (
          !receiptLine ||
          receiptLine.purchaseOrderLineId !== poLine.id ||
          receiptLine.receipt.purchaseOrderId !== po?.id ||
          receiptLine.receipt.status !== 'POSTED'
        ) {
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'BILL_RECEIPT_MISMATCH',
            'Choose a posted receipt for this purchase order line.',
          );
        }
      }
      if (
        poLine &&
        (BigInt(line.ratePaise) !== poLine.ratePaise || line.gstRateBp !== poLine.gstRateBp)
      ) {
        throw apiError(
          HttpStatus.CONFLICT,
          'BILL_PO_RATE_MISMATCH',
          'The bill rate and GST rate must match the issued purchase order.',
        );
      }
      if (!poLine && (!activeRates || !activeRates.includes(line.gstRateBp)))
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'BILL_GST_RATE_INVALID',
          'Choose a GST rate in force on the invoice date from Admin settings.',
        );
      const expected = poLineMoney(
        line.quantity,
        BigInt(line.ratePaise) as Paise,
        poLine?.discountBp ?? 0,
        line.gstRateBp,
        supply,
      );
      if (
        BigInt(line.taxablePaise) !== expected.taxable ||
        BigInt(line.cgstPaise) !== expected.cgst ||
        BigInt(line.sgstPaise) !== expected.sgst ||
        BigInt(line.igstPaise) !== expected.igst
      ) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'BILL_LINE_TOTAL_MISMATCH',
          `Line ${i + 1} tax split does not match the entered rate and dated GST rate.`,
        );
      }
      acceptedLines.push({
        position: i + 1,
        description: poLine?.description ?? line.description,
        unit: poLine?.unit ?? line.unit,
        quantity: new Prisma.Decimal(line.quantity),
        ratePaise: BigInt(line.ratePaise),
        taxablePaise: expected.taxable,
        gstRateBp: line.gstRateBp,
        cgstPaise: expected.cgst,
        sgstPaise: expected.sgst,
        igstPaise: expected.igst,
        totalPaise: expected.total,
        ...(poLine
          ? {
              purchaseOrderLine: { connect: { id: poLine.id } },
              receiptLine: { connect: { id: line.receiptLineId! } },
            }
          : {}),
      });
    }
    return acceptedLines;
  }

  async create(auth: Authenticated, req: CreateVendorBill): Promise<VendorBillView> {
    await this.projects.assertVisible(auth, req.projectId);
    const vendor = await this.prisma.party.findFirst({
      where: { id: req.vendorId, active: true, isCreditor: true },
    });
    if (!vendor)
      throw apiError(HttpStatus.BAD_REQUEST, 'BILL_VENDOR_NOT_FOUND', 'Choose an active creditor.');
    const saved = await this.prisma.$transaction(async (tx) => {
      const lines = await this.validateLines(tx, req);
      const taxable = sumPaise(lines.map((l) => BigInt(l.taxablePaise!).toString()));
      const tax = sumPaise(
        lines.map((l) =>
          (BigInt(l.cgstPaise!) + BigInt(l.sgstPaise!) + BigInt(l.igstPaise!)).toString(),
        ),
      );
      const total = BigInt(taxable) + BigInt(tax);
      if (total <= 0n)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'BILL_AMOUNT_ZERO',
          'A bill total must be more than zero.',
        );
      const key = req.supplierInvoiceNumber.trim().toLocaleUpperCase('en-IN');
      if (
        await tx.vendorBill.findUnique({
          where: { vendorId_invoiceKey: { vendorId: req.vendorId, invoiceKey: key } },
          select: { id: true },
        })
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'BILL_DUPLICATE_INVOICE',
          'A bill with this supplier invoice number already exists for this vendor.',
        );
      const row = await tx.vendorBill.create({
        data: {
          projectId: req.projectId,
          vendorId: req.vendorId,
          purchaseOrderId: req.purchaseOrderId,
          supplierInvoiceNumber: req.supplierInvoiceNumber.trim(),
          invoiceKey: key,
          invoiceDate: dateOf(req.invoiceDate),
          dueDate: dateOf(req.dueDate),
          nonPoReason: req.purchaseOrderId ? null : req.nonPoReason,
          taxablePaise: BigInt(taxable),
          taxPaise: BigInt(tax),
          totalPaise: total,
          note: req.note,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
          lines: { create: lines },
        },
        include,
      });
      await this.audit.record(
        {
          event: 'vendor_bill.created',
          area: 'bills_payments',
          actor: auth,
          projectId: row.projectId,
          entityType: 'vendor_bill',
          entityId: row.id,
          summary: 'Created a draft vendor bill.',
          details: { totalPaise: total.toString(), nonPo: !req.purchaseOrderId },
        },
        tx,
      );
      return row;
    });
    return this.view(saved);
  }

  async updateDraft(
    auth: Authenticated,
    id: string,
    req: UpdateVendorBill,
  ): Promise<VendorBillView> {
    await this.projects.assertVisible(auth, req.values.projectId);
    const vendor = await this.prisma.party.findFirst({
      where: { id: req.values.vendorId, active: true, isCreditor: true },
    });
    if (!vendor)
      throw apiError(HttpStatus.BAD_REQUEST, 'BILL_VENDOR_NOT_FOUND', 'Choose an active creditor.');
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.vendorBill.findUnique({ where: { id } });
      if (!before)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'VENDOR_BILL_NOT_FOUND',
          'There is no such vendor bill.',
        );
      await this.projects.assertVisible(auth, before.projectId);
      if (before.status !== 'DRAFT')
        throw apiError(
          HttpStatus.CONFLICT,
          'VENDOR_BILL_LOCKED',
          'Only a draft bill can be changed.',
        );
      if (before.updatedAt.toISOString() !== new Date(req.expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'VENDOR_BILL_STALE',
          'Reload this bill before changing it.',
        );
      const lines = await this.validateLines(tx, req.values);
      const taxable = BigInt(sumPaise(lines.map((l) => String(l.taxablePaise))));
      const tax = BigInt(
        sumPaise(
          lines.map((l) =>
            (
              BigInt(String(l.cgstPaise)) +
              BigInt(String(l.sgstPaise)) +
              BigInt(String(l.igstPaise))
            ).toString(),
          ),
        ),
      );
      const total = taxable + tax;
      if (total <= 0n)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'BILL_AMOUNT_ZERO',
          'A bill total must be more than zero.',
        );
      const invoiceKey = req.values.supplierInvoiceNumber.trim().toLocaleUpperCase('en-IN');
      const duplicate = await tx.vendorBill.findUnique({
        where: { vendorId_invoiceKey: { vendorId: req.values.vendorId, invoiceKey } },
        select: { id: true },
      });
      if (duplicate && duplicate.id !== id)
        throw apiError(
          HttpStatus.CONFLICT,
          'BILL_DUPLICATE_INVOICE',
          'A bill with this supplier invoice number already exists for this vendor.',
        );
      const updated = await tx.vendorBill.update({
        where: { id },
        data: {
          projectId: req.values.projectId,
          vendorId: req.values.vendorId,
          purchaseOrderId: req.values.purchaseOrderId,
          supplierInvoiceNumber: req.values.supplierInvoiceNumber.trim(),
          invoiceKey,
          invoiceDate: dateOf(req.values.invoiceDate),
          dueDate: dateOf(req.values.dueDate),
          nonPoReason: req.values.purchaseOrderId ? null : req.values.nonPoReason,
          taxablePaise: taxable,
          taxPaise: tax,
          totalPaise: total,
          note: req.values.note,
          updatedAt: this.clock.now(),
          lines: { deleteMany: {}, create: lines },
        },
        include,
      });
      await this.audit.record(
        {
          event: 'vendor_bill.updated',
          area: 'bills_payments',
          actor: auth,
          projectId: updated.projectId,
          entityType: 'vendor_bill',
          entityId: id,
          entityLabel: updated.number ?? undefined,
          summary: 'Updated a draft vendor bill.',
          details: { totalPaise: total.toString() },
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async submit(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<VendorBillView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.vendorBill.findUnique({ where: { id }, include });
      if (!row)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'VENDOR_BILL_NOT_FOUND',
          'There is no such vendor bill.',
        );
      await this.projects.assertVisible(auth, row.projectId);
      if (row.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'VENDOR_BILL_STALE',
          'Reload this bill before submitting it.',
        );
      if (row.status !== 'DRAFT' || row.totalPaise <= 0n)
        throw apiError(
          HttpStatus.CONFLICT,
          'VENDOR_BILL_LOCKED',
          'Only a positive-value draft bill can be submitted.',
        );
      if (row.purchaseOrderId) {
        const receiptIds = [
          ...new Set(row.lines.flatMap((l) => (l.receiptLineId ? [l.receiptLineId] : []))),
        ].sort();
        for (const receiptId of receiptIds)
          await tx.$queryRaw`SELECT id FROM goods_receipt_lines WHERE id = ${receiptId}::uuid FOR UPDATE`;
        for (const receiptId of receiptIds) {
          const receipt = await tx.goodsReceiptLine.findUnique({ where: { id: receiptId } });
          if (!receipt)
            throw apiError(
              HttpStatus.CONFLICT,
              'BILL_RECEIPT_MISSING',
              'A matched receipt line no longer exists.',
            );
          const used = await tx.vendorBillLine.aggregate({
            where: {
              receiptLineId: receiptId,
              billId: { not: id },
              bill: { status: { in: ['SUBMITTED', 'APPROVED', 'PART_PAID', 'PAID'] } },
            },
            _sum: { quantity: true },
          });
          const billedMilli = used._sum.quantity ? qtyMilli(used._sum.quantity) : 0n;
          const thisMilli = row.lines
            .filter((l) => l.receiptLineId === receiptId)
            .reduce((s, l) => s + qtyMilli(l.quantity), 0n);
          if (billedMilli + thisMilli > qtyMilli(receipt.acceptedQty))
            throw apiError(
              HttpStatus.CONFLICT,
              'BILL_RECEIPT_QUANTITY_EXCEEDED',
              'The bill quantity exceeds the remaining accepted receipt quantity.',
            );
        }
      }
      const date = toIsoDateInIndia(row.invoiceDate);
      const policy = await this.approvals.policyOn('vendor_bill', date, tx);
      const number = row.number ?? (await this.numbering.next(tx, 'vendor_bill', { date }));
      const updated = await tx.vendorBill.update({
        where: { id },
        data: {
          number,
          status: 'SUBMITTED',
          approvalPolicyId: policy.id,
          routeAmountPaise: row.totalPaise,
          round: row.round + 1,
          submittedAt: this.clock.now(),
          updatedAt: this.clock.now(),
        },
        include,
      });
      await this.audit.record(
        {
          event: 'vendor_bill.submitted',
          area: 'bills_payments',
          actor: auth,
          projectId: row.projectId,
          entityType: 'vendor_bill',
          entityId: id,
          entityLabel: number,
          summary: `Submitted vendor bill ${number} for approval.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async approve(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<VendorBillView> {
    return this.approveOrReturn(auth, id, expectedUpdatedAt, 'approve', note);
  }

  async returnToDraft(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note: string,
  ): Promise<VendorBillView> {
    return this.approveOrReturn(auth, id, expectedUpdatedAt, 'return', note);
  }

  private async approveOrReturn(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    action: 'approve' | 'return',
    note?: string,
  ): Promise<VendorBillView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.vendorBill.findUnique({ where: { id }, include });
      if (!row)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'VENDOR_BILL_NOT_FOUND',
          'There is no such vendor bill.',
        );
      await this.projects.assertVisible(auth, row.projectId);
      if (row.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'VENDOR_BILL_STALE',
          'Reload this bill before changing it.',
        );
      if (row.status !== 'SUBMITTED' || !row.approvalPolicyId || !row.routeAmountPaise)
        throw apiError(
          HttpStatus.CONFLICT,
          'VENDOR_BILL_LOCKED',
          'Only a submitted bill can be approved or returned.',
        );
      if (action === 'return') {
        const updated = await tx.vendorBill.update({
          where: { id },
          data: { status: 'DRAFT', updatedAt: this.clock.now() },
          include,
        });
        await this.audit.record(
          {
            event: 'vendor_bill.returned',
            area: 'bills_payments',
            actor: auth,
            projectId: row.projectId,
            entityType: 'vendor_bill',
            entityId: id,
            entityLabel: row.number ?? undefined,
            summary: `Returned vendor bill ${row.number} for changes: ${note}.`,
          },
          tx,
        );
        return updated;
      }
      const date = toIsoDateInIndia(row.invoiceDate);
      const given = row.approvals.filter((a) => a.round === row.round);
      const ctx = {
        makerUserId: row.createdById,
        approvals: given.map((a) => ({ userId: a.userId, roleKey: a.roleKey })),
      };
      await this.approvals.assertMayApprove(
        auth,
        'vendor_bill',
        row.routeAmountPaise as Paise,
        date,
        ctx,
        tx,
      );
      const policy = await this.approvals.policyOn('vendor_bill', date, tx);
      const after = approvalState(policy.policy, row.routeAmountPaise as Paise, {
        ...ctx,
        approvals: [...ctx.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
      });
      const step = given.length + 1;
      await tx.vendorBillApproval.create({
        data: {
          billId: id,
          round: row.round,
          step,
          userId: auth.user.id,
          userName: auth.user.displayName,
          roleKey: auth.role.key,
          roleName: auth.role.name,
          note: note || null,
        },
      });
      const updated = await tx.vendorBill.update({
        where: { id },
        data: {
          ...(after.status === 'approved'
            ? { status: 'APPROVED', approvedAt: this.clock.now() }
            : {}),
          updatedAt: this.clock.now(),
        },
        include,
      });
      if (after.status === 'approved') {
        const snapshot = row.lines.reduce(
          (s, line) => ({
            taxable: s.taxable + line.taxablePaise,
            cgst: s.cgst + line.cgstPaise,
            sgst: s.sgst + line.sgstPaise,
            igst: s.igst + line.igstPaise,
          }),
          { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n },
        );
        await tx.gstCreditReview.create({
          data: {
            billId: row.id,
            projectId: row.projectId,
            vendorId: row.vendorId,
            taxPeriod: date.slice(0, 7),
            gstinSnapshot: row.vendor.gstin,
            taxablePaise: snapshot.taxable,
            cgstPaise: snapshot.cgst,
            sgstPaise: snapshot.sgst,
            igstPaise: snapshot.igst,
          },
        });
      }
      await this.audit.record(
        {
          event:
            after.status === 'approved' ? 'vendor_bill.approved' : 'vendor_bill.approval_given',
          area: 'bills_payments',
          actor: auth,
          projectId: row.projectId,
          entityType: 'vendor_bill',
          entityId: id,
          entityLabel: row.number ?? undefined,
          summary: `${after.status === 'approved' ? 'Approved' : 'Recorded approval for'} vendor bill ${row.number}.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }
}

const paymentInclude = {
  project: { select: { code: true } },
  vendor: { select: { tallyName: true, legalName: true } },
  allocations: {
    include: { bill: { select: { number: true, supplierInvoiceNumber: true } } },
    orderBy: { billId: 'asc' as const },
  },
} satisfies Prisma.VendorPaymentInclude;
type PaymentRow = Prisma.VendorPaymentGetPayload<{ include: typeof paymentInclude }>;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly numbering: NumberingService,
    private readonly approvals: ApprovalRulesService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private view(r: PaymentRow): PaymentView {
    return {
      id: r.id,
      projectId: r.projectId,
      projectCode: r.project.code,
      vendorId: r.vendorId,
      vendorName: r.vendor.tallyName || r.vendor.legalName,
      number: r.number,
      paymentDate: toIsoDateInIndia(r.paymentDate),
      method: r.method,
      methodLabel: r.methodLabel,
      reference: r.reference,
      totalPaise: r.totalPaise.toString(),
      grossPaise: (r.grossPaise > 0n ? r.grossPaise : r.totalPaise + r.tdsPaise).toString(),
      tdsPaise: r.tdsPaise.toString(),
      status: r.status.toLowerCase() as PaymentView['status'],
      note: r.note,
      updatedAt: r.updatedAt.toISOString(),
      allocations: r.allocations.map((a) => ({
        billId: a.billId,
        billNumber: a.bill.number,
        supplierInvoiceNumber: a.bill.supplierInvoiceNumber,
        amountPaise: a.amountPaise.toString(),
      })),
    };
  }

  async list(
    auth: Authenticated,
    projectId?: string,
    status?: string,
    vendorId?: string,
  ): Promise<PaymentView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.vendorPayment.findMany({
      where: {
        ...(projectId ? { projectId } : { project: this.projects.projectWhere(auth) }),
        ...(status ? { status: status.toUpperCase() as never } : {}),
        ...(vendorId ? { vendorId } : {}),
      },
      include: paymentInclude,
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    for (const id of new Set(rows.map((r) => r.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((r) => this.view(r));
  }

  async create(auth: Authenticated, req: CreatePayment): Promise<PaymentView> {
    await this.projects.assertVisible(auth, req.projectId);
    const vendor = await this.prisma.party.findFirst({
      where: { id: req.vendorId, active: true, isCreditor: true },
    });
    if (!vendor)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'PAYMENT_VENDOR_NOT_FOUND',
        'Choose an active creditor.',
      );
    const saved = await this.prisma.$transaction(async (tx) => {
      const methodLabel = await this.assertMethod(tx, req.method);
      const ids = req.allocations.map((a) => a.billId).sort();
      for (const id of ids)
        await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${id}::uuid FOR UPDATE`;
      const bills = await tx.vendorBill.findMany({
        where: { id: { in: ids } },
        include: { allocations: { where: { payment: { status: 'PAID' } } } },
      });
      const byId = new Map(bills.map((b) => [b.id, b]));
      let total = 0n;
      for (const a of req.allocations) {
        const b = byId.get(a.billId);
        if (
          !b ||
          b.projectId !== req.projectId ||
          b.vendorId !== req.vendorId ||
          !['APPROVED', 'PART_PAID'].includes(b.status)
        ) {
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'PAYMENT_BILL_MISMATCH',
            'Payments can only allocate to approved bills for the same project and vendor.',
          );
        }
        const already = b.allocations.reduce((s, x) => s + x.amountPaise, 0n);
        const outstanding = b.totalPaise - already;
        if (BigInt(a.amountPaise) <= 0n || BigInt(a.amountPaise) > outstanding)
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_EXCEEDS_BILL',
            'An allocation exceeds the bill balance.',
          );
        total += BigInt(a.amountPaise);
      }
      if (total <= 0n)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'PAYMENT_AMOUNT_ZERO',
          'Payment total must be more than zero.',
        );
      const row = await tx.vendorPayment.create({
        data: {
          projectId: req.projectId,
          vendorId: req.vendorId,
          paymentDate: dateOf(req.paymentDate),
          method: req.method,
          methodLabel,
          reference: req.reference,
          note: req.note,
          totalPaise: total,
          grossPaise: total,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
          allocations: {
            create: req.allocations.map((a) => ({
              billId: a.billId,
              amountPaise: BigInt(a.amountPaise),
            })),
          },
        },
        include: paymentInclude,
      });
      await this.audit.record(
        {
          event: 'payment.created',
          area: 'bills_payments',
          actor: auth,
          projectId: row.projectId,
          entityType: 'payment',
          entityId: row.id,
          summary: 'Created a draft payment voucher.',
          details: { totalPaise: total.toString(), allocationCount: req.allocations.length },
        },
        tx,
      );
      return row;
    });
    return this.view(saved);
  }

  async updateDraft(auth: Authenticated, id: string, req: UpdatePayment): Promise<PaymentView> {
    await this.projects.assertVisible(auth, req.values.projectId);
    const saved = await this.prisma.$transaction(async (tx) => {
      const methodLabel = await this.assertMethod(tx, req.values.method);
      await tx.$queryRaw`SELECT id FROM vendor_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.vendorPayment.findUnique({ where: { id }, include: paymentInclude });
      if (!before)
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'There is no such payment.');
      await this.projects.assertVisible(auth, before.projectId);
      if (before.status !== 'DRAFT')
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_LOCKED',
          'Only a draft payment can be changed.',
        );
      if (before.updatedAt.toISOString() !== new Date(req.expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_STALE',
          'Reload this payment before changing it.',
        );
      const vendor = await tx.party.findFirst({
        where: { id: req.values.vendorId, active: true, isCreditor: true },
      });
      if (!vendor)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'PAYMENT_VENDOR_NOT_FOUND',
          'Choose an active creditor.',
        );
      const ids = [
        ...new Set([
          ...before.allocations.map((a) => a.billId),
          ...req.values.allocations.map((a) => a.billId),
        ]),
      ].sort();
      for (const billId of ids)
        await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${billId}::uuid FOR UPDATE`;
      const bills = await tx.vendorBill.findMany({
        where: { id: { in: ids } },
        include: { allocations: { where: { payment: { status: 'PAID' } } } },
      });
      const byId = new Map(bills.map((b) => [b.id, b]));
      let total = 0n;
      for (const allocation of req.values.allocations) {
        const bill = byId.get(allocation.billId);
        if (
          !bill ||
          bill.projectId !== req.values.projectId ||
          bill.vendorId !== req.values.vendorId ||
          !['APPROVED', 'PART_PAID'].includes(bill.status)
        )
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'PAYMENT_BILL_MISMATCH',
            'Choose approved bills for the same project and vendor.',
          );
        const paid = bill.allocations.reduce((s, a) => s + a.amountPaise, 0n);
        if (
          BigInt(allocation.amountPaise) <= 0n ||
          BigInt(allocation.amountPaise) > bill.totalPaise - paid
        )
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_EXCEEDS_BILL',
            'An allocation exceeds the bill balance.',
          );
        total += BigInt(allocation.amountPaise);
      }
      const updated = await tx.vendorPayment.update({
        where: { id },
        data: {
          projectId: req.values.projectId,
          vendorId: req.values.vendorId,
          paymentDate: dateOf(req.values.paymentDate),
          method: req.values.method,
          methodLabel,
          reference: req.values.reference,
          note: req.values.note,
          totalPaise: total,
          grossPaise: total,
          updatedAt: this.clock.now(),
          allocations: {
            deleteMany: {},
            create: req.values.allocations.map((a) => ({
              billId: a.billId,
              amountPaise: BigInt(a.amountPaise),
            })),
          },
        },
        include: paymentInclude,
      });
      await this.audit.record(
        {
          event: 'payment.updated',
          area: 'bills_payments',
          actor: auth,
          projectId: updated.projectId,
          entityType: 'payment',
          entityId: id,
          entityLabel: updated.number ?? undefined,
          summary: 'Updated a draft payment voucher.',
          details: { totalPaise: total.toString() },
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async methods(): Promise<{ key: string; label: string }[]> {
    const row = await this.prisma.accountsSettings.findUnique({
      where: { id: 1 },
      select: { paymentMethods: true },
    });
    return Array.isArray(row?.paymentMethods)
      ? (row.paymentMethods as { key: string; label: string }[])
      : [...DEFAULT_PAYMENT_METHODS];
  }

  private async assertMethod(tx: Prisma.TransactionClient, method: string): Promise<string> {
    const row = await tx.accountsSettings.findUnique({
      where: { id: 1 },
      select: { paymentMethods: true },
    });
    const methods = Array.isArray(row?.paymentMethods)
      ? (row.paymentMethods as { key: string; label: string }[])
      : DEFAULT_PAYMENT_METHODS;
    const chosen = methods.find((x) => x.key === method);
    if (!chosen)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'PAYMENT_METHOD_INVALID',
        'Choose a payment method currently configured by Admin.',
      );
    return chosen.label;
  }

  async submit(auth: Authenticated, id: string, expectedUpdatedAt: string): Promise<PaymentView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.vendorPayment.findUnique({ where: { id }, include: paymentInclude });
      if (!before)
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'There is no such payment.');
      await this.projects.assertVisible(auth, before.projectId);
      if (before.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_STALE',
          'Reload this payment before submitting it.',
        );
      if (before.status !== 'DRAFT')
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_LOCKED',
          'Only a draft payment can be submitted.',
        );
      const date = toIsoDateInIndia(before.paymentDate);
      const policy = await this.approvals.policyOn('payment', date, tx);
      const number = before.number ?? (await this.numbering.next(tx, 'payment_voucher', { date }));
      const updated = await tx.vendorPayment.update({
        where: { id },
        data: {
          number,
          status: 'SUBMITTED',
          approvalPolicyId: policy.id,
          routeAmountPaise: before.totalPaise,
          round: before.round + 1,
          submittedAt: this.clock.now(),
          updatedAt: this.clock.now(),
        },
        include: paymentInclude,
      });
      await this.audit.record(
        {
          event: 'payment.submitted',
          area: 'bills_payments',
          actor: auth,
          projectId: before.projectId,
          entityType: 'payment',
          entityId: id,
          entityLabel: number,
          summary: `Submitted payment ${number} for approval.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(row);
  }

  async approve(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<PaymentView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.vendorPayment.findUnique({
        where: { id },
        include: { ...paymentInclude, approvals: { orderBy: [{ round: 'asc' }, { step: 'asc' }] } },
      });
      if (!before)
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'There is no such payment.');
      await this.projects.assertVisible(auth, before.projectId);
      if (before.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_STALE',
          'Reload this payment before approving it.',
        );
      if (
        before.status !== 'SUBMITTED' ||
        !before.approvalPolicyId ||
        before.routeAmountPaise === null
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_LOCKED',
          'Only a submitted payment can be approved.',
        );
      const date = toIsoDateInIndia(before.paymentDate);
      const given = before.approvals.filter((a) => a.round === before.round);
      const ctx = {
        makerUserId: before.createdById,
        approvals: given.map((a) => ({ userId: a.userId, roleKey: a.roleKey })),
      };
      await this.approvals.assertMayApprove(
        auth,
        'payment',
        before.routeAmountPaise as Paise,
        date,
        ctx,
        tx,
      );
      const policy = await this.approvals.policyOn('payment', date, tx);
      const after = approvalState(policy.policy, before.routeAmountPaise as Paise, {
        ...ctx,
        approvals: [...ctx.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
      });
      const step = given.length + 1;
      await tx.vendorPaymentApproval.create({
        data: {
          paymentId: id,
          round: before.round,
          step,
          userId: auth.user.id,
          userName: auth.user.displayName,
          roleKey: auth.role.key,
          roleName: auth.role.name,
          note: note || null,
        },
      });
      const updated = await tx.vendorPayment.update({
        where: { id },
        data: {
          ...(after.status === 'approved'
            ? { status: 'APPROVED', approvedAt: this.clock.now() }
            : {}),
          updatedAt: this.clock.now(),
        },
        include: paymentInclude,
      });
      await this.audit.record(
        {
          event: after.status === 'approved' ? 'payment.approved' : 'payment.approval_given',
          area: 'bills_payments',
          actor: auth,
          projectId: before.projectId,
          entityType: 'payment',
          entityId: id,
          entityLabel: before.number ?? undefined,
          summary: `${after.status === 'approved' ? 'Approved' : 'Recorded approval for'} payment ${before.number}.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(row);
  }

  async returnToDraft(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note: string,
  ): Promise<PaymentView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.vendorPayment.findUnique({ where: { id }, include: paymentInclude });
      if (!before)
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'There is no such payment.');
      await this.projects.assertVisible(auth, before.projectId);
      if (before.status !== 'SUBMITTED')
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_LOCKED',
          'Only a submitted payment can be returned.',
        );
      if (before.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_STALE',
          'Reload this payment before returning it.',
        );
      const updated = await tx.vendorPayment.update({
        where: { id },
        data: { status: 'DRAFT', updatedAt: this.clock.now() },
        include: paymentInclude,
      });
      await this.audit.record(
        {
          event: 'payment.returned',
          area: 'bills_payments',
          actor: auth,
          projectId: before.projectId,
          entityType: 'payment',
          entityId: id,
          entityLabel: before.number ?? undefined,
          summary: `Returned payment ${before.number} for changes: ${note}.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(row);
  }

  async markPaid(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note: string,
  ): Promise<PaymentView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.vendorPayment.findUnique({ where: { id }, include: paymentInclude });
      if (!before)
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'There is no such payment.');
      await this.projects.assertVisible(auth, before.projectId);
      if (before.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_STALE',
          'Reload this payment before recording payment.',
        );
      if (before.status !== 'APPROVED')
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_NOT_APPROVED',
          'Only an approved payment can be marked paid.',
        );
      const ids = before.allocations.map((a) => a.billId).sort();
      await tx.$queryRaw`SELECT id FROM parties WHERE id = ${before.vendorId}::uuid FOR UPDATE`;
      const supplier = await tx.party.findUnique({
        where: { id: before.vendorId },
        select: { id: true, pan: true, tdsCategory: { select: { key: true, name: true } } },
      });
      let tdsBase = 0n;
      for (const billId of ids)
        await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${billId}::uuid FOR UPDATE`;
      for (const allocation of before.allocations) {
        const bill = await tx.vendorBill.findUnique({
          where: { id: allocation.billId },
          include: { allocations: { where: { payment: { status: 'PAID' } } } },
        });
        if (!bill || !['APPROVED', 'PART_PAID'].includes(bill.status))
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_BILL_NO_LONGER_PAYABLE',
            'A bill allocation is no longer payable.',
          );
        const paid = bill.allocations.reduce((s, a) => s + a.amountPaise, 0n);
        if (allocation.amountPaise > bill.totalPaise - paid)
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_EXCEEDS_BILL',
            'An allocation exceeds the bill balance. Edit and resubmit the payment.',
          );
        const next = paid + allocation.amountPaise;
        if (bill.totalPaise > 0n)
          tdsBase += (allocation.amountPaise * bill.taxablePaise) / bill.totalPaise;
        await tx.vendorBill.update({
          where: { id: bill.id },
          data: {
            paidPaise: next,
            status: next === bill.totalPaise ? 'PAID' : 'PART_PAID',
            updatedAt: this.clock.now(),
          },
        });
      }
      let tdsPaise = 0n;
      let deductionSnapshot:
        | {
            categoryKey: string;
            categoryName: string;
            sectionRef: string;
            effectiveFrom: Date;
            taxYear: string;
            rateBp: number;
            panAvailable: boolean;
          }
        | undefined;
      const category = supplier?.tdsCategory;
      if (category && category.key !== 'not_applicable') {
        const deductionDate = toIsoDateInIndia(before.paymentDate);
        const effective = await tx.tdsRateVersion.findFirst({
          where: {
            categoryKey: category.key,
            effectiveFrom: { lte: new Date(`${deductionDate}T00:00:00.000Z`) },
          },
          orderBy: { effectiveFrom: 'desc' },
        });
        if (!effective)
          throw apiError(
            HttpStatus.CONFLICT,
            'TDS_RULE_MISSING',
            `No effective TDS settings exist for ${category.name} on ${deductionDate}. Update the dated TDS settings before paying this vendor.`,
          );
        const taxYearStart =
          deductionDate.slice(5, 10) >= '04-01'
            ? Number(deductionDate.slice(0, 4))
            : Number(deductionDate.slice(0, 4)) - 1;
        const taxYear = `${taxYearStart}-${String(taxYearStart + 1).slice(-2)}`;
        const previous = await tx.tdsDeduction.aggregate({
          where: { vendorId: before.vendorId, categoryKey: category.key, taxYear },
          _sum: { basePaise: true },
        });
        const priorBase = previous._sum.basePaise ?? 0n;
        const annualThreshold = effective.thresholdPaise;
        const annualEligible = annualThreshold === 0n || priorBase + tdsBase > annualThreshold;
        const singleEligible =
          effective.singleTransactionThresholdPaise === 0n ||
          tdsBase >= effective.singleTransactionThresholdPaise;
        const panAvailable = Boolean(supplier.pan?.trim());
        const rateBp = panAvailable ? effective.rateBp : effective.noPanRateBp;
        if (annualEligible && singleEligible)
          tdsPaise = (tdsBase * BigInt(rateBp) + 5000n) / 10000n;
        deductionSnapshot = {
          categoryKey: category.key,
          categoryName: category.name,
          sectionRef: effective.sectionRef,
          effectiveFrom: effective.effectiveFrom,
          taxYear,
          rateBp,
          panAvailable,
        };
        await tx.tdsDeduction.create({
          data: {
            paymentId: before.id,
            projectId: before.projectId,
            vendorId: before.vendorId,
            sourceBillIds: before.allocations.map((a) => a.billId),
            categoryKey: category.key,
            categoryName: category.name,
            sectionRef: effective.sectionRef,
            effectiveFrom: effective.effectiveFrom,
            deductionDate: new Date(`${deductionDate}T00:00:00.000Z`),
            taxYear,
            rateBp,
            basePaise: tdsBase,
            amountPaise: tdsPaise,
            panAvailable,
          },
        });
      }
      const grossPaise = before.grossPaise > 0n ? before.grossPaise : before.totalPaise;
      if (tdsPaise >= grossPaise)
        throw apiError(
          HttpStatus.CONFLICT,
          'TDS_EXCEEDS_PAYMENT',
          'The calculated TDS exceeds the payment amount. Review the TDS settings.',
        );
      const updated = await tx.vendorPayment.update({
        where: { id },
        data: {
          status: 'PAID',
          grossPaise,
          tdsPaise,
          totalPaise: grossPaise - tdsPaise,
          note: note || before.note,
          updatedAt: this.clock.now(),
        },
        include: paymentInclude,
      });
      await this.audit.record(
        {
          event: 'payment.paid',
          area: 'bills_payments',
          actor: auth,
          projectId: before.projectId,
          entityType: 'payment',
          entityId: id,
          entityLabel: before.number ?? undefined,
          summary: `Recorded payment ${before.number} as paid.`,
          details: {
            grossPaise: grossPaise.toString(),
            tdsPaise: tdsPaise.toString(),
            cashPaise: (grossPaise - tdsPaise).toString(),
            ...(deductionSnapshot
              ? {
                  tdsCategoryKey: deductionSnapshot.categoryKey,
                  sectionRef: deductionSnapshot.sectionRef,
                  rateBp: deductionSnapshot.rateBp,
                  taxYear: deductionSnapshot.taxYear,
                }
              : {}),
          },
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }
}
