import { HttpStatus, Injectable } from '@nestjs/common';
import {
  createVendorBillSchema,
  invoiceScanReviewSchema,
  OCR_LANGUAGES,
  poLineMoney,
  poSupplyType,
  toIsoDateInIndia,
  type Paise,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillsService } from '../accounts/bills.service';
import {
  type CreateInvoiceScan,
  type InvoiceScanReview,
  type InvoiceScanSettingsView,
  type InvoiceScanView,
  type OcrLanguage,
} from '@erp/shared';

const include = {
  project: { select: { code: true } },
  document: { select: { title: true } },
  sourceVersion: { select: { fileName: true } },
  bill: { select: { id: true, number: true } },
};
type ScanRow = Prisma.InvoiceScanGetPayload<{ include: typeof include }>;
const dateOf = (d: string) => new Date(`${d}T00:00:00.000Z`);

@Injectable()
export class InvoiceScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly bills: BillsService,
    private readonly audit: AuditService,
  ) {}

  private view(row: ScanRow): InvoiceScanView {
    const review = row.review ? invoiceScanReviewSchema.safeParse(row.review) : null;
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      documentId: row.documentId,
      documentTitle: row.document.title,
      sourceVersionNo: row.sourceVersionNo,
      fileName: row.sourceVersion.fileName,
      status: row.status.toLowerCase() as InvoiceScanView['status'],
      extractedText: row.extractedText,
      suggestedInvoiceNumber: row.suggestedInvoiceNumber,
      suggestedInvoiceDate: row.suggestedInvoiceDate
        ? toIsoDateInIndia(row.suggestedInvoiceDate)
        : null,
      suggestedTotalPaise: row.suggestedTotalPaise?.toString() ?? null,
      review: review?.success ? review.data : null,
      billId: row.billId,
      billNumber: row.bill?.number ?? null,
      createdByName: row.createdByName,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async visibleRow(
    auth: Authenticated,
    id: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const row = await db.invoiceScan.findUnique({ where: { id }, include });
    if (!row || !(await this.projects.canSee(auth, row.projectId)))
      throw apiError(
        HttpStatus.NOT_FOUND,
        'INVOICE_SCAN_NOT_FOUND',
        'There is no such invoice scan.',
      );
    return row;
  }

  async list(auth: Authenticated, projectId?: string): Promise<InvoiceScanView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.invoiceScan.findMany({
      where: { projectId: projectId ?? undefined, project: this.projects.projectWhere(auth) },
      include,
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });
    return rows.map((row) => this.view(row));
  }

  async folders(auth: Authenticated, projectId: string) {
    await this.projects.assertVisible(auth, projectId);
    return this.prisma.documentFolder.findMany({
      where: { projectId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async create(auth: Authenticated, req: CreateInvoiceScan): Promise<InvoiceScanView> {
    await this.projects.assertVisible(auth, req.projectId);
    const document = await this.prisma.document.findFirst({
      where: { id: req.documentId, projectId: req.projectId, deletedAt: null },
      select: { id: true, versionCount: true },
    });
    if (!document)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVOICE_SCAN_DOCUMENT_INVALID',
        'Choose a live document from this project.',
      );
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.invoiceScan.create({
        data: {
          projectId: req.projectId,
          documentId: req.documentId,
          sourceVersionNo: document.versionCount,
          extractedText: req.extractedText,
          suggestedInvoiceNumber: req.suggestedInvoiceNumber || null,
          suggestedInvoiceDate: req.suggestedInvoiceDate ? dateOf(req.suggestedInvoiceDate) : null,
          suggestedTotalPaise: req.suggestedTotalPaise ? BigInt(req.suggestedTotalPaise) : null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
        include,
      });
      await this.audit.record(
        {
          event: 'invoice_scan.created',
          area: 'bills_payments',
          actor: auth,
          projectId: req.projectId,
          entityType: 'invoice_scan',
          entityId: saved.id,
          entityLabel: saved.document.title,
          summary: `Captured supplier invoice scan for ${saved.project.code}.`,
        },
        tx,
      );
      return saved;
    });
    return this.view(row);
  }

  async review(
    auth: Authenticated,
    id: string,
    expected: string,
    values: InvoiceScanReview,
  ): Promise<InvoiceScanView> {
    const review = invoiceScanReviewSchema.parse(values);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invoice_scans WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await this.visibleRow(auth, id, tx);
      if (
        old.status === 'CONVERTED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'INVOICE_SCAN_STALE',
          'Reload this invoice scan before changing it.',
        );
      const vendor = await tx.party.findFirst({
        where: { id: review.vendorId, active: true, isCreditor: true },
        select: { id: true },
      });
      if (!vendor)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'INVOICE_SCAN_VENDOR_INVALID',
          'Choose an active creditor.',
        );
      const saved = await tx.invoiceScan.update({
        where: { id },
        data: {
          review: review as Prisma.InputJsonValue,
          status: 'REVIEWED',
          reviewedById: auth.user.id,
          reviewedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
        include,
      });
      await this.audit.record(
        {
          event: 'invoice_scan.reviewed',
          area: 'bills_payments',
          actor: auth,
          projectId: old.projectId,
          entityType: 'invoice_scan',
          entityId: id,
          entityLabel: review.supplierInvoiceNumber,
          summary: 'Reviewed extracted supplier invoice fields.',
        },
        tx,
      );
      return saved;
    });
    return this.view(row);
  }

  async makeBillDraft(auth: Authenticated, id: string, expected: string): Promise<InvoiceScanView> {
    const scan = await this.visibleRow(auth, id);
    if (scan.status === 'CONVERTED' && scan.billId) return this.view(scan);
    if (
      scan.status !== 'REVIEWED' ||
      scan.updatedAt.toISOString() !== new Date(expected).toISOString()
    )
      throw apiError(
        HttpStatus.CONFLICT,
        'INVOICE_SCAN_NOT_READY',
        'Review and save the invoice fields before creating a bill draft.',
      );
    const parsed = invoiceScanReviewSchema.safeParse(scan.review);
    if (!parsed.success)
      throw apiError(
        HttpStatus.CONFLICT,
        'INVOICE_SCAN_REVIEW_REQUIRED',
        'Review the invoice fields before creating a bill draft.',
      );
    const review = parsed.data;
    const [project, vendor] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id: scan.projectId },
        select: { stateCode: true },
      }),
      this.prisma.party.findUnique({
        where: { id: review.vendorId },
        select: { stateCode: true, gstin: true },
      }),
    ]);
    if (!project || !vendor)
      throw apiError(
        HttpStatus.CONFLICT,
        'INVOICE_SCAN_MASTER_CHANGED',
        'The project or supplier is no longer available.',
      );
    const company = await this.prisma.companyProfile.findUnique({
      where: { id: 1 },
      select: { stateCode: true },
    });
    const supply = poSupplyType(vendor, project.stateCode ?? company?.stateCode ?? null).supply;
    const amounts = poLineMoney(
      '1',
      BigInt(review.taxablePaise) as Paise,
      0,
      review.gstRateBp,
      supply,
    );
    const bill = await this.bills.create(
      auth,
      createVendorBillSchema.parse({
        projectId: scan.projectId,
        vendorId: review.vendorId,
        supplierInvoiceNumber: review.supplierInvoiceNumber,
        invoiceDate: review.invoiceDate,
        dueDate: review.dueDate,
        nonPoReason: review.nonPoReason,
        note: `Created from invoice scan ${scan.id}.`,
        lines: [
          {
            description: review.description,
            unit: review.unit,
            quantity: '1',
            ratePaise: review.taxablePaise,
            taxablePaise: amounts.taxable.toString(),
            gstRateBp: review.gstRateBp,
            cgstPaise: amounts.cgst.toString(),
            sgstPaise: amounts.sgst.toString(),
            igstPaise: amounts.igst.toString(),
          },
        ],
      }),
    );
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invoice_scans WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.invoiceScan.findUnique({ where: { id }, include });
      if (!current)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'INVOICE_SCAN_NOT_FOUND',
          'There is no such invoice scan.',
        );
      if (current.billId && current.billId !== bill.id)
        throw apiError(
          HttpStatus.CONFLICT,
          'INVOICE_SCAN_ALREADY_LINKED',
          'This invoice scan is already linked to a bill.',
        );
      const row = await tx.invoiceScan.update({
        where: { id },
        data: { status: 'CONVERTED', billId: bill.id, updatedAt: new Date() },
        include,
      });
      await this.audit.record(
        {
          event: 'invoice_scan.bill_created',
          area: 'bills_payments',
          actor: auth,
          projectId: scan.projectId,
          entityType: 'invoice_scan',
          entityId: id,
          entityLabel: bill.number ?? bill.supplierInvoiceNumber,
          summary: 'Created a vendor bill draft from a reviewed invoice scan.',
          details: { billId: bill.id },
        },
        tx,
      );
      return row;
    });
    return this.view(saved);
  }

  async settings(): Promise<InvoiceScanSettingsView> {
    const row = await this.prisma.invoiceScanSettings.findUnique({ where: { id: 1 } });
    return {
      language: (OCR_LANGUAGES.some((l) => l.key === row?.language)
        ? row!.language
        : 'eng') as OcrLanguage,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedByName ?? null,
    };
  }

  async language(): Promise<{ language: OcrLanguage }> {
    const { language } = await this.settings();
    return { language };
  }

  async updateSettings(
    auth: Authenticated,
    language: OcrLanguage,
  ): Promise<InvoiceScanSettingsView> {
    await this.prisma.$transaction(async (tx) => {
      await tx.invoiceScanSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          language,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
        update: { language, updatedById: auth.user.id, updatedByName: auth.user.displayName },
      });
      await this.audit.record(
        {
          event: 'invoice_scan.settings_updated',
          area: 'settings',
          actor: auth,
          entityType: 'invoice_scan_settings',
          entityId: '1',
          summary: `Changed invoice OCR language to ${language}.`,
        },
        tx,
      );
    });
    return this.settings();
  }
}
