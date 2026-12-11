import { HttpStatus, Injectable } from '@nestjs/common';
import { type CreateTdsRate, type TdsCategoryView, toIsoDateInIndia } from '@erp/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CLOCK, type Clock } from '../auth/clock';
import { Inject } from '@nestjs/common';
import { apiError } from '../common/api-error';
import { type Authenticated } from '../auth/auth.service';

const day = (d: Date) => toIsoDateInIndia(d);

@Injectable()
export class TdsSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(): Promise<TdsCategoryView[]> {
    const today = toIsoDateInIndia(this.clock.now());
    const rows = await this.prisma.tdsCategory.findMany({
      include: { rateVersions: { orderBy: { effectiveFrom: 'desc' } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((row) => {
      const current = row.rateVersions.find((rate) => day(rate.effectiveFrom) <= today);
      return {
        key: row.key,
        name: row.name,
        description: row.description ?? undefined,
        active: row.active,
        sortOrder: row.sortOrder,
        rateVersions: row.rateVersions.map((rate) => ({
          id: rate.id,
          categoryKey: rate.categoryKey,
          categoryName: row.name,
          effectiveFrom: day(rate.effectiveFrom),
          sectionRef: rate.sectionRef,
          rateBp: rate.rateBp,
          thresholdPaise: rate.thresholdPaise.toString(),
          singleTransactionThresholdPaise: rate.singleTransactionThresholdPaise.toString(),
          noPanRateBp: rate.noPanRateBp,
          note: rate.note ?? undefined,
          createdByName: rate.createdByName,
          createdAt: rate.createdAt.toISOString(),
          current: rate.id === current?.id,
          future: day(rate.effectiveFrom) > today,
        })),
      };
    });
  }

  async updateCategory(
    auth: Authenticated,
    key: string,
    value: { name: string; description?: string; active: boolean; sortOrder: number },
  ) {
    const before = await this.prisma.tdsCategory.findUnique({ where: { key } });
    if (!before)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'TDS_CATEGORY_NOT_FOUND',
        'There is no such TDS category.',
      );
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.tdsCategory.update({
        where: { key },
        data: { ...value, description: value.description || null },
      });
      await this.audit.record(
        {
          event: 'settings.tds_category_updated',
          area: 'settings',
          actor: auth,
          entityType: 'tds_category',
          entityId: key,
          entityLabel: updated.name,
          summary: `Updated TDS category ${updated.name}.`,
          details: { active: updated.active, sortOrder: updated.sortOrder },
        },
        tx,
      );
      return updated;
    });
    void row;
    return this.list();
  }

  async addRate(auth: Authenticated, req: CreateTdsRate) {
    const today = toIsoDateInIndia(this.clock.now());
    if (req.effectiveFrom < today)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'TDS_RATE_PAST_DATE',
        'New TDS settings must start today or later. Past settings stay unchanged.',
      );
    const category = await this.prisma.tdsCategory.findUnique({ where: { key: req.categoryKey } });
    if (!category)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'TDS_CATEGORY_NOT_FOUND',
        'There is no such TDS category.',
      );
    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.tdsRateVersion.create({
          data: {
            categoryKey: req.categoryKey,
            effectiveFrom: new Date(`${req.effectiveFrom}T00:00:00.000Z`),
            sectionRef: req.sectionRef,
            rateBp: req.rateBp,
            thresholdPaise: BigInt(req.thresholdPaise),
            singleTransactionThresholdPaise: BigInt(req.singleTransactionThresholdPaise),
            noPanRateBp: req.noPanRateBp,
            note: req.note || null,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
        await this.audit.record(
          {
            event: 'settings.tds_rate_added',
            area: 'settings',
            actor: auth,
            entityType: 'tds_rate_version',
            entityId: row.id,
            entityLabel: `${category.name} from ${req.effectiveFrom}`,
            summary: `Added dated TDS settings for ${category.name}.`,
            details: {
              categoryKey: req.categoryKey,
              effectiveFrom: req.effectiveFrom,
              rateBp: req.rateBp,
              thresholdPaise: req.thresholdPaise,
              noPanRateBp: req.noPanRateBp,
            },
          },
          tx,
        );
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw apiError(
          HttpStatus.CONFLICT,
          'TDS_RATE_DATE_TAKEN',
          'A TDS setting already starts for this category on that date.',
        );
      throw error;
    }
    return this.list();
  }

  async removeRate(auth: Authenticated, id: string) {
    const row = await this.prisma.tdsRateVersion.findUnique({
      where: { id },
      include: { category: true },
    });
    if (!row)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'TDS_RATE_NOT_FOUND',
        'There is no such dated TDS setting.',
      );
    if (day(row.effectiveFrom) <= toIsoDateInIndia(this.clock.now()))
      throw apiError(
        HttpStatus.CONFLICT,
        'TDS_RATE_LOCKED',
        'Settings in force or past cannot be deleted; add a new dated setting instead.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.tdsRateVersion.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'settings.tds_rate_deleted',
          area: 'settings',
          actor: auth,
          entityType: 'tds_rate_version',
          entityId: id,
          entityLabel: row.category.name,
          summary: `Deleted future TDS settings for ${row.category.name}.`,
        },
        tx,
      );
    });
    return this.list();
  }
}
