import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CreateGstRateVersionRequest,
  formatRateBp,
  gstRateListProblems,
  type GstRateVersion,
  type GstRateVersionView,
  type IsoDate,
  toIsoDateInIndia,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import { PrismaService } from '../prisma/prisma.service';

type Db = Tx | PrismaService;
const isoOf = (d: Date): IsoDate => d.toISOString().slice(0, 10);

/** Every dated list of allowed GST rates, oldest first. */
export async function gstRateVersionsOf(db: Db): Promise<GstRateVersion[]> {
  const rows = await db.gstRateVersion.findMany({ orderBy: { effectiveFrom: 'asc' } });
  return rows.map((r) => ({ effectiveFrom: isoOf(r.effectiveFrom), ratesBp: [...r.ratesBp] }));
}

/**
 * Admin > Settings > Purchase > GST rates (Phase 12): the dated lists of rates a purchase order
 * line may carry. A list is never edited; a new list starts on its date (today or later), and a
 * list that has not started yet can be deleted. Demo default list: verify with the company's CA.
 */
@Injectable()
export class GstRatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  async list(): Promise<GstRateVersionView[]> {
    const rows = await this.prisma.gstRateVersion.findMany({ orderBy: { effectiveFrom: 'desc' } });
    const today = this.today();
    const current = rows.find((r) => isoOf(r.effectiveFrom) <= today);
    return rows.map((r) => ({
      id: r.id,
      effectiveFrom: isoOf(r.effectiveFrom),
      ratesBp: [...r.ratesBp].sort((a, b) => a - b),
      note: r.note,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
      current: r.id === current?.id,
      future: isoOf(r.effectiveFrom) > today,
    }));
  }

  async create(
    actor: Authenticated,
    req: CreateGstRateVersionRequest,
  ): Promise<GstRateVersionView[]> {
    const problems = gstRateListProblems(req.ratesBp).map((p) => `ratesBp: ${p}`);
    if (req.effectiveFrom < this.today()) {
      problems.push(
        'effectiveFrom: A new list starts today or later; past lists stay as they were.',
      );
    }
    if (problems.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are missing or invalid.',
        problems,
      );
    }
    const rates = [...req.ratesBp].sort((a, b) => a - b);
    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.gstRateVersion.create({
          data: {
            effectiveFrom: new Date(`${req.effectiveFrom}T00:00:00.000Z`),
            ratesBp: rates,
            note: req.note || null,
            createdById: actor.user.id,
            createdByName: actor.user.displayName,
          },
        });
        await this.audit.record(
          {
            event: 'settings.gstrates_added',
            area: 'settings',
            entityType: 'gst_rate_version',
            entityId: row.id,
            entityLabel: `GST rates from ${req.effectiveFrom}`,
            summary: `Added GST rates from ${req.effectiveFrom}: ${rates.map(formatRateBp).join(', ')}`,
            details: { effectiveFrom: req.effectiveFrom, ratesBp: rates },
          },
          tx,
        );
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          'GST_RATES_DATE_TAKEN',
          'There is already a list starting on that date.',
        );
      }
      throw e;
    }
    return this.list();
  }

  async remove(actor: Authenticated, id: string): Promise<GstRateVersionView[]> {
    const notFound = () =>
      apiError(HttpStatus.NOT_FOUND, 'GST_RATES_NOT_FOUND', 'There is no such list of GST rates.');
    if (!UUID.test(id)) throw notFound();
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.gstRateVersion.findUnique({ where: { id } });
      if (!row) throw notFound();
      const from = isoOf(row.effectiveFrom);
      if (from <= this.today()) {
        throw apiError(
          HttpStatus.CONFLICT,
          'GST_RATES_LOCKED',
          'This list is in force or past, so it stays. Add a new dated list instead.',
        );
      }
      await tx.gstRateVersion.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'settings.gstrates_deleted',
          area: 'settings',
          actor,
          entityType: 'gst_rate_version',
          entityId: id,
          entityLabel: `GST rates from ${from}`,
          summary: `Deleted the GST rates that were to start on ${from}`,
        },
        tx,
      );
    });
    return this.list();
  }
}
