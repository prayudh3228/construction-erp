import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type GstCreditReviewInput,
  type GstCreditReviewView,
  type GstRegisterView,
  toIsoDateInIndia,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const include = {
  project: { select: { code: true } },
  vendor: { select: { id: true, tallyName: true, legalName: true, gstin: true } },
  lines: { orderBy: { position: 'asc' as const } },
  gstCreditReview: true,
} satisfies Prisma.VendorBillInclude;
type BillRow = Prisma.VendorBillGetPayload<{ include: typeof include }>;
const dateOf = (v: string) => new Date(`${v}T00:00:00.000Z`);
const iso = (v: Date) => toIsoDateInIndia(v);
const totalTax = (v: { cgst: bigint; sgst: bigint; igst: bigint }) => v.cgst + v.sgst + v.igst;

@Injectable()
export class GstRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(auth: Authenticated, requestedPeriod?: string): Promise<GstRegisterView> {
    const period = requestedPeriod ?? toIsoDateInIndia(this.clock.now()).slice(0, 7);
    const start = dateOf(`${period}-01`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const rows = await this.prisma.vendorBill.findMany({
      where: {
        invoiceDate: { gte: start, lt: end },
        status: { in: ['APPROVED', 'PART_PAID', 'PAID'] },
        project: this.projects.projectWhere(auth),
      },
      include,
      orderBy: [{ invoiceDate: 'asc' }, { createdAt: 'asc' }],
      take: 2001,
    });
    const truncated = rows.length > 2000;
    const views: GstCreditReviewView[] = rows.slice(0, 2000).map((bill: BillRow) => {
      const review = bill.gstCreditReview;
      const taxable =
        review?.taxablePaise ?? bill.lines.reduce((s, line) => s + line.taxablePaise, 0n);
      const cgst = review?.cgstPaise ?? bill.lines.reduce((s, line) => s + line.cgstPaise, 0n);
      const sgst = review?.sgstPaise ?? bill.lines.reduce((s, line) => s + line.sgstPaise, 0n);
      const igst = review?.igstPaise ?? bill.lines.reduce((s, line) => s + line.igstPaise, 0n);
      return {
        id: review?.id ?? null,
        billId: bill.id,
        projectId: bill.projectId,
        projectCode: bill.project.code,
        billNumber: bill.number,
        supplierInvoiceNumber: bill.supplierInvoiceNumber,
        invoiceDate: iso(bill.invoiceDate),
        vendorId: bill.vendor.id,
        vendorName: bill.vendor.tallyName || bill.vendor.legalName,
        vendorGstin: review?.gstinSnapshot ?? bill.vendor.gstin,
        status: (review?.itcStatus.toLowerCase() as GstCreditReviewView['status']) ?? 'pending',
        statementMatch:
          (review?.statementMatch.toLowerCase() as GstCreditReviewView['statementMatch']) ??
          'unchecked',
        statementTaxPaise: review?.statementTaxPaise?.toString() ?? null,
        taxablePaise: taxable.toString(),
        cgstPaise: cgst.toString(),
        sgstPaise: sgst.toString(),
        igstPaise: igst.toString(),
        totalTaxPaise: (cgst + sgst + igst).toString(),
        reason: review?.reason ?? null,
        note: review?.note ?? null,
        updatedAt: review?.updatedAt.toISOString() ?? null,
      };
    });
    let eligible = 0n;
    let pending = 0n;
    let blocked = 0n;
    for (const row of views) {
      const amount = BigInt(row.totalTaxPaise);
      if (row.status === 'eligible') eligible += amount;
      else if (row.status === 'blocked') blocked += amount;
      else pending += amount;
    }
    return {
      period,
      rows: views,
      eligibleTaxPaise: eligible.toString(),
      pendingTaxPaise: pending.toString(),
      blockedTaxPaise: blocked.toString(),
      truncated,
    };
  }

  async review(auth: Authenticated, billId: string, input: GstCreditReviewInput) {
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_bills WHERE id = ${billId}::uuid FOR UPDATE`;
      const bill = await tx.vendorBill.findUnique({ where: { id: billId }, include });
      if (!bill || !['APPROVED', 'PART_PAID', 'PAID'].includes(bill.status))
        throw apiError(
          HttpStatus.NOT_FOUND,
          'GST_BILL_NOT_REVIEWABLE',
          'There is no approved bill available for GST review.',
        );
      await this.projects.assertVisible(auth, bill.projectId);
      const existing = bill.gstCreditReview;
      if (existing) {
        if (
          !input.expectedUpdatedAt ||
          existing.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()
        )
          throw apiError(
            HttpStatus.CONFLICT,
            'GST_REVIEW_STALE',
            'Reload the GST review before saving changes.',
          );
      } else if (input.expectedUpdatedAt) {
        throw apiError(
          HttpStatus.CONFLICT,
          'GST_REVIEW_MISSING',
          'This bill has not been reviewed yet. Reload the register.',
        );
      }
      const sums = bill.lines.reduce(
        (s, l) => ({
          taxable: s.taxable + l.taxablePaise,
          cgst: s.cgst + l.cgstPaise,
          sgst: s.sgst + l.sgstPaise,
          igst: s.igst + l.igstPaise,
        }),
        { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n },
      );
      const billTax = sums.cgst + sums.sgst + sums.igst;
      if (input.status === 'eligible' && BigInt(input.statementTaxPaise!) !== billTax)
        throw apiError(
          HttpStatus.CONFLICT,
          'GST_STATEMENT_AMOUNT_MISMATCH',
          'The supplier statement tax amount must match the bill tax before marking input credit eligible.',
        );
      const review = existing
        ? await tx.gstCreditReview.update({
            where: { id: existing.id },
            data: {
              itcStatus: input.status.toUpperCase() as never,
              statementMatch: input.statementMatch.toUpperCase() as never,
              statementTaxPaise: input.statementTaxPaise ? BigInt(input.statementTaxPaise) : null,
              reason: input.reason || null,
              note: input.note || null,
              reviewedById: auth.user.id,
              reviewedByName: auth.user.displayName,
              reviewedAt: this.clock.now(),
              updatedAt: this.clock.now(),
            },
          })
        : await tx.gstCreditReview.create({
            data: {
              billId: bill.id,
              projectId: bill.projectId,
              vendorId: bill.vendorId,
              taxPeriod: iso(bill.invoiceDate).slice(0, 7),
              gstinSnapshot: bill.vendor.gstin,
              taxablePaise: sums.taxable,
              cgstPaise: sums.cgst,
              sgstPaise: sums.sgst,
              igstPaise: sums.igst,
              itcStatus: input.status.toUpperCase() as never,
              statementMatch: input.statementMatch.toUpperCase() as never,
              statementTaxPaise: input.statementTaxPaise ? BigInt(input.statementTaxPaise) : null,
              reason: input.reason || null,
              note: input.note || null,
              reviewedById: auth.user.id,
              reviewedByName: auth.user.displayName,
              reviewedAt: this.clock.now(),
              updatedAt: this.clock.now(),
            },
          });
      await this.audit.record(
        {
          event: 'gst.credit_reviewed',
          area: 'tax',
          actor: auth,
          projectId: bill.projectId,
          entityType: 'gst_credit_review',
          entityId: review.id,
          entityLabel: bill.number ?? bill.supplierInvoiceNumber,
          summary: `Recorded ${input.status} input tax credit review for ${bill.vendor.tallyName || bill.vendor.legalName}.`,
          details: {
            period: review.taxPeriod,
            status: input.status,
            statementMatch: input.statementMatch,
            taxPaise: totalTax({ cgst: sums.cgst, sgst: sums.sgst, igst: sums.igst }).toString(),
          },
        },
        tx,
      );
      return review;
    });
    return {
      id: saved.id,
      updatedAt: saved.updatedAt.toISOString(),
      status: saved.itcStatus.toLowerCase(),
      statementMatch: saved.statementMatch.toLowerCase(),
    };
  }
}
