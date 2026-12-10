import { HttpStatus, Injectable } from '@nestjs/common';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NumberingService } from '../settings/numbering.service';
import { type LabourStatementInput } from '@erp/shared';
type LabourRow = Prisma.LabourStatementGetPayload<object> & {
  project?: { code: string; name: string };
  contractor?: { legalName: string; tallyName: string | null };
};
@Injectable()
export class LabourService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
  ) {}
  private where(a: Authenticated): Prisma.LabourStatementWhereInput {
    return a.role.allProjects ? {} : { project: { assignments: { some: { userId: a.user.id } } } };
  }
  private view(r: LabourRow) {
    return {
      ...r,
      grossPaise: r.grossPaise.toString(),
      deductionPaise: r.deductionPaise.toString(),
      netPaise: r.netPaise.toString(),
    };
  }
  async list(a: Authenticated) {
    return (
      await this.prisma.labourStatement.findMany({
        where: this.where(a),
        include: {
          project: { select: { code: true, name: true } },
          contractor: { select: { legalName: true, tallyName: true } },
        },
        orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
        take: 1000,
      })
    ).map((r) => this.view(r));
  }
  async options(a: Authenticated) {
    return {
      projects: await this.prisma.project.findMany({
        where: this.projects.projectWhere(a),
        select: { id: true, code: true, name: true },
        orderBy: { code: 'asc' },
      }),
      contractors: await this.prisma.party.findMany({
        where: { isCreditor: true, active: true, mergedIntoId: null },
        select: { id: true, legalName: true, tallyName: true },
        orderBy: { legalName: 'asc' },
        take: 1000,
      }),
    };
  }
  async create(a: Authenticated, input: LabourStatementInput) {
    const project = await this.projects.assertVisible(a, input.projectId);
    void project;
    const vendor = await this.prisma.party.findFirst({
      where: { id: input.contractorId, isCreditor: true, active: true, mergedIntoId: null },
    });
    if (!vendor)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'CONTRACTOR_NOT_FOUND',
        'Contractor not found or inactive',
      );
    const totalWorkers = input.lines.reduce((n, l) => n + l.workerDays, 0);
    const gross = input.lines.reduce(
      (n, l) => n + BigInt(l.workerDays) * BigInt(l.ratePerDayPaise),
      0n,
    );
    const deduction = BigInt(input.deductionPaise);
    if (deduction > gross)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'DEDUCTION_EXCEEDS_GROSS',
        'Deductions cannot exceed gross labour amount',
      );
    return this.prisma.$transaction(async (tx) => {
      const number = await this.numbering.next(tx, 'work_order', { date: `${input.period}-01` });
      const row = await tx.labourStatement.create({
        data: {
          number,
          projectId: input.projectId,
          contractorId: input.contractorId,
          period: input.period,
          workerDays: totalWorkers,
          grossPaise: gross,
          deductionPaise: deduction,
          netPaise: gross - deduction,
          lines: input.lines as unknown as Prisma.InputJsonValue,
          note: input.note,
          createdById: a.user.id,
          createdByName: a.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'labour.statement_created',
          area: 'labour_contractors',
          actor: a,
          entityType: 'labour_statement',
          entityId: row.id,
          entityLabel: number,
          summary: `Recorded labour statement ${number}`,
          details: {
            period: input.period,
            workerDays: totalWorkers,
            grossPaise: gross.toString(),
            netPaise: (gross - deduction).toString(),
          },
        },
        tx,
      );
      return this.view(row);
    });
  }
  async action(
    a: Authenticated,
    id: string,
    req: { expectedUpdatedAt: string; note?: string },
    action: 'submit' | 'approve' | 'paid',
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM labour_statements WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.labourStatement.findFirst({ where: { id, ...this.where(a) } });
      if (!row) throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Labour statement not found');
      if (row.updatedAt.toISOString() !== req.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Statement changed; refresh and try again');
      if (
        (action === 'submit' && row.status !== 'DRAFT') ||
        (action === 'approve' && (row.status !== 'SUBMITTED' || row.submittedById === a.user.id)) ||
        (action === 'paid' && row.status !== 'APPROVED')
      )
        throw apiError(HttpStatus.CONFLICT, 'INVALID_STATE', 'Statement cannot take this action');
      const status = action === 'submit' ? 'SUBMITTED' : action === 'approve' ? 'APPROVED' : 'PAID';
      const data: Prisma.LabourStatementUpdateInput = {
        status,
        ...(action === 'submit'
          ? { submittedById: a.user.id, submittedByName: a.user.displayName }
          : action === 'approve'
            ? { approvedById: a.user.id, approvedByName: a.user.displayName }
            : { paidById: a.user.id, paidByName: a.user.displayName }),
      };
      const updated = await tx.labourStatement.update({ where: { id }, data });
      const event =
        action === 'submit'
          ? 'labour.statement_submitted'
          : action === 'approve'
            ? 'labour.statement_approved'
            : 'labour.statement_paid';
      await this.audit.record(
        {
          event,
          area: 'labour_contractors',
          actor: a,
          entityType: 'labour_statement',
          entityId: id,
          entityLabel: row.number,
          summary: `${action === 'paid' ? 'Recorded payment for' : action === 'approve' ? 'Approved' : 'Submitted'} labour statement ${row.number}`,
          details: { from: row.status, to: status, note: req.note },
        },
        tx,
      );
      return this.view(updated);
    });
  }
}
