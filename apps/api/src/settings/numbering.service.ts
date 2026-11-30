import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  DOCUMENT_TYPES,
  type DocumentTypeInfo,
  GST_NUMBER_MAX_LENGTH,
  type IsoDate,
  NUMBERING_ERROR_CODES,
  type NumberingReset,
  type NumberingScope,
  type NumberingSeries,
  type UpdateNumberingRequest,
  counterPeriod,
  formatDocumentNumber,
  getDocumentType,
  numberingProblems,
  toIsoDateInIndia,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { type NumberSeries, type Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Shown in previews of per-project series. */
const SAMPLE_PROJECT_CODE = 'PROJ-01';

/** After a settings change, numbers already used are skipped; this many in a row is a fault. */
const MAX_SKIPS = 1000;

interface SeriesSettings {
  pattern: string;
  reset: NumberingReset;
  scope: NumberingScope;
  startAt: number;
}

/**
 * Numbering series (Admin > Company settings > Numbering) and the number allocator later phases
 * call when they save a document:
 *
 *   const number = await numbering.next(tx, 'purchase_order', { date, projectId });
 *
 * Call it INSIDE the transaction that saves the document. The counter row is locked until that
 * transaction ends, so numbers are given out one at a time with no gaps: if the document fails
 * to save, its number goes back. Every issued number is also recorded in issued_numbers, whose
 * key makes a repeat impossible even after the pattern or reset is changed.
 */
@Injectable()
export class NumberingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private settingsOf(type: DocumentTypeInfo, row: NumberSeries | null): SeriesSettings {
    return row
      ? {
          pattern: row.pattern,
          reset: row.reset as NumberingReset,
          scope: row.scope as NumberingScope,
          startAt: row.startAt,
        }
      : {
          pattern: type.defaultPattern,
          reset: type.defaultReset,
          scope: type.defaultScope,
          startAt: 1,
        };
  }

  private type(key: string): DocumentTypeInfo {
    const type = getDocumentType(key);
    if (!type) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        NUMBERING_ERROR_CODES.seriesNotFound,
        'There is no such numbering series.',
      );
    }
    return type;
  }

  async list(): Promise<NumberingSeries[]> {
    const today = toIsoDateInIndia(this.clock.now());
    const [rows, counts, counters] = await Promise.all([
      this.prisma.numberSeries.findMany(),
      this.prisma.issuedNumber.groupBy({ by: ['seriesKey'], _count: { _all: true } }),
      this.prisma.numberCounter.findMany({ where: { scopeKey: 'company' } }),
    ]);
    return DOCUMENT_TYPES.map((type) => {
      const row = rows.find((r) => r.key === type.key) ?? null;
      const s = this.settingsOf(type, row);
      const period = counterPeriod(s.reset, today);
      const counter =
        s.scope === 'company'
          ? counters.find((c) => c.seriesKey === type.key && c.period === period)
          : undefined;
      const sequence = counter ? Number(counter.lastValue) + 1 : s.startAt;
      return {
        key: type.key,
        label: type.label,
        gstDocument: type.gstDocument ?? false,
        phase: type.phase,
        ...s,
        issuedCount: counts.find((c) => c.seriesKey === type.key)?._count._all ?? 0,
        nextPreview: formatDocumentNumber(s.pattern, {
          date: today,
          sequence,
          projectCode: SAMPLE_PROJECT_CODE,
        }),
        updatedAt: (row?.updatedAt ?? new Date(0)).toISOString(),
      };
    });
  }

  async update(
    actor: Authenticated,
    key: string,
    input: UpdateNumberingRequest,
  ): Promise<NumberingSeries> {
    const type = this.type(key);
    const problems = numberingProblems(input, type.gstDocument);
    if (problems.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        NUMBERING_ERROR_CODES.invalidSeries,
        'This numbering pattern would not work.',
        problems,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockSeries(tx, type);
      await tx.numberSeries.update({
        where: { key },
        data: { ...input, updatedById: actor.user.id, updatedByName: actor.user.displayName },
      });
      const changes = diffFields(before, input, ['pattern', 'reset', 'scope', 'startAt']);
      if (changes.length) {
        await this.audit.record(
          {
            event: 'settings.numbering_updated',
            area: 'settings',
            entityType: 'number_series',
            entityId: key,
            entityLabel: type.label,
            summary: `Changed numbering of ${type.label}: ${changes.map((c) => c.field).join(', ')}`,
            changes,
          },
          tx,
        );
      }
    });
    return (await this.list()).find((s) => s.key === key)!;
  }

  /** The series row, created from the defaults if missing, locked for this transaction. */
  private async lockSeries(
    tx: Prisma.TransactionClient,
    type: DocumentTypeInfo,
  ): Promise<SeriesSettings> {
    const defaults = this.settingsOf(type, null);
    await tx.$executeRaw`
      INSERT INTO number_series (key, pattern, reset, scope, start_at, updated_at)
      VALUES (${type.key}, ${defaults.pattern}, ${defaults.reset}, ${defaults.scope}, 1, now())
      ON CONFLICT (key) DO NOTHING`;
    const rows = await tx.$queryRaw<NumberSeriesRaw[]>`
      SELECT pattern, reset, scope, start_at FROM number_series WHERE key = ${type.key} FOR UPDATE`;
    const row = rows[0]!;
    return {
      pattern: row.pattern,
      reset: row.reset as NumberingReset,
      scope: row.scope as NumberingScope,
      startAt: row.start_at,
    };
  }

  /**
   * The next number of a series, for a document dated `date` (an India date) and, for per-project
   * series, the project it belongs to. Must run inside the document's transaction.
   */
  async next(
    tx: Prisma.TransactionClient,
    key: string,
    { date, projectId }: { date: IsoDate; projectId?: string | undefined },
  ): Promise<string> {
    const type = this.type(key);
    // Reading the settings with FOR SHARE keeps them from changing until this number is saved.
    const defaults = this.settingsOf(type, null);
    await tx.$executeRaw`
      INSERT INTO number_series (key, pattern, reset, scope, start_at, updated_at)
      VALUES (${type.key}, ${defaults.pattern}, ${defaults.reset}, ${defaults.scope}, 1, now())
      ON CONFLICT (key) DO NOTHING`;
    const [row] = await tx.$queryRaw<NumberSeriesRaw[]>`
      SELECT pattern, reset, scope, start_at FROM number_series WHERE key = ${key} FOR SHARE`;
    const s = row!;
    const needsProject = s.scope === 'project' || s.pattern.includes('{PROJECT}');
    let projectCode: string | undefined;
    if (needsProject) {
      const project = projectId
        ? await tx.project.findUnique({ where: { id: projectId }, select: { code: true } })
        : null;
      if (!project) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          NUMBERING_ERROR_CODES.projectRequired,
          `${type.label} numbers include the project, so choose a project first.`,
        );
      }
      projectCode = project.code;
    }
    const period = counterPeriod(s.reset as NumberingReset, date);
    const scopeKey = s.scope === 'project' ? projectId! : 'company';

    for (let attempt = 0; attempt < MAX_SKIPS; attempt++) {
      // Atomic: the first number of a counter is start_at, later ones add one. The row stays
      // locked until the caller's transaction ends, so parallel saves queue here.
      const [counter] = await tx.$queryRaw<{ last_value: bigint }[]>`
        INSERT INTO number_counters (series_key, period, scope_key, last_value)
        VALUES (${key}, ${period}, ${scopeKey}, ${s.start_at})
        ON CONFLICT (series_key, period, scope_key)
        DO UPDATE SET last_value = number_counters.last_value + 1
        RETURNING last_value`;
      const number = formatDocumentNumber(s.pattern, {
        date,
        sequence: Number(counter!.last_value),
        projectCode,
      });
      if (type.gstDocument && number.length > GST_NUMBER_MAX_LENGTH) {
        throw apiError(
          HttpStatus.CONFLICT,
          NUMBERING_ERROR_CODES.tooLong,
          `${number} is longer than the ${GST_NUMBER_MAX_LENGTH} characters GST allows. Shorten the ${type.label} pattern in Company settings.`,
        );
      }
      // A number already used (the pattern or reset was changed since) is skipped, never repeated.
      const inserted = await tx.$executeRaw`
        INSERT INTO issued_numbers (series_key, number, issued_at)
        VALUES (${key}, ${number}, ${this.clock.now()})
        ON CONFLICT DO NOTHING`;
      if (inserted === 1) return number;
    }
    throw apiError(
      HttpStatus.CONFLICT,
      NUMBERING_ERROR_CODES.exhausted,
      `The next ${MAX_SKIPS} ${type.label} numbers were already used. Raise the first number in Company settings > Numbering.`,
    );
  }
}

interface NumberSeriesRaw {
  pattern: string;
  reset: string;
  scope: string;
  start_at: number;
}
