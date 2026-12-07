import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  BOQ_AMOUNT_MAX_PAISE,
  BOQ_ERROR_CODES,
  type BoqDetail,
  type BoqImportRequest,
  type BoqImportResult,
  type BoqItemView,
  boqLineAmount,
  boqRevisionLabel,
  type BoqStatus,
  type BoqSummary,
  boqTotals,
  checkBoqRows,
  describeCostCodes,
  hasGrant,
  normalizeUnit,
  type Paise,
  quantityText,
  quantityUnits,
  sum,
  toPaiseString,
  type UpdateBoqItemRequest,
  type UpdateBoqRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import { type Boq, type BoqItem, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { COST_CODE_LOCK } from '../projects/cost-codes.service';

type ItemRow = BoqItem & { costCode?: { code: string } | null };
type BoqRow = Boq & { _count?: { items: number }; headings?: number };

const STATUS: Record<Boq['status'], BoqStatus> = {
  DRAFT: 'draft',
  APPROVED: 'approved',
  SUPERSEDED: 'superseded',
};

export function boqNotFound() {
  return apiError(HttpStatus.NOT_FOUND, BOQ_ERROR_CODES.notFound, 'There is no such BOQ.');
}

function locked(status: Boq['status']) {
  return apiError(
    HttpStatus.CONFLICT,
    BOQ_ERROR_CODES.locked,
    status === 'APPROVED'
      ? 'This BOQ is approved, so it cannot change. Start a new revision instead.'
      : 'This BOQ was superseded, so it cannot change.',
  );
}

function ratesForbidden(what: string) {
  return apiError(
    HttpStatus.FORBIDDEN,
    BOQ_ERROR_CODES.ratesForbidden,
    `${what} needs access to tender pricing. Ask an Admin if you need it.`,
  );
}

const qtyOf = (d: Prisma.Decimal | null): string | null => (d === null ? null : d.toFixed(3));

function toItemView(r: ItemRow, rates: boolean): BoqItemView {
  return {
    id: r.id,
    position: r.position,
    kind: r.kind as BoqItemView['kind'],
    level: r.level,
    itemRef: r.itemRef,
    description: r.description,
    unit: r.unit,
    quantity: qtyOf(r.quantity),
    rate: rates && r.ratePaise !== null ? r.ratePaise.toString() : null,
    amount: rates && r.amountPaise !== null ? r.amountPaise.toString() : null,
    costCodeId: r.costCodeId,
    costCode: r.costCode?.code ?? null,
  };
}

/**
 * Bills of quantities (Phase 7): revisions per project, Excel import (checked first), editing a
 * draft, approval (the previous current revision becomes superseded) and CSV export. Rates are
 * tender pricing: shown, changed and exported only with tender_pricing grants, and each look at
 * them is recorded in the audit log.
 */
@Injectable()
export class BoqService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async summary(db: Tx | PrismaService, row: Boq): Promise<BoqSummary> {
    const [items, headings] = await Promise.all([
      db.boqItem.count({ where: { boqId: row.id, kind: 'item' } }),
      db.boqItem.count({ where: { boqId: row.id, kind: 'heading' } }),
    ]);
    return {
      id: row.id,
      projectId: row.projectId,
      revision: row.revision,
      title: row.title,
      status: STATUS[row.status],
      sourceFileName: row.sourceFileName,
      note: row.note,
      itemCount: items,
      headingCount: headings,
      createdByName: row.createdByName,
      createdAt: row.createdAt.toISOString(),
      approvedByName: row.approvedByName,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** The BOQ if its project is visible to this user, else 404. With a tx, the row is locked. */
  private async find(
    db: Tx | PrismaService,
    auth: Authenticated,
    id: string,
    lock = false,
  ): Promise<BoqRow> {
    if (!UUID.test(id)) throw boqNotFound();
    const seen = await db.boq.findUnique({ where: { id }, select: { projectId: true } });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw boqNotFound();
    if (lock) {
      // Always the project row first, then the BOQ: the same order as import and revise.
      await (db as Tx)
        .$queryRaw`SELECT id FROM projects WHERE id = ${seen.projectId}::uuid FOR UPDATE`;
      await (db as Tx).$queryRaw`SELECT id FROM boqs WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const row = await db.boq.findUnique({ where: { id } });
    if (!row) throw boqNotFound();
    return row;
  }

  private assertFresh(row: Boq, expectedUpdatedAt: string | undefined): void {
    if (!expectedUpdatedAt || row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        BOQ_ERROR_CODES.stale,
        'Someone else changed this BOQ after you opened it. Reload and try again.',
      );
    }
  }

  async list(auth: Authenticated, projectId: string): Promise<BoqSummary[]> {
    await this.access.assertVisible(auth, projectId);
    const rows = await this.prisma.boq.findMany({
      where: { projectId },
      orderBy: { revision: 'desc' },
    });
    return Promise.all(rows.map((r) => this.summary(this.prisma, r)));
  }

  async get(auth: Authenticated, id: string, withRates: boolean): Promise<BoqDetail> {
    if (withRates && !hasGrant(auth.role.grants, 'tender_pricing', 'view')) {
      throw ratesForbidden('Seeing rates and amounts');
    }
    const row = await this.find(this.prisma, auth, id);
    const items = await this.prisma.boqItem.findMany({
      where: { boqId: id },
      include: { costCode: { select: { code: true } } },
      orderBy: { position: 'asc' },
    });
    let total: string | null = null;
    if (withRates) {
      total = toPaiseString(
        boqTotals(
          items.map((i) => ({
            kind: i.kind as 'heading' | 'item',
            level: i.level,
            amount: i.amountPaise as Paise | null,
          })),
        ).total,
      );
      const project = await this.prisma.project.findUniqueOrThrow({ where: { id: row.projectId } });
      await this.audit.record({
        event: 'boq.ratesviewed',
        area: 'tender_pricing',
        summary: `Viewed rates of BOQ ${boqRevisionLabel(row.revision)} of project ${project.code}`,
        entityType: 'boq',
        entityId: row.id,
        entityLabel: `${project.code} BOQ ${boqRevisionLabel(row.revision)}`,
        projectId: row.projectId,
      });
    }
    return {
      ...(await this.summary(this.prisma, row)),
      items: items.map((i) => toItemView(i, withRates)),
      ratesShown: withRates,
      total,
    };
  }

  /** The project's cost codes: code -> id and whether it can be booked to. */
  private async codesOf(db: Tx | PrismaService, projectId: string) {
    const rows = await db.costCode.findMany({
      where: { OR: [{ projectId: null }, { projectId }] },
    });
    return new Map(describeCostCodes(rows).map((c) => [c.code, { id: c.id, usable: c.usable }]));
  }

  async import(auth: Authenticated, req: BoqImportRequest): Promise<BoqImportResult> {
    const project = await this.access.assertVisible(auth, req.projectId);
    const lines = req.rows.map((r) => r.line);
    if (new Set(lines).size !== lines.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are missing or invalid.',
        ['rows: Each row needs its own line number.'],
      );
    }
    const allowRates = hasGrant(auth.role.grants, 'tender_pricing', 'create');

    const work = async (db: Tx | PrismaService): Promise<BoqImportResult> => {
      const codes = await this.codesOf(db, req.projectId);
      const checked = checkBoqRows(req.rows, {
        allowRates,
        costCode: (code) => {
          const c = codes.get(code);
          return c === undefined ? undefined : c.usable ? 'usable' : 'not_usable';
        },
      });
      const count = (s: string) => checked.filter((r) => r.status === s).length;
      const amounts = checked
        .filter((r) => r.amount !== null)
        .map((r) => BigInt(r.amount!) as Paise);
      const result: BoqImportResult = {
        dryRun: req.dryRun,
        rows: checked,
        items: count('item'),
        headings: count('heading'),
        skipped: count('skipped'),
        errors: count('error'),
        warnings: checked.reduce((n, r) => n + r.warnings.length, 0),
        total: amounts.length ? toPaiseString(sum(amounts)) : null,
        boq: null,
      };
      if (req.dryRun || result.errors > 0) return result;
      if (result.items === 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          BOQ_ERROR_CODES.importRefused,
          'The sheet has no items (lines with a unit and a quantity) to import.',
        );
      }
      const tx = db as Tx;

      let boq: Boq;
      if (req.boqId) {
        const current = await this.find(tx, auth, req.boqId, true);
        if (current.projectId !== req.projectId) throw boqNotFound();
        if (current.status !== 'DRAFT') throw locked(current.status);
        this.assertFresh(current, req.expectedUpdatedAt);
        if (!allowRates) {
          // Replacing the lines would silently drop rates this user may not even see.
          const priced = await tx.boqItem.count({
            where: { boqId: current.id, ratePaise: { not: null } },
          });
          if (priced > 0) {
            throw apiError(
              HttpStatus.FORBIDDEN,
              BOQ_ERROR_CODES.importRefused,
              'This draft has rates. Only someone who may import tender pricing can replace it.',
            );
          }
        }
        await tx.boqItem.deleteMany({ where: { boqId: current.id } });
        boq = await tx.boq.update({
          where: { id: current.id },
          data: {
            title: req.title || current.title,
            sourceFileName: req.sourceFileName ?? current.sourceFileName,
            updatedAt: this.clock.now(),
          },
        });
      } else {
        const draft = await tx.boq.findFirst({
          where: { projectId: req.projectId, status: 'DRAFT' },
        });
        if (draft) {
          throw apiError(
            HttpStatus.CONFLICT,
            BOQ_ERROR_CODES.importRefused,
            `This project already has a draft (${boqRevisionLabel(draft.revision)}). Import into it, or delete it first.`,
          );
        }
        const last = await tx.boq.aggregate({
          where: { projectId: req.projectId },
          _max: { revision: true },
        });
        const revision = (last._max.revision ?? -1) + 1;
        boq = await tx.boq.create({
          data: {
            projectId: req.projectId,
            revision,
            title: req.title || `BOQ ${boqRevisionLabel(revision)}`,
            sourceFileName: req.sourceFileName ?? null,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
      }
      const keep = checked.filter((r) => r.status === 'item' || r.status === 'heading');
      await tx.boqItem.createMany({
        data: keep.map((r, i) => ({
          boqId: boq.id,
          position: i + 1,
          kind: r.status,
          level: r.status === 'heading' ? r.level : null,
          itemRef: r.itemRef,
          description: r.description,
          unit: r.status === 'item' ? r.unit : null,
          quantity: r.status === 'item' ? new Prisma.Decimal(r.quantity!) : null,
          ratePaise: r.rate === null ? null : BigInt(r.rate),
          amountPaise: r.amount === null ? null : BigInt(r.amount),
          costCodeId: r.status === 'item' && r.costCode ? codes.get(r.costCode)!.id : null,
          sourceLine: r.line,
        })),
      });
      await this.audit.record(
        {
          event: 'boq.imported',
          area: 'documents',
          summary: `Imported ${result.items} items into BOQ ${boqRevisionLabel(boq.revision)} of project ${project.code}${req.sourceFileName ? ` from ${req.sourceFileName}` : ''}`,
          entityType: 'boq',
          entityId: boq.id,
          entityLabel: `${project.code} BOQ ${boqRevisionLabel(boq.revision)}`,
          projectId: req.projectId,
          // No totals: amounts are tender pricing, and the audit log is read by Admins.
          details: {
            items: result.items,
            headings: result.headings,
            skipped: result.skipped,
            warnings: result.warnings,
            withRates: amounts.length > 0,
            replacedDraft: !!req.boqId,
            sourceFileName: req.sourceFileName ?? null,
          },
        },
        tx,
      );
      return { ...result, boq: await this.summary(tx, boq) };
    };

    if (req.dryRun) return work(this.prisma);
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // One import or revision at a time per project; cost codes hold still meanwhile.
          await tx.$queryRaw`SELECT id FROM projects WHERE id = ${req.projectId}::uuid FOR UPDATE`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
          return work(tx);
        },
        { timeout: 60_000 },
      );
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          BOQ_ERROR_CODES.importRefused,
          'Someone else started a revision of this BOQ at the same moment. Reload and try again.',
        );
      }
      throw e;
    }
  }

  /** A new draft revision copied from this one (usually the current approved revision). */
  async revise(auth: Authenticated, id: string, title?: string): Promise<BoqSummary> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const source = await this.find(tx, auth, id);
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${source.projectId}::uuid FOR UPDATE`;
        const draft = await tx.boq.findFirst({
          where: { projectId: source.projectId, status: 'DRAFT' },
        });
        if (draft) {
          throw apiError(
            HttpStatus.CONFLICT,
            BOQ_ERROR_CODES.importRefused,
            `This project already has a draft (${boqRevisionLabel(draft.revision)}). Finish or delete it first.`,
          );
        }
        const last = await tx.boq.aggregate({
          where: { projectId: source.projectId },
          _max: { revision: true },
        });
        const revision = (last._max.revision ?? 0) + 1;
        const boq = await tx.boq.create({
          data: {
            projectId: source.projectId,
            revision,
            title: title || `BOQ ${boqRevisionLabel(revision)}`,
            sourceFileName: source.sourceFileName,
            note: `Copied from ${boqRevisionLabel(source.revision)}.`,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
        await tx.$executeRaw`
          INSERT INTO boq_items (id, boq_id, position, kind, level, item_ref, description, unit, quantity,
                                 rate_paise, amount_paise, cost_code_id, source_line)
          SELECT gen_random_uuid(), ${boq.id}::uuid, position, kind, level, item_ref, description, unit,
                 quantity, rate_paise, amount_paise, cost_code_id, source_line
          FROM boq_items WHERE boq_id = ${source.id}::uuid`;
        const project = await tx.project.findUniqueOrThrow({ where: { id: source.projectId } });
        await this.audit.record(
          {
            event: 'boq.revised',
            area: 'documents',
            summary: `Started BOQ ${boqRevisionLabel(revision)} of project ${project.code} from ${boqRevisionLabel(source.revision)}`,
            entityType: 'boq',
            entityId: boq.id,
            entityLabel: `${project.code} BOQ ${boqRevisionLabel(revision)}`,
            projectId: source.projectId,
            details: { from: source.id, fromRevision: source.revision },
          },
          tx,
        );
        return this.summary(tx, boq);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          BOQ_ERROR_CODES.importRefused,
          'Someone else started a revision of this BOQ at the same moment. Reload and try again.',
        );
      }
      throw e;
    }
  }

  async update(auth: Authenticated, id: string, req: UpdateBoqRequest): Promise<BoqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT') throw locked(row.status);
      this.assertFresh(row, req.expectedUpdatedAt);
      const title = req.title ?? row.title;
      const note = req.note === undefined ? row.note : req.note;
      if (title === row.title && note === row.note) return this.summary(tx, row);
      const saved = await tx.boq.update({ where: { id }, data: { title, note } });
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      await this.audit.record(
        {
          event: 'boq.updated',
          area: 'documents',
          summary: `Changed BOQ ${boqRevisionLabel(row.revision)} of project ${project.code}`,
          entityType: 'boq',
          entityId: id,
          entityLabel: `${project.code} BOQ ${boqRevisionLabel(row.revision)}`,
          projectId: row.projectId,
          changes: [
            ...(title !== row.title ? [{ field: 'title', from: row.title, to: title }] : []),
            ...(note !== row.note ? [{ field: 'note', from: row.note, to: note }] : []),
          ],
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  /**
   * One line of a draft. Answers the line (without rates: looking at rates goes through the
   * audited GET) and the BOQ's new updatedAt (send it with the next edit).
   */
  async updateItem(
    auth: Authenticated,
    id: string,
    itemId: string,
    req: UpdateBoqItemRequest,
  ): Promise<{ item: BoqItemView; boqUpdatedAt: string }> {
    if (req.rate !== undefined && !hasGrant(auth.role.grants, 'tender_pricing', 'edit')) {
      throw ratesForbidden('Changing rates');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT') throw locked(row.status);
      this.assertFresh(row, req.expectedUpdatedAt);
      if (!UUID.test(itemId)) throw itemNotFound();
      const item = await tx.boqItem.findFirst({
        where: { id: itemId, boqId: id },
        include: { costCode: { select: { code: true } } },
      });
      if (!item) throw itemNotFound();
      const problems: string[] = [];
      const heading = item.kind === 'heading';
      const data: Prisma.BoqItemUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      const note = (field: string, from: unknown, to: unknown) => {
        if (from !== to) changes.push({ field, from, to });
      };
      if (req.itemRef !== undefined) {
        data.itemRef = req.itemRef;
        note('itemRef', item.itemRef, req.itemRef);
      }
      if (req.description !== undefined) {
        data.description = req.description;
        note('description', item.description, req.description);
      }
      if (heading) {
        if (
          req.unit !== undefined ||
          req.quantity !== undefined ||
          req.rate !== undefined ||
          req.costCodeId !== undefined
        ) {
          problems.push('body: A heading has no unit, quantity, rate or cost code.');
        }
        if (req.level !== undefined) {
          data.level = req.level;
          note('level', item.level, req.level);
        }
      } else {
        if (req.level !== undefined) problems.push('level: Only a heading has a level.');
        if (req.unit !== undefined) {
          const unit = normalizeUnit(req.unit);
          data.unit = unit;
          note('unit', item.unit, unit);
        }
        let quantity = qtyOf(item.quantity)!;
        if (req.quantity !== undefined) {
          quantity = quantityText(quantityUnits(req.quantity).units);
          data.quantity = new Prisma.Decimal(quantity);
          note('quantity', qtyOf(item.quantity), quantity);
        }
        let rate = item.ratePaise as Paise | null;
        if (req.rate !== undefined) {
          rate = req.rate === null ? null : (BigInt(req.rate) as Paise);
          if (rate !== null && rate > BOQ_AMOUNT_MAX_PAISE)
            problems.push('rate: The rate is too large.');
          data.ratePaise = rate;
          // Rates are tender pricing: the audit log notes that a rate changed, not its value.
          if (rate !== item.ratePaise)
            changes.push({ field: 'rate', from: '(hidden)', to: '(hidden)' });
        }
        if (req.quantity !== undefined || req.rate !== undefined) {
          const amount = rate === null ? null : boqLineAmount(quantity, rate);
          if (amount !== null && amount > BOQ_AMOUNT_MAX_PAISE) {
            problems.push('quantity: Quantity times rate is too large for one line.');
          }
          data.amountPaise = amount;
        }
        if (req.costCodeId !== undefined) {
          let code: string | null = null;
          if (req.costCodeId) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
            const codes = await this.codesOf(tx, row.projectId);
            const found = [...codes.entries()].find(([, c]) => c.id === req.costCodeId);
            if (!found) problems.push('costCodeId: There is no such cost code in this project.');
            else if (!found[1].usable) {
              problems.push(
                'costCodeId: This cost code is a heading or switched off; use a code under it.',
              );
            } else code = found[0];
          }
          data.costCodeId = req.costCodeId;
          note('costCode', item.costCode?.code ?? null, code);
        }
      }
      if (problems.length) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are missing or invalid.',
          problems,
        );
      }
      if (changes.length === 0) {
        return { item: toItemView(item, false), boqUpdatedAt: row.updatedAt.toISOString() };
      }
      const saved = await tx.boqItem.update({
        where: { id: itemId },
        data,
        include: { costCode: { select: { code: true } } },
      });
      const boq = await tx.boq.update({ where: { id }, data: { updatedAt: this.clock.now() } });
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      await this.audit.record(
        {
          event: 'boq.updated',
          area: 'documents',
          summary: `Changed line ${item.itemRef ?? item.position} of BOQ ${boqRevisionLabel(row.revision)} of project ${project.code}`,
          entityType: 'boq',
          entityId: id,
          entityLabel: `${project.code} BOQ ${boqRevisionLabel(row.revision)}`,
          projectId: row.projectId,
          changes,
          details: { itemId, position: item.position },
        },
        tx,
      );
      return { item: toItemView(saved, false), boqUpdatedAt: boq.updatedAt.toISOString() };
    });
  }

  /** The draft becomes the current BOQ; the one it replaces becomes superseded. */
  async approve(auth: Authenticated, id: string, expectedUpdatedAt: string): Promise<BoqSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT') {
        throw apiError(
          HttpStatus.CONFLICT,
          BOQ_ERROR_CODES.approveRefused,
          'Only a draft can be approved.',
        );
      }
      this.assertFresh(row, expectedUpdatedAt);
      const items = await tx.boqItem.count({ where: { boqId: id, kind: 'item' } });
      if (items === 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          BOQ_ERROR_CODES.approveRefused,
          'A BOQ without items cannot be approved.',
        );
      }
      const current = await tx.boq.findFirst({
        where: { projectId: row.projectId, status: 'APPROVED' },
      });
      if (current)
        await tx.boq.update({ where: { id: current.id }, data: { status: 'SUPERSEDED' } });
      const saved = await tx.boq.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approvedAt: this.clock.now(),
          approvedById: auth.user.id,
          approvedByName: auth.user.displayName,
        },
      });
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      await this.audit.record(
        {
          event: 'boq.approved',
          area: 'documents',
          summary: `Approved BOQ ${boqRevisionLabel(row.revision)} of project ${project.code}${current ? ` (replaces ${boqRevisionLabel(current.revision)})` : ''}`,
          entityType: 'boq',
          entityId: id,
          entityLabel: `${project.code} BOQ ${boqRevisionLabel(row.revision)}`,
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'draft', to: 'approved' }],
          details: { items, supersedes: current?.id ?? null },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT') throw locked(row.status);
      await tx.boq.delete({ where: { id } });
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      await this.audit.record(
        {
          event: 'boq.deleted',
          area: 'documents',
          summary: `Deleted draft BOQ ${boqRevisionLabel(row.revision)} of project ${project.code}`,
          entityType: 'boq',
          entityId: id,
          entityLabel: `${project.code} BOQ ${boqRevisionLabel(row.revision)}`,
          projectId: row.projectId,
        },
        tx,
      );
    });
  }

  /** Lines for the CSV export; with rates needs tender_pricing EXPORT. Recorded. */
  async exportRows(
    auth: Authenticated,
    id: string,
    withRates: boolean,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    if (withRates && !hasGrant(auth.role.grants, 'tender_pricing', 'export')) {
      throw ratesForbidden('Exporting rates and amounts');
    }
    const row = await this.find(this.prisma, auth, id);
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: row.projectId } });
    const items = await this.prisma.boqItem.findMany({
      where: { boqId: id },
      include: { costCode: { select: { code: true } } },
      orderBy: { position: 'asc' },
    });
    const rupee = (p: bigint | null) =>
      p === null ? '' : `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
    await this.audit.record({
      event: 'boq.exported',
      area: withRates ? 'tender_pricing' : 'documents',
      summary: `Exported BOQ ${boqRevisionLabel(row.revision)} of project ${project.code}${withRates ? ' with rates' : ''}`,
      entityType: 'boq',
      entityId: id,
      entityLabel: `${project.code} BOQ ${boqRevisionLabel(row.revision)}`,
      projectId: row.projectId,
      details: { lines: items.length, withRates },
    });
    const header = [
      'Item no',
      'Description',
      'Unit',
      'Quantity',
      ...(withRates ? ['Rate', 'Amount'] : []),
      'Cost code',
    ];
    return {
      name: `boq-${project.code}-${boqRevisionLabel(row.revision)}`,
      header,
      rows: items.map((i) => [
        i.itemRef,
        i.description,
        i.unit,
        qtyOf(i.quantity),
        ...(withRates ? [rupee(i.ratePaise), rupee(i.amountPaise)] : []),
        i.costCode?.code ?? null,
      ]),
    };
  }
}

function itemNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    BOQ_ERROR_CODES.itemNotFound,
    'There is no such line in this BOQ.',
  );
}
