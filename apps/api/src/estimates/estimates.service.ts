import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AddEstimateLinesRequest,
  amountsByCostCode,
  APPROVAL_REFUSALS,
  approvalRefusal,
  approvalRoute,
  approvalState,
  boqRevisionLabel,
  compareCostCodes,
  type CreateEstimateRequest,
  describeCostCodes,
  ESTIMATE_AMOUNT_MAX_PAISE,
  ESTIMATE_ERROR_CODES,
  ESTIMATE_MAX_LINES,
  type EstimateApprovalView,
  type EstimateDetail,
  estimateLineAmount,
  type EstimateLineChangeResult,
  type EstimateLineView,
  type EstimateStatus,
  estimateSubmitProblems,
  type EstimateSummary,
  estimateVersionLabel,
  type GivenApproval,
  hasGrant,
  type IsoDate,
  normalizeUnit,
  type Paise,
  quantityText,
  quantityUnits,
  type ReturnEstimateRequest,
  toIsoDateInIndia,
  type UpdateEstimateLineRequest,
  type UpdateEstimateRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import {
  type Estimate,
  type EstimateApproval,
  type EstimateLine,
  Prisma,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { COST_CODE_LOCK } from '../projects/cost-codes.service';
import { ApprovalRulesService } from '../settings/approval-rules.service';

type Db = Tx | PrismaService;
type LineRow = EstimateLine & { costCode?: { code: string; name: string } | null };

export const ESTIMATE_SUBJECT = 'estimate';

const STATUS: Record<Estimate['status'], EstimateStatus> = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  APPROVED: 'approved',
  SUPERSEDED: 'superseded',
};

const qtyOf = (d: Prisma.Decimal): string => d.toFixed(3);
const isoOf = (d: Date): IsoDate => d.toISOString().slice(0, 10);
const label = (code: string, version: number) =>
  `${code} estimate ${estimateVersionLabel(version)}`;

export function estimateNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    ESTIMATE_ERROR_CODES.notFound,
    'There is no such estimate.',
  );
}

function lineNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    ESTIMATE_ERROR_CODES.lineNotFound,
    'There is no such line in this estimate.',
  );
}

function locked(status: Estimate['status']) {
  const why: Record<Estimate['status'], string> = {
    DRAFT: '',
    SUBMITTED:
      'This estimate is waiting for approval, so it cannot change. Withdraw it first to edit it.',
    APPROVED: 'This estimate is the current budget, so it cannot change. Start a new version.',
    SUPERSEDED: 'This estimate was superseded, so it cannot change.',
  };
  return apiError(HttpStatus.CONFLICT, ESTIMATE_ERROR_CODES.locked, why[status]);
}

function invalid(problems: string[]) {
  return apiError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Some fields are missing or invalid.',
    problems,
  );
}

function refused(message: string) {
  return apiError(HttpStatus.FORBIDDEN, 'APPROVAL_REFUSED', message);
}

export function toLineView(r: LineRow): EstimateLineView {
  return {
    id: r.id,
    position: r.position,
    itemRef: r.itemRef,
    description: r.description,
    unit: r.unit,
    quantity: qtyOf(r.quantity),
    rate: r.ratePaise === null ? null : r.ratePaise.toString(),
    amount: r.amountPaise === null ? null : r.amountPaise.toString(),
    costCodeId: r.costCodeId,
    costCode: r.costCode?.code ?? null,
    costCodeName: r.costCode?.name ?? null,
  };
}

const WITH_CODE = { costCode: { select: { code: true, name: true } } } as const;

/**
 * Estimates (Phase 8): cost estimate versions per project, edited as drafts, submitted for
 * approval under the dated approval limits for estimates, and on approval made the project's
 * budget baseline (the previous baseline becomes superseded). Database triggers keep submitted,
 * approved and superseded versions from changing.
 */
@Injectable()
export class EstimatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalRulesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async summary(db: Db, row: Estimate): Promise<EstimateSummary> {
    const lineCount = await db.estimateLine.count({ where: { estimateId: row.id } });
    return {
      id: row.id,
      projectId: row.projectId,
      version: row.version,
      title: row.title,
      status: STATUS[row.status],
      note: row.note,
      total: row.totalPaise.toString(),
      lineCount,
      sourceLabel: row.sourceLabel,
      estimateDate: row.estimateDate ? isoOf(row.estimateDate) : null,
      createdByName: row.createdByName,
      createdAt: row.createdAt.toISOString(),
      submittedByName: row.submittedByName,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      returnReason: row.returnReason,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /**
   * The estimate if its project is visible to this user, else 404. With lock, the project row
   * and then the estimate row are locked (always in that order).
   */
  private async find(db: Db, auth: Authenticated, id: string, lock = false): Promise<Estimate> {
    if (!UUID.test(id)) throw estimateNotFound();
    const seen = await db.estimate.findUnique({ where: { id }, select: { projectId: true } });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw estimateNotFound();
    if (lock) {
      await (db as Tx)
        .$queryRaw`SELECT id FROM projects WHERE id = ${seen.projectId}::uuid FOR NO KEY UPDATE`;
      await (db as Tx).$queryRaw`SELECT id FROM estimates WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const row = await db.estimate.findUnique({ where: { id } });
    if (!row) throw estimateNotFound();
    return row;
  }

  private assertFresh(row: Estimate, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        ESTIMATE_ERROR_CODES.stale,
        'Someone else changed this estimate after you opened it. Reload and try again.',
      );
    }
  }

  /** A draft, locked and as read, ready to change. */
  private async lockDraft(
    tx: Tx,
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<Estimate> {
    const row = await this.find(tx, auth, id, true);
    if (row.status !== 'DRAFT') throw locked(row.status);
    this.assertFresh(row, expectedUpdatedAt);
    return row;
  }

  /** The next updatedAt: now, but always later than the last one, so a stale read is caught. */
  private stamp(row: Estimate): Date {
    const now = this.clock.now();
    return now.getTime() > row.updatedAt.getTime() ? now : new Date(row.updatedAt.getTime() + 1);
  }

  private async projectCode(db: Db, projectId: string): Promise<string> {
    return (await db.project.findUniqueOrThrow({ where: { id: projectId } })).code;
  }

  /** The project's cost codes: id -> code and whether it can be booked to. */
  private async codesOf(db: Db, projectId: string) {
    const rows = await db.costCode.findMany({
      where: { OR: [{ projectId: null }, { projectId }] },
    });
    return new Map(describeCostCodes(rows).map((c) => [c.id, c]));
  }

  /** Recount the total and move updatedAt on; answers the saved row. */
  private async touch(tx: Tx, id: string): Promise<Estimate> {
    const row = await tx.estimate.findUniqueOrThrow({ where: { id } });
    const agg = await tx.estimateLine.aggregate({
      where: { estimateId: id },
      _sum: { amountPaise: true },
    });
    return tx.estimate.update({
      where: { id },
      data: { totalPaise: agg._sum.amountPaise ?? 0n, updatedAt: this.stamp(row) },
    });
  }

  async list(auth: Authenticated, projectId: string): Promise<EstimateSummary[]> {
    await this.access.assertVisible(auth, projectId);
    const rows = await this.prisma.estimate.findMany({
      where: { projectId },
      orderBy: { version: 'desc' },
    });
    return Promise.all(rows.map((r) => this.summary(this.prisma, r)));
  }

  async get(auth: Authenticated, id: string): Promise<EstimateDetail> {
    const row = await this.find(this.prisma, auth, id);
    const lines = await this.prisma.estimateLine.findMany({
      where: { estimateId: id },
      include: WITH_CODE,
      orderBy: { position: 'asc' },
    });
    const views = lines.map(toLineView);

    const groups = new Map<
      string,
      { code: string | null; name: string | null; amount: bigint; lines: number }
    >();
    for (const l of lines) {
      const key = l.costCodeId ?? '';
      const g = groups.get(key) ?? {
        code: l.costCode?.code ?? null,
        name: l.costCode?.name ?? null,
        amount: 0n,
        lines: 0,
      };
      g.amount += l.amountPaise ?? 0n;
      g.lines += 1;
      groups.set(key, g);
    }
    const byCostCode = [...groups.entries()]
      .map(([costCodeId, g]) => ({
        costCodeId: costCodeId || null,
        code: g.code,
        name: g.name,
        amount: g.amount.toString(),
        lines: g.lines,
      }))
      .sort((a, b) =>
        a.code === null ? 1 : b.code === null ? -1 : compareCostCodes(a.code, b.code),
      );

    let submitProblems: string[] = [];
    if (row.status === 'DRAFT') {
      const codes = await this.codesOf(this.prisma, row.projectId);
      submitProblems = this.problemsOf(lines, codes);
    }
    return {
      ...(await this.summary(this.prisma, row)),
      lines: views,
      byCostCode,
      submitProblems,
      approval: await this.approvalView(auth, row),
    };
  }

  private problemsOf(lines: EstimateLine[], codes: Map<string, { usable: boolean }>): string[] {
    return estimateSubmitProblems(
      lines.map((l) => ({
        position: l.position,
        itemRef: l.itemRef,
        description: l.description,
        costCodeId: l.costCodeId,
        rate: l.ratePaise as Paise | null,
        amount: l.amountPaise as Paise | null,
      })),
      (codeId) => {
        const c = codes.get(codeId);
        return c === undefined ? undefined : c.usable ? 'usable' : 'not_usable';
      },
    );
  }

  private async givenIn(db: Db, row: Estimate): Promise<EstimateApproval[]> {
    return db.estimateApproval.findMany({
      where: { estimateId: row.id, round: row.round },
      orderBy: { step: 'asc' },
    });
  }

  private async approvalView(
    auth: Authenticated,
    row: Estimate,
  ): Promise<EstimateApprovalView | null> {
    if (row.status === 'DRAFT' || !row.estimateDate) return null;
    const date = isoOf(row.estimateDate);
    const given = await this.givenIn(this.prisma, row);
    const amount = row.totalPaise as Paise;
    let found: Awaited<ReturnType<ApprovalRulesService['policyOn']>>;
    try {
      found = await this.approvals.policyOn(ESTIMATE_SUBJECT, date);
    } catch {
      return null;
    }
    const roleNames = new Map(found.roleNames);
    for (const g of given) roleNames.set(g.roleKey, g.roleName);
    const name = (k: string) => roleNames.get(k) ?? k;
    const ctx = {
      makerUserId: row.submittedById ?? '',
      approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
    };
    const state = row.status === 'SUBMITTED' ? approvalState(found.policy, amount, ctx) : null;
    const refusal: string | null =
      row.status !== 'SUBMITTED'
        ? APPROVAL_REFUSALS.alreadyApproved
        : !hasGrant(auth.role.grants, 'estimates', 'approve')
          ? APPROVAL_REFUSALS.notYourLevel
          : this.refusalFor(found.policy, amount, row, ctx, {
              userId: auth.user.id,
              roleKey: auth.role.key,
            });
    return {
      amount: amount.toString(),
      date,
      mode: found.policy.mode,
      steps: approvalRoute(found.policy, amount).map((s) => ({ roleNames: s.roleKeys.map(name) })),
      given: given.map((g) => ({
        step: g.step,
        userName: g.userName,
        roleName: g.roleName,
        note: g.note,
        at: g.createdAt.toISOString(),
      })),
      nextRoleNames: state && state.status === 'pending' ? state.roleKeys.map(name) : [],
      mayApprove: refusal === null,
      mayReturn:
        hasGrant(auth.role.grants, 'estimates', 'approve') &&
        state !== null &&
        state.status === 'pending' &&
        state.roleKeys.includes(auth.role.key),
      refusal,
    };
  }

  /** The rules engine's answer, plus: whoever started the estimate may not approve it either. */
  private refusalFor(
    policy: Parameters<typeof approvalRefusal>[0],
    amount: Paise,
    row: Estimate,
    ctx: { makerUserId: string; approvals: GivenApproval[] },
    approver: GivenApproval,
  ): string | null {
    const r = approvalRefusal(policy, amount, ctx, approver);
    if (r) return APPROVAL_REFUSALS[r];
    if (!policy.selfApproval && row.createdById === approver.userId) {
      return APPROVAL_REFUSALS.ownDocument;
    }
    return null;
  }

  // ---- create and edit ----------------------------------------------------------------------

  async create(auth: Authenticated, req: CreateEstimateRequest): Promise<EstimateSummary> {
    await this.access.assertVisible(auth, req.projectId);
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM projects WHERE id = ${req.projectId}::uuid FOR NO KEY UPDATE`;
          const project = await tx.project.findUniqueOrThrow({ where: { id: req.projectId } });
          if (project.status === 'COMPLETED') {
            throw apiError(
              HttpStatus.CONFLICT,
              ESTIMATE_ERROR_CODES.createRefused,
              'This project is completed, so its budget can no longer change.',
            );
          }
          const open = await tx.estimate.findFirst({
            where: { projectId: req.projectId, status: { in: ['DRAFT', 'SUBMITTED'] } },
          });
          if (open) {
            throw apiError(
              HttpStatus.CONFLICT,
              ESTIMATE_ERROR_CODES.createRefused,
              `This project already has ${estimateVersionLabel(open.version)} ${open.status === 'DRAFT' ? 'in draft' : 'waiting for approval'}. Finish or delete it first.`,
            );
          }

          let sourceLabel = 'Blank';
          let lines: Omit<Prisma.EstimateLineCreateManyInput, 'estimateId'>[] = [];
          if (req.source === 'boq') {
            const boq = await tx.boq.findFirst({
              where: { projectId: req.projectId, status: 'APPROVED' },
            });
            if (!boq) {
              throw apiError(
                HttpStatus.CONFLICT,
                ESTIMATE_ERROR_CODES.createRefused,
                'This project has no approved BOQ to start from.',
              );
            }
            sourceLabel = `BOQ ${boqRevisionLabel(boq.revision)}`;
            const items = await tx.boqItem.findMany({
              where: { boqId: boq.id, kind: 'item' },
              orderBy: { position: 'asc' },
            });
            // Quantities, units and cost codes only: BOQ rates are tender pricing, not cost.
            lines = items.map((i, n) => ({
              position: n + 1,
              itemRef: i.itemRef,
              description: i.description,
              unit: i.unit ?? 'nos',
              quantity: i.quantity ?? new Prisma.Decimal(0),
              ratePaise: null,
              amountPaise: null,
              costCodeId: i.costCodeId,
            }));
          } else if (req.source === 'estimate') {
            const from = await this.find(tx, auth, req.sourceEstimateId!);
            if (from.projectId !== req.projectId) throw estimateNotFound();
            sourceLabel = `Copy of ${estimateVersionLabel(from.version)}`;
            const rows = await tx.estimateLine.findMany({
              where: { estimateId: from.id },
              orderBy: { position: 'asc' },
            });
            lines = rows.map((r) => ({
              position: r.position,
              itemRef: r.itemRef,
              description: r.description,
              unit: r.unit,
              quantity: r.quantity,
              ratePaise: r.ratePaise,
              amountPaise: r.amountPaise,
              costCodeId: r.costCodeId,
            }));
          }
          if (lines.length > ESTIMATE_MAX_LINES) {
            throw apiError(
              HttpStatus.CONFLICT,
              ESTIMATE_ERROR_CODES.tooManyLines,
              `An estimate holds at most ${ESTIMATE_MAX_LINES} lines.`,
            );
          }

          const last = await tx.estimate.aggregate({
            where: { projectId: req.projectId },
            _max: { version: true },
          });
          const version = (last._max.version ?? 0) + 1;
          const created = await tx.estimate.create({
            data: {
              projectId: req.projectId,
              version,
              title: req.title || `Estimate ${estimateVersionLabel(version)}`,
              source: req.source,
              sourceLabel,
              createdById: auth.user.id,
              createdByName: auth.user.displayName,
            },
          });
          if (lines.length) {
            await tx.estimateLine.createMany({
              data: lines.map((l) => ({ ...l, estimateId: created.id })),
            });
          }
          const saved = await this.touch(tx, created.id);
          await this.audit.record(
            {
              event: 'estimate.created',
              area: 'estimates',
              summary: `Started estimate ${estimateVersionLabel(version)} of project ${project.code} (${sourceLabel.toLowerCase()})`,
              entityType: 'estimate',
              entityId: created.id,
              entityLabel: label(project.code, version),
              projectId: req.projectId,
              details: { source: req.source, sourceLabel, lines: lines.length },
            },
            tx,
          );
          return this.summary(tx, saved);
        },
        { timeout: 60_000 },
      );
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.createRefused,
          'Someone else started a version of this estimate at the same moment. Reload and try again.',
        );
      }
      throw e;
    }
  }

  async update(
    auth: Authenticated,
    id: string,
    req: UpdateEstimateRequest,
  ): Promise<EstimateSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const title = req.title ?? row.title;
      const note = req.note === undefined ? row.note : req.note;
      if (title === row.title && note === row.note) return this.summary(tx, row);
      const saved = await tx.estimate.update({
        where: { id },
        data: { title, note, updatedAt: this.stamp(row) },
      });
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.updated',
          area: 'estimates',
          summary: `Changed estimate ${estimateVersionLabel(row.version)} of project ${code}`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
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

  /** A cost code chosen for a line: in the project's list and usable, else a problem. */
  private codeProblem(
    codes: Map<string, { usable: boolean; code: string }>,
    costCodeId: string,
    field: string,
  ): string | null {
    const c = codes.get(costCodeId);
    if (!c) return `${field}: There is no such cost code in this project.`;
    if (!c.usable)
      return `${field}: This cost code is a heading or switched off; use a code under it.`;
    return null;
  }

  async addLines(
    auth: Authenticated,
    id: string,
    req: AddEstimateLinesRequest,
  ): Promise<EstimateLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const count = await tx.estimateLine.count({ where: { estimateId: id } });
      if (count + req.lines.length > ESTIMATE_MAX_LINES) {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.tooManyLines,
          `An estimate holds at most ${ESTIMATE_MAX_LINES} lines.`,
        );
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const codes = await this.codesOf(tx, row.projectId);
      const problems: string[] = [];
      const last = await tx.estimateLine.aggregate({
        where: { estimateId: id },
        _max: { position: true },
      });
      let position = last._max.position ?? 0;
      const data = req.lines.map((l, i) => {
        const field = `lines.${i}`;
        if (l.costCodeId) {
          const p = this.codeProblem(codes, l.costCodeId, `${field}.costCodeId`);
          if (p) problems.push(p);
        }
        const quantity = quantityText(quantityUnits(l.quantity).units);
        const rate = l.rate === null ? null : (BigInt(l.rate) as Paise);
        if (rate !== null && rate > ESTIMATE_AMOUNT_MAX_PAISE) {
          problems.push(`${field}.rate: The rate is too large.`);
        }
        const amount = rate === null ? null : estimateLineAmount(quantity, rate);
        if (amount !== null && amount > ESTIMATE_AMOUNT_MAX_PAISE) {
          problems.push(`${field}.quantity: Quantity times rate is too large for one line.`);
        }
        position += 1;
        return {
          estimateId: id,
          position,
          itemRef: l.itemRef ?? null,
          description: l.description,
          unit: normalizeUnit(l.unit),
          quantity: new Prisma.Decimal(quantity),
          ratePaise: rate,
          amountPaise: amount,
          costCodeId: l.costCodeId,
        };
      });
      if (problems.length) throw invalid(problems);
      await tx.estimateLine.createMany({ data });
      const saved = await this.touch(tx, id);
      const created = await tx.estimateLine.findMany({
        where: { estimateId: id, position: { gt: last._max.position ?? 0 } },
        include: WITH_CODE,
        orderBy: { position: 'asc' },
      });
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.updated',
          area: 'estimates',
          summary: `Added ${data.length} line${data.length === 1 ? '' : 's'} to estimate ${estimateVersionLabel(row.version)} of project ${code}`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
          projectId: row.projectId,
          details: { added: data.length },
        },
        tx,
      );
      return {
        lines: created.map(toLineView),
        estimateUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  async updateLine(
    auth: Authenticated,
    id: string,
    lineId: string,
    req: UpdateEstimateLineRequest,
  ): Promise<EstimateLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      if (!UUID.test(lineId)) throw lineNotFound();
      const line = await tx.estimateLine.findFirst({
        where: { id: lineId, estimateId: id },
        include: WITH_CODE,
      });
      if (!line) throw lineNotFound();
      const problems: string[] = [];
      const data: Prisma.EstimateLineUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      const note = (field: string, from: unknown, to: unknown) => {
        if (from !== to) changes.push({ field, from, to });
      };
      if (req.itemRef !== undefined) {
        data.itemRef = req.itemRef;
        note('itemRef', line.itemRef, req.itemRef);
      }
      if (req.description !== undefined) {
        data.description = req.description;
        note('description', line.description, req.description);
      }
      if (req.unit !== undefined) {
        const unit = normalizeUnit(req.unit);
        data.unit = unit;
        note('unit', line.unit, unit);
      }
      let quantity = qtyOf(line.quantity);
      if (req.quantity !== undefined) {
        quantity = quantityText(quantityUnits(req.quantity).units);
        data.quantity = new Prisma.Decimal(quantity);
        note('quantity', qtyOf(line.quantity), quantity);
      }
      let rate = line.ratePaise as Paise | null;
      if (req.rate !== undefined) {
        rate = req.rate === null ? null : (BigInt(req.rate) as Paise);
        if (rate !== null && rate > ESTIMATE_AMOUNT_MAX_PAISE) {
          problems.push('rate: The rate is too large.');
        }
        data.ratePaise = rate;
        note('rate', line.ratePaise?.toString() ?? null, rate?.toString() ?? null);
      }
      if (req.quantity !== undefined || req.rate !== undefined) {
        const amount = rate === null ? null : estimateLineAmount(quantity, rate);
        if (amount !== null && amount > ESTIMATE_AMOUNT_MAX_PAISE) {
          problems.push('quantity: Quantity times rate is too large for one line.');
        }
        data.amountPaise = amount;
      }
      if (req.costCodeId !== undefined) {
        let code: string | null = null;
        if (req.costCodeId) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
          const codes = await this.codesOf(tx, row.projectId);
          const p = this.codeProblem(codes, req.costCodeId, 'costCodeId');
          if (p) problems.push(p);
          else code = codes.get(req.costCodeId)!.code;
        }
        data.costCodeId = req.costCodeId;
        note('costCode', line.costCode?.code ?? null, code);
      }
      if (problems.length) throw invalid(problems);
      if (changes.length === 0) {
        return {
          lines: [toLineView(line)],
          estimateUpdatedAt: row.updatedAt.toISOString(),
          total: row.totalPaise.toString(),
        };
      }
      const savedLine = await tx.estimateLine.update({
        where: { id: lineId },
        data,
        include: WITH_CODE,
      });
      const saved = await this.touch(tx, id);
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.updated',
          area: 'estimates',
          summary: `Changed line ${line.position} of estimate ${estimateVersionLabel(row.version)} of project ${code}`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
          projectId: row.projectId,
          changes,
          details: { lineId, position: line.position },
        },
        tx,
      );
      return {
        lines: [toLineView(savedLine)],
        estimateUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  /** Remove one line; the lines after it move up, so "line N" stays a plain count. */
  async removeLine(
    auth: Authenticated,
    id: string,
    lineId: string,
    expectedUpdatedAt: string,
  ): Promise<EstimateLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, expectedUpdatedAt);
      if (!UUID.test(lineId)) throw lineNotFound();
      const line = await tx.estimateLine.findFirst({ where: { id: lineId, estimateId: id } });
      if (!line) throw lineNotFound();
      await tx.estimateLine.delete({ where: { id: lineId } });
      // Two steps, so the unique (estimate, position) never sees two lines on one number.
      await tx.$executeRaw`UPDATE estimate_lines SET position = position + 1000000
        WHERE estimate_id = ${id}::uuid AND position > ${line.position}`;
      await tx.$executeRaw`UPDATE estimate_lines SET position = position - 1000001
        WHERE estimate_id = ${id}::uuid AND position > 1000000`;
      const saved = await this.touch(tx, id);
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.updated',
          area: 'estimates',
          summary: `Removed line ${line.position} (${line.description.slice(0, 60)}) from estimate ${estimateVersionLabel(row.version)} of project ${code}`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
          projectId: row.projectId,
          details: { lineId, position: line.position },
        },
        tx,
      );
      return {
        lines: [],
        estimateUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT') throw locked(row.status);
      await tx.estimate.delete({ where: { id } });
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.deleted',
          area: 'estimates',
          summary: `Deleted draft estimate ${estimateVersionLabel(row.version)} of project ${code}`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
          projectId: row.projectId,
        },
        tx,
      );
    });
  }

  // ---- approval -----------------------------------------------------------------------------

  async submit(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<EstimateSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, expectedUpdatedAt);
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      if (project.status === 'COMPLETED') {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.submitRefused,
          'This project is completed, so its budget can no longer change.',
        );
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const lines = await tx.estimateLine.findMany({
        where: { estimateId: id },
        orderBy: { position: 'asc' },
      });
      const problems = this.problemsOf(lines, await this.codesOf(tx, row.projectId));
      if (problems.length) {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.submitRefused,
          'This estimate is not ready to submit.',
          problems,
        );
      }
      const date = toIsoDateInIndia(this.clock.now());
      const policy = await this.approvals.policyOn(ESTIMATE_SUBJECT, date, tx);
      const fresh = await this.touch(tx, id);
      const saved = await tx.estimate.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          round: row.round + 1,
          estimateDate: new Date(`${date}T00:00:00.000Z`),
          approvalPolicyId: policy.id,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          submittedAt: this.clock.now(),
          returnReason: null,
          updatedAt: this.stamp(fresh),
        },
      });
      const steps = approvalRoute(policy.policy, fresh.totalPaise as Paise);
      await this.audit.record(
        {
          event: 'estimate.submitted',
          area: 'estimates',
          summary: `Submitted estimate ${estimateVersionLabel(row.version)} of project ${project.code} for approval`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(project.code, row.version),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'draft', to: 'submitted' }],
          details: {
            lines: lines.length,
            estimateDate: date,
            approvalPolicyId: policy.id,
            steps: steps.map((s) => s.roleKeys),
          },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  /** Back to draft, by someone preparing it (before anyone approves the last step). */
  async withdraw(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<EstimateSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'SUBMITTED') {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.locked,
          'Only an estimate waiting for approval can be withdrawn.',
        );
      }
      this.assertFresh(row, expectedUpdatedAt);
      const saved = await this.backToDraft(tx, row, null);
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.withdrawn',
          area: 'estimates',
          summary: `Withdrew estimate ${estimateVersionLabel(row.version)} of project ${code} from approval`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'submitted', to: 'draft' }],
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  private backToDraft(tx: Tx, row: Estimate, reason: string | null): Promise<Estimate> {
    return tx.estimate.update({
      where: { id: row.id },
      data: {
        status: 'DRAFT',
        estimateDate: null,
        approvalPolicyId: null,
        submittedAt: null,
        submittedById: null,
        submittedByName: null,
        returnReason: reason,
        updatedAt: this.stamp(row),
      },
    });
  }

  /** The approval context of a submitted estimate: policy, amount and approvals so far. */
  private async approvalContext(tx: Tx, row: Estimate) {
    const date = isoOf(row.estimateDate!);
    const found = await this.approvals.policyOn(ESTIMATE_SUBJECT, date, tx);
    if (found.id !== row.approvalPolicyId) {
      // The limits for that date were replaced after submission: the route would change midway.
      throw apiError(
        HttpStatus.CONFLICT,
        ESTIMATE_ERROR_CODES.approveRefused,
        'The approval limits for estimates changed after this was submitted. Withdraw it and submit it again.',
      );
    }
    const given = await this.givenIn(tx, row);
    const ctx = {
      makerUserId: row.submittedById ?? '',
      approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
    };
    return { date, found, given, ctx, amount: row.totalPaise as Paise };
  }

  /** One approval; the last one needed makes the estimate the budget baseline. */
  async approve(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<EstimateSummary> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await this.find(tx, auth, id, true);
        if (row.status !== 'SUBMITTED') {
          throw apiError(
            HttpStatus.CONFLICT,
            ESTIMATE_ERROR_CODES.approveRefused,
            row.status === 'DRAFT'
              ? 'Only a submitted estimate can be approved.'
              : 'This estimate is already approved.',
          );
        }
        this.assertFresh(row, expectedUpdatedAt);
        const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
        if (project.status === 'COMPLETED') {
          throw apiError(
            HttpStatus.CONFLICT,
            ESTIMATE_ERROR_CODES.approveRefused,
            'This project is completed, so its budget can no longer change.',
          );
        }
        const { date, found, given, ctx, amount } = await this.approvalContext(tx, row);
        // The rules engine: module permission, the dated limits, one approval per person,
        // and not on a document the approver raised.
        await this.approvals.assertMayApprove(auth, ESTIMATE_SUBJECT, amount, date, ctx, tx);
        const own = this.refusalFor(found.policy, amount, row, ctx, {
          userId: auth.user.id,
          roleKey: auth.role.key,
        });
        if (own) throw refused(own);

        const step = given.length + 1;
        await tx.estimateApproval.create({
          data: {
            estimateId: id,
            round: row.round,
            step,
            userId: auth.user.id,
            userName: auth.user.displayName,
            roleKey: auth.role.key,
            roleName: auth.role.name,
            note: note || null,
          },
        });
        const after = approvalState(found.policy, amount, {
          ...ctx,
          approvals: [...ctx.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
        });
        const code = await this.projectCode(tx, row.projectId);
        if (after.status === 'pending') {
          const saved = await tx.estimate.update({
            where: { id },
            data: { updatedAt: this.stamp(row) },
          });
          await this.audit.record(
            {
              event: 'estimate.approvalgiven',
              area: 'estimates',
              summary: `Gave approval ${step} of ${after.steps.length} for estimate ${estimateVersionLabel(row.version)} of project ${code}`,
              entityType: 'estimate',
              entityId: id,
              entityLabel: label(code, row.version),
              projectId: row.projectId,
              details: { step, of: after.steps.length, note: note || null },
            },
            tx,
          );
          return this.summary(tx, saved);
        }

        // Cost codes may have been switched off since submission: the baseline books only usable ones.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
        const lines = await tx.estimateLine.findMany({
          where: { estimateId: id },
          orderBy: { position: 'asc' },
        });
        const problems = this.problemsOf(lines, await this.codesOf(tx, row.projectId));
        if (problems.length) {
          throw apiError(
            HttpStatus.CONFLICT,
            ESTIMATE_ERROR_CODES.approveRefused,
            'Some lines no longer pass the checks (a cost code may have been switched off). Return it to draft to fix them.',
            problems,
          );
        }
        const current = await tx.estimate.findFirst({
          where: { projectId: row.projectId, status: 'APPROVED' },
        });
        if (current) {
          await tx.estimate.update({ where: { id: current.id }, data: { status: 'SUPERSEDED' } });
        }
        const saved = await tx.estimate.update({
          where: { id },
          data: { status: 'APPROVED', approvedAt: this.clock.now(), updatedAt: this.stamp(row) },
        });
        await this.audit.record(
          {
            event: 'estimate.approved',
            area: 'estimates',
            summary: `Approved estimate ${estimateVersionLabel(row.version)} of project ${code}: the new budget baseline${current ? ` (replaces ${estimateVersionLabel(current.version)})` : ''}`,
            entityType: 'estimate',
            entityId: id,
            entityLabel: label(code, row.version),
            projectId: row.projectId,
            changes: [{ field: 'status', from: 'submitted', to: 'approved' }],
            details: { step, supersedes: current?.id ?? null, note: note || null },
          },
          tx,
        );
        return this.summary(tx, saved);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.stale,
          'Someone else approved this estimate at the same moment. Reload and try again.',
        );
      }
      throw e;
    }
  }

  /** An approver at the current step sends it back to draft, with the reason. */
  async returnToDraft(
    auth: Authenticated,
    id: string,
    req: ReturnEstimateRequest,
  ): Promise<EstimateSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'SUBMITTED') {
        throw apiError(
          HttpStatus.CONFLICT,
          ESTIMATE_ERROR_CODES.approveRefused,
          'Only an estimate waiting for approval can be returned.',
        );
      }
      this.assertFresh(row, req.expectedUpdatedAt);
      const { found, ctx, amount } = await this.approvalContext(tx, row);
      const state = approvalState(found.policy, amount, ctx);
      if (
        !hasGrant(auth.role.grants, 'estimates', 'approve') ||
        state.status !== 'pending' ||
        !state.roleKeys.includes(auth.role.key)
      ) {
        throw refused(APPROVAL_REFUSALS.notYourLevel);
      }
      const saved = await this.backToDraft(tx, row, req.reason);
      const code = await this.projectCode(tx, row.projectId);
      await this.audit.record(
        {
          event: 'estimate.returned',
          area: 'estimates',
          summary: `Returned estimate ${estimateVersionLabel(row.version)} of project ${code} to draft: ${req.reason}`,
          entityType: 'estimate',
          entityId: id,
          entityLabel: label(code, row.version),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'submitted', to: 'draft' }],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  // ---- export ---------------------------------------------------------------------------------

  async exportRows(
    auth: Authenticated,
    id: string,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    const row = await this.find(this.prisma, auth, id);
    const code = await this.projectCode(this.prisma, row.projectId);
    const lines = await this.prisma.estimateLine.findMany({
      where: { estimateId: id },
      include: WITH_CODE,
      orderBy: { position: 'asc' },
    });
    const rupee = (p: bigint | null) =>
      p === null ? '' : `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
    await this.audit.record({
      event: 'estimate.exported',
      area: 'estimates',
      summary: `Exported estimate ${estimateVersionLabel(row.version)} of project ${code}`,
      entityType: 'estimate',
      entityId: id,
      entityLabel: label(code, row.version),
      projectId: row.projectId,
      details: { lines: lines.length },
    });
    return {
      name: `estimate-${code}-${estimateVersionLabel(row.version)}`,
      header: [
        'Line',
        'Item no',
        'Description',
        'Cost code',
        'Cost code name',
        'Unit',
        'Quantity',
        'Rate',
        'Amount',
      ],
      rows: lines.map((l) => [
        String(l.position),
        l.itemRef,
        l.description,
        l.costCode?.code ?? null,
        l.costCode?.name ?? null,
        l.unit,
        qtyOf(l.quantity),
        rupee(l.ratePaise),
        rupee(l.amountPaise),
      ]),
    };
  }

  /** Line amounts per cost code of an estimate (budget baseline and comparisons). */
  async amountsOf(db: Db, estimateId: string): Promise<Map<string, Paise>> {
    const lines = await db.estimateLine.findMany({
      where: { estimateId },
      select: { costCodeId: true, amountPaise: true },
    });
    return amountsByCostCode(
      lines.map((l) => ({ costCodeId: l.costCodeId, amount: l.amountPaise as Paise | null })),
    );
  }
}
