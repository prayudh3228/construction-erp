import { HttpStatus, Injectable } from '@nestjs/common';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type SiteReportValues } from '@erp/shared';
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
@Injectable()
export class SiteReportsService {
  constructor(
    private readonly db: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}
  private where(a: Authenticated): Prisma.SiteReportWhereInput {
    return a.role.allProjects ? {} : { project: { assignments: { some: { userId: a.user.id } } } };
  }
  async list(a: Authenticated, projectId?: string) {
    return this.db.siteReport.findMany({
      where: { ...this.where(a), ...(projectId ? { projectId } : {}) },
      include: { project: { select: { code: true, name: true } } },
      orderBy: [{ reportDate: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
  }
  async create(
    a: Authenticated,
    v: {
      projectId: string;
      reportDate: string;
      weather?: string;
      workforceCount: number;
      workCompleted: string;
      delays: string[];
      safetyIssues: string[];
      tomorrowPlan?: string;
      measurements: Array<{ item: string; quantity: string; unit: string }>;
      note?: string;
    },
  ) {
    const project = await this.projects.assertVisible(a, v.projectId);
    return this.db.$transaction(async (tx) => {
      const row = await tx.siteReport.create({
        data: {
          ...v,
          reportDate: day(v.reportDate),
          delays: v.delays as unknown as Prisma.InputJsonValue,
          safetyIssues: v.safetyIssues as unknown as Prisma.InputJsonValue,
          measurements: v.measurements as unknown as Prisma.InputJsonValue,
          createdById: a.user.id,
          createdByName: a.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'site_report.created',
          area: 'site_reports',
          actor: a,
          entityType: 'site_report',
          entityId: row.id,
          entityLabel: project.code,
          summary: `Created a site report for ${project.code}`,
          details: { reportDate: v.reportDate, workforceCount: v.workforceCount },
        },
        tx,
      );
      return row;
    });
  }
  async update(
    a: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    v: Omit<SiteReportValues, 'projectId' | 'reportDate'>,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_reports WHERE id=${id}::uuid FOR UPDATE`;
      const old = await tx.siteReport.findFirst({ where: { id, ...this.where(a) } });
      if (!old) throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Site report not found');
      if (old.status !== 'DRAFT')
        throw apiError(HttpStatus.CONFLICT, 'INVALID_STATE', 'Only drafts can be edited');
      if (old.updatedAt.toISOString() !== expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Site report changed; refresh');
      const row = await tx.siteReport.update({
        where: { id },
        data: {
          weather: v.weather,
          workforceCount: v.workforceCount,
          workCompleted: v.workCompleted,
          delays: v.delays as Prisma.InputJsonValue,
          safetyIssues: v.safetyIssues as Prisma.InputJsonValue,
          tomorrowPlan: v.tomorrowPlan,
          measurements: v.measurements as Prisma.InputJsonValue,
          note: v.note,
        },
      });
      await this.audit.record(
        {
          event: 'site_report.updated',
          area: 'site_reports',
          actor: a,
          entityType: 'site_report',
          entityId: id,
          summary: 'Changed a draft site report',
        },
        tx,
      );
      return row;
    });
  }
  async action(
    a: Authenticated,
    id: string,
    req: { expectedUpdatedAt: string; note?: string },
    action: 'submit' | 'approve',
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_reports WHERE id=${id}::uuid FOR UPDATE`;
      const r = await tx.siteReport.findFirst({ where: { id, ...this.where(a) } });
      if (!r) throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Site report not found');
      if (r.updatedAt.toISOString() !== req.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Site report changed');
      if (
        (action === 'submit' && r.status !== 'DRAFT') ||
        (action === 'approve' && (r.status !== 'SUBMITTED' || r.submittedById === a.user.id))
      )
        throw apiError(HttpStatus.CONFLICT, 'INVALID_STATE', 'Site report cannot take this action');
      const status = action === 'submit' ? 'SUBMITTED' : 'APPROVED';
      const data: Prisma.SiteReportUpdateInput = {
        status,
        ...(action === 'submit'
          ? { submittedById: a.user.id, submittedByName: a.user.displayName }
          : { approvedById: a.user.id, approvedByName: a.user.displayName }),
      };
      const row = await tx.siteReport.update({ where: { id }, data });
      await this.audit.record(
        {
          event: action === 'submit' ? 'site_report.submitted' : 'site_report.approved',
          area: 'site_reports',
          actor: a,
          entityType: 'site_report',
          entityId: id,
          summary: `${action === 'submit' ? 'Submitted' : 'Approved'} a site progress report`,
          details: { note: req.note },
        },
        tx,
      );
      return row;
    });
  }
}
