import { HttpStatus, Injectable } from '@nestjs/common';
import { type CreateTdsDeposit, toIsoDateInIndia } from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { Inject } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';

const iso = (d: Date) => toIsoDateInIndia(d);
const currentTaxYear = (date: string) => {
  const y = Number(date.slice(0, 4));
  const start = date.slice(5) >= '04-01' ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
};

@Injectable()
export class TdsRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(auth: Authenticated, requestedYear?: string) {
    const year = requestedYear ?? currentTaxYear(toIsoDateInIndia(this.clock.now()));
    const [deductions, deposits] = await Promise.all([
      this.prisma.tdsDeduction.findMany({
        where: { taxYear: year, project: this.projects.projectWhere(auth) },
        include: {
          project: { select: { code: true } },
          vendor: { select: { tallyName: true, legalName: true } },
          payment: { select: { number: true } },
        },
        orderBy: [{ deductionDate: 'desc' }, { createdAt: 'desc' }],
        take: 2000,
      }),
      this.prisma.tdsDeposit.findMany({
        where: { taxYear: year },
        orderBy: [{ depositDate: 'desc' }, { createdAt: 'desc' }],
        take: 1000,
      }),
    ]);
    const deductionViews = deductions.map((d) => ({
      id: d.id,
      paymentId: d.paymentId,
      paymentNumber: d.payment.number,
      projectId: d.projectId,
      projectCode: d.project.code,
      vendorId: d.vendorId,
      vendorName: d.vendor.tallyName || d.vendor.legalName,
      sourceBillIds: d.sourceBillIds,
      categoryKey: d.categoryKey,
      categoryName: d.categoryName,
      sectionRef: d.sectionRef,
      effectiveFrom: iso(d.effectiveFrom),
      deductionDate: iso(d.deductionDate),
      taxYear: d.taxYear,
      rateBp: d.rateBp,
      basePaise: d.basePaise.toString(),
      amountPaise: d.amountPaise.toString(),
      panAvailable: d.panAvailable,
    }));
    const depositViews = deposits.map((d) => ({
      id: d.id,
      taxYear: d.taxYear,
      depositDate: iso(d.depositDate),
      challanNumber: d.challanNumber,
      bsrCode: d.bsrCode,
      serialNumber: d.serialNumber,
      amountPaise: d.amountPaise.toString(),
      note: d.note ?? undefined,
      createdByName: d.createdByName,
      createdAt: d.createdAt.toISOString(),
    }));
    const deducted = deductions.reduce((sum, d) => sum + d.amountPaise, 0n);
    const deposited = deposits.reduce((sum, d) => sum + d.amountPaise, 0n);
    return {
      taxYear: year,
      deductions: deductionViews,
      deposits: depositViews,
      deductedPaise: deducted.toString(),
      depositedPaise: deposited.toString(),
      balancePaise: (deducted - deposited).toString(),
    };
  }

  async deposit(auth: Authenticated, input: CreateTdsDeposit) {
    if (currentTaxYear(input.depositDate) !== input.taxYear)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'TDS_DEPOSIT_YEAR_MISMATCH',
        'The deposit date must fall within the selected tax year.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`tds-deposit-${input.taxYear}`}))`;
      const [deducted, deposited] = await Promise.all([
        tx.tdsDeduction.aggregate({
          where: { taxYear: input.taxYear },
          _sum: { amountPaise: true },
        }),
        tx.tdsDeposit.aggregate({ where: { taxYear: input.taxYear }, _sum: { amountPaise: true } }),
      ]);
      const available = (deducted._sum.amountPaise ?? 0n) - (deposited._sum.amountPaise ?? 0n);
      const amount = BigInt(input.amountPaise);
      if (amount > available)
        throw apiError(
          HttpStatus.CONFLICT,
          'TDS_DEPOSIT_EXCEEDS_BALANCE',
          'The deposit cannot exceed the undeposited TDS register balance.',
        );
      try {
        const row = await tx.tdsDeposit.create({
          data: {
            taxYear: input.taxYear,
            depositDate: new Date(`${input.depositDate}T00:00:00.000Z`),
            challanNumber: input.challanNumber,
            bsrCode: input.bsrCode,
            serialNumber: input.serialNumber,
            amountPaise: amount,
            note: input.note || null,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
        await this.audit.record(
          {
            event: 'tds.deposit_recorded',
            area: 'tax',
            actor: auth,
            entityType: 'tds_deposit',
            entityId: row.id,
            entityLabel: row.challanNumber,
            summary: `Recorded TDS challan ${row.challanNumber}.`,
            details: {
              taxYear: row.taxYear,
              amountPaise: amount.toString(),
              depositDate: input.depositDate,
            },
          },
          tx,
        );
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002')
          throw apiError(
            HttpStatus.CONFLICT,
            'TDS_CHALLAN_DUPLICATE',
            'That BSR code and challan serial number are already recorded.',
          );
        throw error;
      }
    });
    return this.list(auth, input.taxYear);
  }
}
