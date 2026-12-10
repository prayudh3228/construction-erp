import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AddIndentLinesRequest,
  APPROVAL_REFUSALS,
  approvalRefusal,
  approvalRoute,
  approvalState,
  type CreateIndentRequest,
  describeCostCodes,
  type GivenApproval,
  hasGrant,
  INDENT_AMOUNT_MAX_PAISE,
  INDENT_ERROR_CODES,
  INDENT_MAX_LINES,
  INDENT_REQUIRED_BY_MAX_DAYS,
  type IndentApprovalView,
  indentAmountsByCode,
  type IndentBudgetCheck,
  indentBudgetCheck,
  type IndentBudgetView,
  type IndentDetail,
  indentLineAmount,
  type IndentLineChangeResult,
  type IndentLineInput,
  type IndentLineView,
  type IndentListQuery,
  type IndentPriority,
  type IndentReasonRequest,
  indentRouteAmount,
  type IndentStatus,
  indentSubmitProblems,
  type IndentSummary,
  type IsoDate,
  addDays,
  normalizeUnit,
  type OverBudgetRule,
  type Paise,
  quantityText,
  quantityUnits,
  type SubmitIndentRequest,
  toIsoDateInIndia,
  type UpdateIndentLineRequest,
  type UpdateIndentRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import { BudgetService } from '../estimates/budget.service';
import {
  type Indent,
  type IndentApproval,
  type IndentLine,
  Prisma,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { COST_CODE_LOCK } from '../projects/cost-codes.service';
import { ApprovalRulesService } from '../settings/approval-rules.service';
import { NumberingService } from '../settings/numbering.service';
import { committedByCode, liveOrdersOfIndent, orderedByIndentLine } from './commitments';
import { purchaseSettingsOf } from './purchase-settings.service';

type Db = Tx | PrismaService;
type LineRow = IndentLine & { costCode?: { code: string; name: string } | null };
type Row = Indent & {
  project: { code: string; name: string };
  block: { name: string } | null;
  _count?: { lines: number };
};

export const INDENT_SUBJECT = 'indent';

const STATUS: Record<Indent['status'], IndentStatus> = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};
const STATUS_DB: Record<IndentStatus, Indent['status']> = {
  draft: 'DRAFT',
  submitted: 'SUBMITTED',
  approved: 'APPROVED',
  rejected: 'REJECTED',
  cancelled: 'CANCELLED',
};
const PRIORITY: Record<Indent['priority'], IndentPriority> = { NORMAL: 'normal', URGENT: 'urgent' };
const PRIORITY_DB: Record<IndentPriority, Indent['priority']> = {
  normal: 'NORMAL',
  urgent: 'URGENT',
};

const qtyOf = (d: Prisma.Decimal): string => d.toFixed(3);
const isoOf = (d: Date): IsoDate => d.toISOString().slice(0, 10);
const dateOf = (iso: IsoDate) => new Date(`${iso}T00:00:00.000Z`);
const WITH_HEAD = {
  project: { select: { code: true, name: true } },
  block: { select: { name: true } },
} as const;
const WITH_CODE = { costCode: { select: { code: true, name: true } } } as const;

export function indentNotFound() {
  return apiError(HttpStatus.NOT_FOUND, INDENT_ERROR_CODES.notFound, 'There is no such indent.');
}

function lineNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    INDENT_ERROR_CODES.lineNotFound,
    'There is no such line in this indent.',
  );
}

function locked(status: Indent['status']) {
  const why: Record<Indent['status'], string> = {
    DRAFT: '',
    SUBMITTED:
      'This indent is waiting for approval, so it cannot change. Withdraw it first to edit it.',
    APPROVED: 'This indent is approved, so it cannot change.',
    REJECTED: 'This indent was rejected, so it cannot change.',
    CANCELLED: 'This indent was cancelled, so it cannot change.',
  };
  return apiError(HttpStatus.CONFLICT, INDENT_ERROR_CODES.locked, why[status]);
}

function notYours(message = 'Only the person who raised this indent, or Purchase, can change it.') {
  return apiError(HttpStatus.FORBIDDEN, INDENT_ERROR_CODES.notYours, message);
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

function toLineView(r: LineRow, ordered = '0.000'): IndentLineView {
  return {
    id: r.id,
    position: r.position,
    description: r.description,
    unit: r.unit,
    quantity: qtyOf(r.quantity),
    rate: r.ratePaise === null ? null : r.ratePaise.toString(),
    amount: r.amountPaise === null ? null : r.amountPaise.toString(),
    costCodeId: r.costCodeId,
    costCode: r.costCode?.code ?? null,
    costCodeName: r.costCode?.name ?? null,
    remarks: r.remarks,
    ordered,
  };
}

/** The budget check as stored with a submission: paise as strings. */
interface StoredBudgetCheck {
  hasBaseline: boolean;
  overBudget: boolean;
  rows: {
    costCodeId: string;
    code: string | null;
    name: string | null;
    budget: string;
    committed: string;
    thisIndent: string;
    remaining: string;
    status: 'within' | 'over' | 'no_budget';
  }[];
}

/**
 * Indents (Phase 10): material requests per project, edited as drafts by whoever raised them
 * (or Purchase, with `indents` edit), checked against the budget baseline, numbered and
 * submitted for approval under the dated approval limits for indents, then approved, returned,
 * rejected or (later) cancelled. Database triggers keep submitted and decided indents still.
 */
@Injectable()
export class IndentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalRulesService,
    private readonly numbering: NumberingService,
    private readonly budgets: BudgetService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private label(row: Pick<Row, 'number' | 'project'>): string {
    return row.number ?? `Draft indent of project ${row.project.code}`;
  }

  private async summary(db: Db, row: Row): Promise<IndentSummary> {
    const lineCount =
      row._count?.lines ?? (await db.indentLine.count({ where: { indentId: row.id } }));
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      projectName: row.project.name,
      number: row.number,
      status: STATUS[row.status],
      priority: PRIORITY[row.priority],
      requiredBy: isoOf(row.requiredBy),
      purpose: row.purpose,
      blockId: row.blockId,
      blockName: row.block?.name ?? null,
      total: row.totalPaise.toString(),
      lineCount,
      overBudget: row.overBudget,
      indentDate: row.indentDate ? isoOf(row.indentDate) : null,
      createdById: row.createdById,
      createdByName: row.createdByName,
      createdAt: row.createdAt.toISOString(),
      submittedByName: row.submittedByName,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      closedByName: row.closedByName,
      closedAt: row.closedAt?.toISOString() ?? null,
      reason: row.reason,
      nextRoleNames: [],
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /**
   * The indent if its project is visible to this user, else 404. With lock, the project row and
   * then the indent row are locked (always in that order), which also keeps two budget checks of
   * one project from running side by side.
   */
  private async find(db: Db, auth: Authenticated, id: string, lock = false): Promise<Row> {
    if (!UUID.test(id)) throw indentNotFound();
    const seen = await db.indent.findUnique({ where: { id }, select: { projectId: true } });
    if (!seen || !(await this.access.canSee(auth, seen.projectId))) throw indentNotFound();
    if (lock) {
      await (db as Tx)
        .$queryRaw`SELECT id FROM projects WHERE id = ${seen.projectId}::uuid FOR NO KEY UPDATE`;
      await (db as Tx).$queryRaw`SELECT id FROM indents WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const row = await db.indent.findUnique({ where: { id }, include: WITH_HEAD });
    if (!row) throw indentNotFound();
    return row;
  }

  private assertFresh(row: Indent, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        INDENT_ERROR_CODES.stale,
        'Someone else changed this indent after you opened it. Reload and try again.',
      );
    }
  }

  /** Whoever raised it, or someone holding `indents` edit (Purchase). */
  private mayWork(auth: Authenticated, row: Indent): boolean {
    return row.createdById === auth.user.id || hasGrant(auth.role.grants, 'indents', 'edit');
  }

  /** A draft this person may work on, locked and as read, ready to change. */
  private async lockDraft(
    tx: Tx,
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<Row> {
    const row = await this.find(tx, auth, id, true);
    if (!this.mayWork(auth, row)) throw notYours();
    if (row.status !== 'DRAFT') throw locked(row.status);
    this.assertFresh(row, expectedUpdatedAt);
    return row;
  }

  /** The next updatedAt: now, but always later than the last one, so a stale read is caught. */
  private stamp(row: Indent): Date {
    const now = this.clock.now();
    return now.getTime() > row.updatedAt.getTime() ? now : new Date(row.updatedAt.getTime() + 1);
  }

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  /** The project's cost codes: id -> code, name and whether it can be booked to. */
  private async codesOf(db: Db, projectId: string) {
    const rows = await db.costCode.findMany({
      where: { OR: [{ projectId: null }, { projectId }] },
    });
    return new Map(describeCostCodes(rows).map((c) => [c.id, c]));
  }

  private codeProblem(
    codes: Map<string, { usable: boolean }>,
    costCodeId: string,
    field: string,
  ): string | null {
    const c = codes.get(costCodeId);
    if (!c) return `${field}: There is no such cost code in this project.`;
    if (!c.usable) {
      return `${field}: This cost code is a heading or switched off; use a code under it.`;
    }
    return null;
  }

  /** Recount the total and move updatedAt on; answers the saved row. */
  private async touch(tx: Tx, id: string): Promise<Row> {
    const row = await tx.indent.findUniqueOrThrow({ where: { id } });
    const agg = await tx.indentLine.aggregate({
      where: { indentId: id },
      _sum: { amountPaise: true },
    });
    return tx.indent.update({
      where: { id },
      data: { totalPaise: agg._sum.amountPaise ?? 0n, updatedAt: this.stamp(row) },
      include: WITH_HEAD,
    });
  }

  /** Project open for new indents: planned or active (not on hold, not completed). */
  private assertProjectOpen(status: string, code: string): void {
    if (status === 'ON_HOLD' || status === 'COMPLETED') {
      throw apiError(
        HttpStatus.CONFLICT,
        INDENT_ERROR_CODES.createRefused,
        `Project ${code} is ${status === 'ON_HOLD' ? 'on hold' : 'completed'}, so it takes no new indents.`,
      );
    }
  }

  private requiredByProblem(requiredBy: IsoDate): string | null {
    const today = this.today();
    if (requiredBy < today) return 'requiredBy: Choose today or a later date.';
    if (requiredBy > addDays(today, INDENT_REQUIRED_BY_MAX_DAYS)) {
      return 'requiredBy: Choose a date within two years.';
    }
    return null;
  }

  private async blockProblem(db: Db, projectId: string, blockId: string): Promise<string | null> {
    const block = await db.projectBlock.findFirst({ where: { id: blockId, projectId } });
    if (!block) return 'blockId: There is no such block in this project.';
    if (!block.active) return 'blockId: This block is switched off.';
    return null;
  }

  /** Line rows to insert (normalised unit, three-decimal quantity, amount), or problems. */
  private lineData(
    codes: Map<string, { usable: boolean }>,
    lines: readonly IndentLineInput[],
    startAt: number,
    problems: string[],
  ) {
    return lines.map((l, i) => {
      const field = `lines.${i}`;
      if (l.costCodeId) {
        const p = this.codeProblem(codes, l.costCodeId, `${field}.costCodeId`);
        if (p) problems.push(p);
      }
      const quantity = quantityText(quantityUnits(l.quantity).units);
      const rate = l.rate === null ? null : (BigInt(l.rate) as Paise);
      const amount = rate === null ? null : indentLineAmount(quantity, rate);
      if (amount !== null && amount > INDENT_AMOUNT_MAX_PAISE) {
        problems.push(`${field}.quantity: Quantity times rate is too large for one line.`);
      }
      return {
        position: startAt + i + 1,
        description: l.description,
        unit: normalizeUnit(l.unit),
        quantity: new Prisma.Decimal(quantity),
        ratePaise: rate,
        amountPaise: amount,
        costCodeId: l.costCodeId,
        remarks: l.remarks ?? null,
      };
    });
  }

  // ---- budget -------------------------------------------------------------------------------

  /** The live budget check of an indent's lines against the baseline and other live indents. */
  private async budgetCheck(db: Db, row: Indent, lines: IndentLine[]): Promise<IndentBudgetCheck> {
    const mine = indentAmountsByCode(
      lines.map((l) => ({ costCodeId: l.costCodeId, amount: l.amountPaise as Paise | null })),
    );
    const { estimateId, amounts } = await this.budgets.baselineByCostCode(row.projectId, db);
    // Phase 12: other live indents commit only what is not yet ordered; live POs commit their
    // taxable amounts (see commitments.ts).
    const committed = await committedByCode(db, row.projectId, [...mine.keys()], {
      indentId: row.id,
    });
    return indentBudgetCheck(mine, amounts, committed, estimateId !== null);
  }

  private async storeCheck(db: Db, check: IndentBudgetCheck): Promise<StoredBudgetCheck> {
    const codes = await db.costCode.findMany({
      where: { id: { in: check.rows.map((r) => r.costCodeId) } },
      select: { id: true, code: true, name: true },
    });
    const byId = new Map(codes.map((c) => [c.id, c]));
    return {
      hasBaseline: check.hasBaseline,
      overBudget: check.overBudget,
      rows: check.rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: byId.get(r.costCodeId)?.code ?? null,
        name: byId.get(r.costCodeId)?.name ?? null,
        budget: r.budget.toString(),
        committed: r.committed.toString(),
        thisIndent: r.thisIndent.toString(),
        remaining: r.remaining.toString(),
        status: r.status,
      })),
    };
  }

  /** Budget amounts only for those who may read budgets (estimates view); statuses for all. */
  private budgetView(auth: Authenticated, stored: StoredBudgetCheck): IndentBudgetView {
    const visible = hasGrant(auth.role.grants, 'estimates', 'view');
    return {
      hasBaseline: stored.hasBaseline,
      overBudget: stored.overBudget,
      amountsVisible: visible,
      rows: stored.rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: r.code,
        name: r.name,
        budget: visible ? r.budget : null,
        committed: visible ? r.committed : null,
        thisIndent: r.thisIndent,
        remaining: visible ? r.remaining : null,
        status: r.status,
      })),
    };
  }

  // ---- read ---------------------------------------------------------------------------------

  async list(auth: Authenticated, q: IndentListQuery): Promise<IndentSummary[]> {
    if (q.projectId) await this.access.assertVisible(auth, q.projectId);
    const rows = await this.prisma.indent.findMany({
      where: {
        project: this.access.projectWhere(auth),
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(q.status ? { status: STATUS_DB[q.status] } : {}),
      },
      include: { ...WITH_HEAD, _count: { select: { lines: true } } },
      orderBy: [{ createdAt: 'desc' }],
      take: 2000,
    });
    const next = await this.nextRolesFor(rows);
    return Promise.all(
      rows.map(async (r) => ({
        ...(await this.summary(this.prisma, r)),
        nextRoleNames: next.get(r.id) ?? [],
      })),
    );
  }

  /** For submitted indents: the role names giving the next approval. */
  private async nextRolesFor(rows: Indent[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const pending = rows.filter((r) => r.status === 'SUBMITTED');
    if (pending.length === 0) return out;
    const given = await this.prisma.indentApproval.findMany({
      where: { indentId: { in: pending.map((r) => r.id) } },
    });
    const policies = new Map<string, Awaited<ReturnType<ApprovalRulesService['policyOn']>>>();
    for (const r of pending) {
      const date = isoOf(r.indentDate!);
      let found = policies.get(date);
      if (!found) {
        try {
          found = await this.approvals.policyOn(INDENT_SUBJECT, date);
        } catch {
          continue;
        }
        policies.set(date, found);
      }
      const names = new Map(found.roleNames);
      const state = approvalState(found.policy, r.routeAmountPaise as Paise, {
        makerUserId: r.submittedById ?? '',
        approvals: given
          .filter((g) => g.indentId === r.id && g.round === r.round)
          .map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
      });
      if (state.status === 'pending') {
        out.set(
          r.id,
          state.roleKeys.map((k) => names.get(k) ?? k),
        );
      }
    }
    return out;
  }

  async get(auth: Authenticated, id: string): Promise<IndentDetail> {
    const row = await this.find(this.prisma, auth, id);
    const lines = await this.prisma.indentLine.findMany({
      where: { indentId: id },
      include: WITH_CODE,
      orderBy: { position: 'asc' },
    });
    const settings = await purchaseSettingsOf(this.prisma);
    const stored = row.budgetCheck as unknown as StoredBudgetCheck | null;
    // Drafts and submitted indents show the budget as it stands now; decided ones as submitted.
    const live =
      row.status === 'DRAFT' || row.status === 'SUBMITTED' || stored === null
        ? await this.storeCheck(this.prisma, await this.budgetCheck(this.prisma, row, lines))
        : stored;
    let submitProblems: string[] = [];
    if (row.status === 'DRAFT') {
      const codes = await this.codesOf(this.prisma, row.projectId);
      submitProblems = this.problemsOf(row, lines, codes);
      if (settings.indentOverBudget === 'block' && live.overBudget && submitProblems.length === 0) {
        submitProblems.push(
          'The indent is over budget, and over-budget indents cannot be submitted (Admin > Settings > Purchase).',
        );
      }
    }
    const approval = await this.approvalView(auth, row);
    const ordered =
      row.status === 'APPROVED' || row.status === 'CANCELLED'
        ? await orderedByIndentLine(
            this.prisma,
            lines.map((l) => l.id),
          )
        : new Map<string, string>();
    const mine = this.mayWork(auth, row);
    const grants = auth.role.grants;
    const isDraft = row.status === 'DRAFT';
    return {
      ...(await this.summary(this.prisma, row)),
      nextRoleNames: approval?.nextRoleNames ?? [],
      lines: lines.map((l) => toLineView(l, ordered.get(l.id))),
      budget: this.budgetView(auth, live),
      budgetAtSubmit: stored ? this.budgetView(auth, stored) : null,
      overBudgetReason: row.overBudgetReason,
      overBudgetRule: settings.indentOverBudget,
      submitProblems,
      approval,
      can: {
        edit: isDraft && mine && hasGrant(grants, 'indents', 'create'),
        submit: isDraft && mine && hasGrant(grants, 'indents', 'create'),
        withdraw:
          row.status === 'SUBMITTED' &&
          hasGrant(grants, 'indents', 'create') &&
          (row.submittedById === auth.user.id || hasGrant(grants, 'indents', 'edit')) &&
          (approval?.given.length ?? 0) === 0,
        delete:
          isDraft &&
          row.number === null &&
          hasGrant(grants, 'indents', 'create') &&
          (row.createdById === auth.user.id || hasGrant(grants, 'indents', 'delete')),
        cancel: this.mayCancel(auth, row),
        export: hasGrant(grants, 'indents', 'export'),
      },
    };
  }

  private problemsOf(
    row: Indent,
    lines: IndentLine[],
    codes: Map<string, { usable: boolean }>,
  ): string[] {
    return indentSubmitProblems(
      {
        lines: lines.map((l) => ({
          position: l.position,
          description: l.description,
          costCodeId: l.costCodeId,
          quantity: qtyOf(l.quantity),
          rate: l.ratePaise as Paise | null,
        })),
        requiredBy: isoOf(row.requiredBy),
        today: this.today(),
      },
      (codeId) => {
        const c = codes.get(codeId);
        return c === undefined ? undefined : c.usable ? 'usable' : 'not_usable';
      },
    );
  }

  /**
   * Cancel: a numbered draft (returned or withdrawn) by whoever may work on it; an approved
   * indent by Purchase (`indents` edit) or an approver (`indents` approve).
   */
  private mayCancel(auth: Authenticated, row: Indent): boolean {
    const g = auth.role.grants;
    if (row.status === 'DRAFT') {
      return row.number !== null && hasGrant(g, 'indents', 'create') && this.mayWork(auth, row);
    }
    if (row.status === 'APPROVED') {
      return hasGrant(g, 'indents', 'edit') || hasGrant(g, 'indents', 'approve');
    }
    return false;
  }

  private async givenIn(db: Db, row: Indent): Promise<IndentApproval[]> {
    return db.indentApproval.findMany({
      where: { indentId: row.id, round: row.round },
      orderBy: { step: 'asc' },
    });
  }

  private async approvalView(auth: Authenticated, row: Indent): Promise<IndentApprovalView | null> {
    if (row.status === 'DRAFT' || !row.indentDate || row.routeAmountPaise === null) return null;
    if (row.status === 'CANCELLED' && row.approvedAt === null) return null;
    const date = isoOf(row.indentDate);
    const given = await this.givenIn(this.prisma, row);
    const amount = row.routeAmountPaise as Paise;
    let found: Awaited<ReturnType<ApprovalRulesService['policyOn']>>;
    try {
      found = await this.approvals.policyOn(INDENT_SUBJECT, date);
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
    const pending = row.status === 'SUBMITTED';
    const state = pending ? approvalState(found.policy, amount, ctx) : null;
    const mayApproveModule = hasGrant(auth.role.grants, 'indents', 'approve');
    const refusal: string | null = !pending
      ? row.status === 'REJECTED'
        ? 'This indent was rejected.'
        : row.status === 'CANCELLED'
          ? 'This indent was cancelled.'
          : APPROVAL_REFUSALS.alreadyApproved
      : !mayApproveModule
        ? APPROVAL_REFUSALS.notYourLevel
        : this.refusalFor(found.policy, amount, row, ctx, {
            userId: auth.user.id,
            roleKey: auth.role.key,
          });
    return {
      amount: row.totalPaise.toString(),
      routeAmount: amount.toString(),
      topApproverForBudget: amount !== row.totalPaise,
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
      mayDecide:
        mayApproveModule &&
        pending &&
        (found.policy.selfApproval || row.createdById !== auth.user.id) &&
        (found.id !== row.approvalPolicyId ||
          (state !== null && state.status === 'pending' && state.roleKeys.includes(auth.role.key))),
      refusal,
    };
  }

  /** The rules engine's answer, plus: whoever raised the indent may not approve it either. */
  private refusalFor(
    policy: Parameters<typeof approvalRefusal>[0],
    amount: Paise,
    row: Indent,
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

  async create(auth: Authenticated, req: CreateIndentRequest): Promise<IndentSummary> {
    const project = await this.access.assertVisible(auth, req.projectId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${req.projectId}::uuid FOR NO KEY UPDATE`;
      const fresh = await tx.project.findUniqueOrThrow({ where: { id: req.projectId } });
      this.assertProjectOpen(fresh.status, fresh.code);
      const problems: string[] = [];
      const dateProblem = this.requiredByProblem(req.requiredBy);
      if (dateProblem) problems.push(dateProblem);
      if (req.blockId) {
        const p = await this.blockProblem(tx, req.projectId, req.blockId);
        if (p) problems.push(p);
      }
      const lines = req.lines ?? [];
      let data: ReturnType<IndentsService['lineData']> = [];
      if (lines.length) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
        data = this.lineData(await this.codesOf(tx, req.projectId), lines, 0, problems);
      }
      if (problems.length) throw invalid(problems);
      const created = await tx.indent.create({
        data: {
          projectId: req.projectId,
          blockId: req.blockId ?? null,
          requiredBy: dateOf(req.requiredBy),
          priority: PRIORITY_DB[req.priority],
          purpose: req.purpose ?? null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: this.clock.now(),
        },
      });
      if (data.length) {
        await tx.indentLine.createMany({ data: data.map((d) => ({ ...d, indentId: created.id })) });
      }
      const saved = await this.touch(tx, created.id);
      await this.audit.record(
        {
          event: 'indent.created',
          area: 'indents',
          summary: `Started an indent for project ${project.code}${data.length ? ` with ${data.length} line${data.length === 1 ? '' : 's'}` : ''}`,
          entityType: 'indent',
          entityId: created.id,
          entityLabel: this.label(saved),
          projectId: req.projectId,
          details: { requiredBy: req.requiredBy, priority: req.priority, lines: data.length },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  async update(auth: Authenticated, id: string, req: UpdateIndentRequest): Promise<IndentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const problems: string[] = [];
      const data: Prisma.IndentUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      if (req.requiredBy !== undefined && req.requiredBy !== isoOf(row.requiredBy)) {
        const p = this.requiredByProblem(req.requiredBy);
        if (p) problems.push(p);
        data.requiredBy = dateOf(req.requiredBy);
        changes.push({ field: 'requiredBy', from: isoOf(row.requiredBy), to: req.requiredBy });
      }
      if (req.blockId !== undefined && req.blockId !== row.blockId) {
        if (req.blockId) {
          const p = await this.blockProblem(tx, row.projectId, req.blockId);
          if (p) problems.push(p);
        }
        data.blockId = req.blockId;
        changes.push({ field: 'block', from: row.blockId, to: req.blockId });
      }
      if (req.priority !== undefined && req.priority !== PRIORITY[row.priority]) {
        data.priority = PRIORITY_DB[req.priority];
        changes.push({ field: 'priority', from: PRIORITY[row.priority], to: req.priority });
      }
      if (req.purpose !== undefined && req.purpose !== row.purpose) {
        data.purpose = req.purpose;
        changes.push({ field: 'purpose', from: row.purpose, to: req.purpose });
      }
      if (problems.length) throw invalid(problems);
      if (changes.length === 0) return this.summary(tx, row);
      const saved = await tx.indent.update({
        where: { id },
        data: { ...data, updatedAt: this.stamp(row) },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'indent.updated',
          area: 'indents',
          summary: `Changed ${this.label(row)}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes,
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  async addLines(
    auth: Authenticated,
    id: string,
    req: AddIndentLinesRequest,
  ): Promise<IndentLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const count = await tx.indentLine.count({ where: { indentId: id } });
      if (count + req.lines.length > INDENT_MAX_LINES) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.tooManyLines,
          `An indent holds at most ${INDENT_MAX_LINES} lines.`,
        );
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const codes = await this.codesOf(tx, row.projectId);
      const last = await tx.indentLine.aggregate({
        where: { indentId: id },
        _max: { position: true },
      });
      const start = last._max.position ?? 0;
      const problems: string[] = [];
      const data = this.lineData(codes, req.lines, start, problems);
      if (problems.length) throw invalid(problems);
      await tx.indentLine.createMany({ data: data.map((d) => ({ ...d, indentId: id })) });
      const saved = await this.touch(tx, id);
      const created = await tx.indentLine.findMany({
        where: { indentId: id, position: { gt: start } },
        include: WITH_CODE,
        orderBy: { position: 'asc' },
      });
      await this.audit.record(
        {
          event: 'indent.updated',
          area: 'indents',
          summary: `Added ${data.length} line${data.length === 1 ? '' : 's'} to ${this.label(row)}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { added: data.length },
        },
        tx,
      );
      return {
        lines: created.map((l) => toLineView(l)),
        indentUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  async updateLine(
    auth: Authenticated,
    id: string,
    lineId: string,
    req: UpdateIndentLineRequest,
  ): Promise<IndentLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      if (!UUID.test(lineId)) throw lineNotFound();
      const line = await tx.indentLine.findFirst({
        where: { id: lineId, indentId: id },
        include: WITH_CODE,
      });
      if (!line) throw lineNotFound();
      const problems: string[] = [];
      const data: Prisma.IndentLineUncheckedUpdateInput = {};
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      const note = (field: string, from: unknown, to: unknown) => {
        if (from !== to) changes.push({ field, from, to });
      };
      if (req.description !== undefined) {
        data.description = req.description;
        note('description', line.description, req.description);
      }
      if (req.unit !== undefined) {
        const unit = normalizeUnit(req.unit);
        data.unit = unit;
        note('unit', line.unit, unit);
      }
      if (req.remarks !== undefined) {
        data.remarks = req.remarks;
        note('remarks', line.remarks, req.remarks);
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
        data.ratePaise = rate;
        note('rate', line.ratePaise?.toString() ?? null, rate?.toString() ?? null);
      }
      if (req.quantity !== undefined || req.rate !== undefined) {
        const amount = rate === null ? null : indentLineAmount(quantity, rate);
        if (amount !== null && amount > INDENT_AMOUNT_MAX_PAISE) {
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
          indentUpdatedAt: row.updatedAt.toISOString(),
          total: row.totalPaise.toString(),
        };
      }
      const savedLine = await tx.indentLine.update({
        where: { id: lineId },
        data,
        include: WITH_CODE,
      });
      const saved = await this.touch(tx, id);
      await this.audit.record(
        {
          event: 'indent.updated',
          area: 'indents',
          summary: `Changed line ${line.position} of ${this.label(row)}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes,
          details: { lineId, position: line.position },
        },
        tx,
      );
      return {
        lines: [toLineView(savedLine)],
        indentUpdatedAt: saved.updatedAt.toISOString(),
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
  ): Promise<IndentLineChangeResult> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, expectedUpdatedAt);
      if (!UUID.test(lineId)) throw lineNotFound();
      const line = await tx.indentLine.findFirst({ where: { id: lineId, indentId: id } });
      if (!line) throw lineNotFound();
      await tx.indentLine.delete({ where: { id: lineId } });
      // Two steps, so the unique (indent, position) never sees two lines on one number.
      await tx.$executeRaw`UPDATE indent_lines SET position = position + 1000000
        WHERE indent_id = ${id}::uuid AND position > ${line.position}`;
      await tx.$executeRaw`UPDATE indent_lines SET position = position - 1000001
        WHERE indent_id = ${id}::uuid AND position > 1000000`;
      const saved = await this.touch(tx, id);
      await this.audit.record(
        {
          event: 'indent.updated',
          area: 'indents',
          summary: `Removed line ${line.position} (${line.description.slice(0, 60)}) from ${this.label(row)}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          details: { lineId, position: line.position },
        },
        tx,
      );
      return {
        lines: [],
        indentUpdatedAt: saved.updatedAt.toISOString(),
        total: saved.totalPaise.toString(),
      };
    });
  }

  /** Delete a draft never submitted (a numbered one is cancelled instead, keeping the number). */
  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.createdById !== auth.user.id && !hasGrant(auth.role.grants, 'indents', 'delete')) {
        throw notYours('Only the person who raised this draft, or Purchase, can delete it.');
      }
      if (row.status !== 'DRAFT') throw locked(row.status);
      if (row.number !== null) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.locked,
          `${row.number} already has its number, so it cannot be deleted. Cancel it instead.`,
        );
      }
      await tx.indent.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'indent.deleted',
          area: 'indents',
          summary: `Deleted a draft indent of project ${row.project.code}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
        },
        tx,
      );
    });
  }

  // ---- approval -----------------------------------------------------------------------------

  async submit(auth: Authenticated, id: string, req: SubmitIndentRequest): Promise<IndentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDraft(tx, auth, id, req.expectedUpdatedAt);
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      this.assertProjectOpen(project.status, project.code);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${COST_CODE_LOCK})`;
      const lines = await tx.indentLine.findMany({
        where: { indentId: id },
        orderBy: { position: 'asc' },
      });
      const problems = this.problemsOf(row, lines, await this.codesOf(tx, row.projectId));
      if (problems.length) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.submitRefused,
          'This indent is not ready to submit.',
          problems,
        );
      }
      const settings = await purchaseSettingsOf(tx);
      const check = await this.budgetCheck(tx, row, lines);
      const rule: OverBudgetRule = settings.indentOverBudget;
      const reason = req.overBudgetReason?.trim() || null;
      if (check.overBudget) {
        if (rule === 'block') {
          throw apiError(
            HttpStatus.CONFLICT,
            INDENT_ERROR_CODES.submitRefused,
            'This indent is over budget, and over-budget indents cannot be submitted.',
          );
        }
        if (!reason) {
          throw apiError(
            HttpStatus.CONFLICT,
            INDENT_ERROR_CODES.submitRefused,
            'This indent is over budget. Say why it is needed.',
            ['overBudgetReason: Say why it is needed.'],
          );
        }
      }
      const date = this.today();
      const policy = await this.approvals.policyOn(INDENT_SUBJECT, date, tx);
      const fresh = await this.touch(tx, id);
      const total = fresh.totalPaise as Paise;
      const routeAmount = indentRouteAmount(policy.policy, total, check.overBudget, rule);
      const number =
        row.number ?? (await this.numbering.next(tx, 'indent', { date, projectId: row.projectId }));
      const stored = await this.storeCheck(tx, check);
      const saved = await tx.indent.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          number,
          round: row.round + 1,
          indentDate: dateOf(date),
          approvalPolicyId: policy.id,
          routeAmountPaise: routeAmount,
          overBudget: check.overBudget,
          overBudgetReason: check.overBudget ? reason : null,
          budgetCheck: stored as unknown as Prisma.InputJsonValue,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          submittedAt: this.clock.now(),
          reason: null,
          updatedAt: this.stamp(fresh),
        },
        include: WITH_HEAD,
      });
      const steps = approvalRoute(policy.policy, routeAmount);
      await this.audit.record(
        {
          event: 'indent.submitted',
          area: 'indents',
          summary: `Submitted indent ${number} of project ${project.code} for approval${check.overBudget ? ' (over budget)' : ''}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: number,
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'draft', to: 'submitted' }],
          details: {
            lines: lines.length,
            total: total.toString(),
            indentDate: date,
            approvalPolicyId: policy.id,
            overBudget: check.overBudget,
            overBudgetRule: rule,
            overBudgetReason: check.overBudget ? reason : null,
            steps: steps.map((s) => s.roleKeys),
          },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  /** Back to draft, by whoever submitted it or Purchase, before anyone has approved it. */
  async withdraw(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<IndentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.submittedById !== auth.user.id && !hasGrant(auth.role.grants, 'indents', 'edit')) {
        throw notYours('Only the person who submitted this indent, or Purchase, can withdraw it.');
      }
      if (row.status !== 'SUBMITTED') {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.locked,
          'Only an indent waiting for approval can be withdrawn.',
        );
      }
      this.assertFresh(row, expectedUpdatedAt);
      if ((await this.givenIn(tx, row)).length > 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.locked,
          'Someone has already approved part of this indent, so it cannot be withdrawn. Ask the next approver to return it.',
        );
      }
      const saved = await this.backToDraft(tx, row, null);
      await this.audit.record(
        {
          event: 'indent.withdrawn',
          area: 'indents',
          summary: `Withdrew indent ${row.number} of project ${row.project.code} from approval`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: 'submitted', to: 'draft' }],
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  private backToDraft(tx: Tx, row: Indent, reason: string | null): Promise<Row> {
    return tx.indent.update({
      where: { id: row.id },
      data: {
        status: 'DRAFT',
        indentDate: null,
        approvalPolicyId: null,
        routeAmountPaise: null,
        overBudget: null,
        overBudgetReason: null,
        budgetCheck: Prisma.DbNull,
        submittedAt: null,
        submittedById: null,
        submittedByName: null,
        reason,
        updatedAt: this.stamp(row),
      },
      include: WITH_HEAD,
    });
  }

  /** The approval context of a submitted indent: policy, route amount and approvals so far. */
  private async approvalContext(tx: Tx, row: Indent) {
    const date = isoOf(row.indentDate!);
    const found = await this.approvals.policyOn(INDENT_SUBJECT, date, tx);
    if (found.id !== row.approvalPolicyId) {
      throw apiError(
        HttpStatus.CONFLICT,
        INDENT_ERROR_CODES.approveRefused,
        'The approval limits for indents changed after this was submitted. An approver can return it to draft so it can be submitted again.',
      );
    }
    const given = await this.givenIn(tx, row);
    const ctx = {
      makerUserId: row.submittedById ?? '',
      approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
    };
    return { date, found, given, ctx, amount: row.routeAmountPaise as Paise };
  }

  private assertSubmitted(row: Indent, verb: string): void {
    if (row.status !== 'SUBMITTED') {
      throw apiError(
        HttpStatus.CONFLICT,
        INDENT_ERROR_CODES.approveRefused,
        row.status === 'DRAFT'
          ? `Only a submitted indent can be ${verb}.`
          : `This indent is already ${STATUS[row.status] === 'approved' ? 'approved' : STATUS[row.status]}.`,
      );
    }
  }

  /** One approval; the last one needed approves the indent. */
  async approve(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<IndentSummary> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await this.find(tx, auth, id, true);
        this.assertSubmitted(row, 'approved');
        this.assertFresh(row, expectedUpdatedAt);
        const { date, found, given, ctx, amount } = await this.approvalContext(tx, row);
        // The rules engine: module permission, the dated limits, one approval per person.
        await this.approvals.assertMayApprove(auth, INDENT_SUBJECT, amount, date, ctx, tx);
        const own = this.refusalFor(found.policy, amount, row, ctx, {
          userId: auth.user.id,
          roleKey: auth.role.key,
        });
        if (own) throw refused(own);
        const step = given.length + 1;
        await tx.indentApproval.create({
          data: {
            indentId: id,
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
        if (after.status === 'pending') {
          const saved = await tx.indent.update({
            where: { id },
            data: { updatedAt: this.stamp(row) },
            include: WITH_HEAD,
          });
          await this.audit.record(
            {
              event: 'indent.approvalgiven',
              area: 'indents',
              summary: `Gave approval ${step} of ${after.steps.length} for indent ${row.number}`,
              entityType: 'indent',
              entityId: id,
              entityLabel: this.label(row),
              projectId: row.projectId,
              details: { step, of: after.steps.length, note: note || null },
            },
            tx,
          );
          return this.summary(tx, saved);
        }
        const saved = await tx.indent.update({
          where: { id },
          data: { status: 'APPROVED', approvedAt: this.clock.now(), updatedAt: this.stamp(row) },
          include: WITH_HEAD,
        });
        await this.audit.record(
          {
            event: 'indent.approved',
            area: 'indents',
            summary: `Approved indent ${row.number} of project ${row.project.code}`,
            entityType: 'indent',
            entityId: id,
            entityLabel: this.label(row),
            projectId: row.projectId,
            changes: [{ field: 'status', from: 'submitted', to: 'approved' }],
            details: { step, note: note || null, overBudget: row.overBudget },
          },
          tx,
        );
        return this.summary(tx, saved);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.stale,
          'Someone else approved this indent at the same moment. Reload and try again.',
        );
      }
      throw e;
    }
  }

  /** An approver at the current step: back to draft (to fix) or rejected (final), with reason. */
  async decide(
    auth: Authenticated,
    id: string,
    req: IndentReasonRequest,
    outcome: 'return' | 'reject',
  ): Promise<IndentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      this.assertSubmitted(row, outcome === 'return' ? 'returned' : 'rejected');
      this.assertFresh(row, req.expectedUpdatedAt);
      const found = await this.approvals.policyOn(INDENT_SUBJECT, isoOf(row.indentDate!), tx);
      if (!hasGrant(auth.role.grants, 'indents', 'approve')) {
        throw refused(APPROVAL_REFUSALS.notYourLevel);
      }
      // When the limits for its date changed after submission the route no longer applies and
      // the indent can only go back: any approver may then return or reject it.
      if (found.id === row.approvalPolicyId) {
        const given = await this.givenIn(tx, row);
        const state = approvalState(found.policy, row.routeAmountPaise as Paise, {
          makerUserId: row.submittedById ?? '',
          approvals: given.map((g) => ({ userId: g.userId, roleKey: g.roleKey })),
        });
        if (state.status !== 'pending' || !state.roleKeys.includes(auth.role.key)) {
          throw refused(APPROVAL_REFUSALS.notYourLevel);
        }
      }
      if (!found.policy.selfApproval && row.createdById === auth.user.id) {
        throw refused(APPROVAL_REFUSALS.ownDocument);
      }
      const saved =
        outcome === 'return'
          ? await this.backToDraft(tx, row, req.reason)
          : await tx.indent.update({
              where: { id },
              data: {
                status: 'REJECTED',
                closedById: auth.user.id,
                closedByName: auth.user.displayName,
                closedAt: this.clock.now(),
                reason: req.reason,
                updatedAt: this.stamp(row),
              },
              include: WITH_HEAD,
            });
      await this.audit.record(
        {
          event: outcome === 'return' ? 'indent.returned' : 'indent.rejected',
          area: 'indents',
          summary: `${outcome === 'return' ? 'Returned' : 'Rejected'} indent ${row.number} of project ${row.project.code}: ${req.reason}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [
            { field: 'status', from: 'submitted', to: outcome === 'return' ? 'draft' : 'rejected' },
          ],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  /** Cancel a numbered draft or an approved indent, with the reason. It stops committing budget. */
  async cancel(auth: Authenticated, id: string, req: IndentReasonRequest): Promise<IndentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, auth, id, true);
      if (row.status !== 'DRAFT' && row.status !== 'APPROVED') {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.locked,
          row.status === 'SUBMITTED'
            ? 'This indent is waiting for approval. Withdraw it, or ask an approver to reject it.'
            : `This indent is already ${STATUS[row.status]}.`,
        );
      }
      if (row.status === 'DRAFT' && row.number === null) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.locked,
          'This draft was never submitted. Delete it instead.',
        );
      }
      if (!this.mayCancel(auth, row)) {
        throw notYours(
          row.status === 'APPROVED'
            ? 'Only Purchase or an approver can cancel an approved indent.'
            : 'Only the person who raised this indent, or Purchase, can cancel it.',
        );
      }
      this.assertFresh(row, req.expectedUpdatedAt);
      // Phase 11: lines on a live RFQ (draft, out for quotes, or awarded) keep the indent.
      const onRfq = await tx.rfqLine.findFirst({
        where: {
          indentLine: { indentId: id },
          OR: [
            { rfq: { status: { in: ['DRAFT', 'SENT'] } } },
            { rfq: { status: 'AWARDED' }, award: { isNot: null } },
          ],
        },
        include: { rfq: { select: { number: true } } },
      });
      if (onRfq) {
        throw apiError(
          HttpStatus.CONFLICT,
          INDENT_ERROR_CODES.locked,
          `Lines of this indent are on ${onRfq.rfq.number ?? 'a draft RFQ'}. Take them off, cancel that RFQ or revoke its award first.`,
        );
      }
      if (row.status === 'APPROVED') {
        const orders = await liveOrdersOfIndent(tx, id);
        if (orders.length) {
          throw apiError(
            HttpStatus.CONFLICT,
            INDENT_ERROR_CODES.locked,
            `Purchase order${orders.length === 1 ? '' : 's'} ${orders.join(', ')} order${orders.length === 1 ? 's' : ''} against this indent. Cancel ${orders.length === 1 ? 'it' : 'them'} first.`,
          );
        }
      }
      const saved = await tx.indent.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          closedById: auth.user.id,
          closedByName: auth.user.displayName,
          closedAt: this.clock.now(),
          reason: req.reason,
          updatedAt: this.stamp(row),
        },
        include: WITH_HEAD,
      });
      await this.audit.record(
        {
          event: 'indent.cancelled',
          area: 'indents',
          summary: `Cancelled indent ${row.number} of project ${row.project.code}: ${req.reason}`,
          entityType: 'indent',
          entityId: id,
          entityLabel: this.label(row),
          projectId: row.projectId,
          changes: [{ field: 'status', from: STATUS[row.status], to: 'cancelled' }],
          details: { reason: req.reason },
        },
        tx,
      );
      return this.summary(tx, saved);
    });
  }

  // ---- export ---------------------------------------------------------------------------------

  /** Every line of the indents in the list (same filters), one row per line. */
  async exportRows(
    auth: Authenticated,
    q: IndentListQuery,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    let projectCode: string | null = null;
    if (q.projectId) projectCode = (await this.access.assertVisible(auth, q.projectId)).code;
    const indents = await this.prisma.indent.findMany({
      where: {
        project: this.access.projectWhere(auth),
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(q.status ? { status: STATUS_DB[q.status] } : {}),
      },
      include: {
        ...WITH_HEAD,
        lines: { include: WITH_CODE, orderBy: { position: 'asc' } },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 2000,
    });
    const rupee = (p: bigint | null) =>
      p === null ? '' : `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
    const rows: (string | null)[][] = [];
    for (const i of indents) {
      for (const l of i.lines) {
        rows.push([
          i.number ?? 'Draft',
          i.project.code,
          i.block?.name ?? null,
          STATUS[i.status],
          PRIORITY[i.priority],
          isoOf(i.requiredBy),
          i.createdByName,
          String(l.position),
          l.description,
          l.costCode?.code ?? null,
          l.unit,
          qtyOf(l.quantity),
          rupee(l.ratePaise),
          rupee(l.amountPaise),
          l.remarks,
        ]);
      }
    }
    await this.audit.record({
      event: 'indent.exported',
      area: 'indents',
      summary: `Exported ${indents.length} indent${indents.length === 1 ? '' : 's'}${projectCode ? ` of project ${projectCode}` : ''}`,
      entityType: 'indent',
      entityLabel: projectCode ? `Indents of ${projectCode}` : 'Indents',
      ...(q.projectId ? { projectId: q.projectId } : {}),
      details: { indents: indents.length, lines: rows.length, status: q.status ?? null },
    });
    return {
      name: `indents${projectCode ? `-${projectCode}` : ''}`,
      header: [
        'Indent no',
        'Project',
        'Block',
        'Status',
        'Priority',
        'Required by',
        'Raised by',
        'Line',
        'Material',
        'Cost code',
        'Unit',
        'Quantity',
        'Estimated rate',
        'Amount',
        'Remarks',
      ],
      rows,
    };
  }
}
