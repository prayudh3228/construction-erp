import { HttpStatus, Injectable } from '@nestjs/common';
import {
  budgetTree,
  type BudgetSummaryRow,
  type BudgetView,
  estimateVersionLabel,
  type Paise,
  ZERO,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { apiError } from '../common/api-error';
import { type Tx, UUID } from '../common/db';
import { PrismaService } from '../prisma/prisma.service';
import { EstimatesService, estimateNotFound } from './estimates.service';

/**
 * Budget baseline (Phase 8): the project's approved estimate added up by cost code, with the
 * cost-code headings rolled up, an optional comparison with an earlier baseline, the all-projects
 * summary and CSV export. Later phases (indent budget check, consumption vs budget) read
 * `baselineByCostCode`.
 */
@Injectable()
export class BudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly estimates: EstimatesService,
  ) {}

  /**
   * The current baseline per cost code (paise) and the approved estimate it comes from; an empty
   * map and null when the project has no approved estimate. No access check: callers check.
   */
  async baselineByCostCode(
    projectId: string,
    db: Tx | PrismaService = this.prisma,
  ): Promise<{ estimateId: string | null; amounts: Map<string, Paise> }> {
    const current = await db.estimate.findFirst({ where: { projectId, status: 'APPROVED' } });
    if (!current) return { estimateId: null, amounts: new Map() };
    return { estimateId: current.id, amounts: await this.estimates.amountsOf(db, current.id) };
  }

  async view(auth: Authenticated, projectId: string, compareTo?: string): Promise<BudgetView> {
    await this.access.assertVisible(auth, projectId);
    const all = await this.prisma.estimate.findMany({
      where: { projectId },
      orderBy: { version: 'desc' },
    });
    const baseline = all.find((e) => e.status === 'APPROVED') ?? null;
    const history = all.filter((e) => e.status === 'APPROVED' || e.status === 'SUPERSEDED');
    const pending = all.find((e) => e.status === 'DRAFT' || e.status === 'SUBMITTED') ?? null;
    let compare = null;
    if (compareTo !== undefined) {
      compare = history.find((e) => e.id === compareTo) ?? null;
      if (!compare || !UUID.test(compareTo)) {
        throw apiError(
          HttpStatus.NOT_FOUND,
          'ESTIMATE_NOT_FOUND',
          'Compare with an approved or superseded version of this project.',
        );
      }
    }
    const codes = await this.prisma.costCode.findMany({
      where: { OR: [{ projectId: null }, { projectId }] },
      select: { id: true, code: true, name: true, parentId: true, active: true },
    });
    const amounts = baseline ? await this.estimates.amountsOf(this.prisma, baseline.id) : new Map();
    const compareAmounts = compare
      ? await this.estimates.amountsOf(this.prisma, compare.id)
      : undefined;
    const rows = budgetTree(codes, amounts, compareAmounts);
    const summary = (e: (typeof all)[number]) => this.estimates.summary(this.prisma, e);
    return {
      projectId,
      baseline: baseline ? await summary(baseline) : null,
      compareTo: compare ? await summary(compare) : null,
      total: (baseline?.totalPaise ?? ZERO).toString(),
      compareTotal: compare ? compare.totalPaise.toString() : null,
      rows: rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: r.code,
        name: r.name,
        level: r.level,
        heading: r.heading,
        own: r.own.toString(),
        amount: r.amount.toString(),
        compareAmount: r.compareAmount === null ? null : r.compareAmount.toString(),
        change: r.change === null ? null : r.change.toString(),
      })),
      history: await Promise.all(history.map(summary)),
      pending: pending ? await summary(pending) : null,
    };
  }

  /** Planning > All projects: each visible project's baseline and the version in progress. */
  async summary(auth: Authenticated): Promise<BudgetSummaryRow[]> {
    const projects = await this.prisma.project.findMany({
      where: this.access.projectWhere(auth),
      orderBy: { code: 'asc' },
      include: {
        estimates: { where: { status: { in: ['DRAFT', 'SUBMITTED', 'APPROVED'] } } },
      },
    });
    return projects.map((p) => {
      const base = p.estimates.find((e) => e.status === 'APPROVED');
      const open = p.estimates.find((e) => e.status !== 'APPROVED');
      return {
        projectId: p.id,
        code: p.code,
        name: p.name,
        type: p.type === 'DEVELOPMENT' ? ('development' as const) : ('contract' as const),
        status: p.status.toLowerCase() as BudgetSummaryRow['status'],
        baselineVersion: base?.version ?? null,
        baselineTotal: base ? base.totalPaise.toString() : null,
        approvedAt: base?.approvedAt?.toISOString() ?? null,
        pendingVersion: open?.version ?? null,
        pendingStatus: open ? (open.status === 'DRAFT' ? 'draft' : 'submitted') : null,
        pendingTotal: open ? open.totalPaise.toString() : null,
      };
    });
  }

  async exportRows(
    auth: Authenticated,
    projectId: string,
  ): Promise<{ name: string; header: string[]; rows: (string | null)[][] }> {
    const view = await this.view(auth, projectId);
    if (!view.baseline) throw estimateNotFound();
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    const rupee = (v: string) => {
      const p = BigInt(v);
      const m = p < 0n ? -p : p;
      return `${p < 0n ? '-' : ''}${m / 100n}.${(m % 100n).toString().padStart(2, '0')}`;
    };
    await this.audit.record({
      event: 'budget.exported',
      area: 'estimates',
      summary: `Exported the budget of project ${project.code} (estimate ${estimateVersionLabel(view.baseline.version)})`,
      entityType: 'estimate',
      entityId: view.baseline.id,
      entityLabel: `${project.code} budget`,
      projectId,
      details: { rows: view.rows.length },
    });
    return {
      name: `budget-${project.code}-${estimateVersionLabel(view.baseline.version)}`,
      header: ['Cost code', 'Name', 'Level', 'Heading', 'Budget'],
      rows: view.rows.map((r) => [
        r.code,
        r.name,
        String(r.level),
        r.heading ? 'Yes' : 'No',
        rupee(r.amount),
      ]),
    };
  }
}
