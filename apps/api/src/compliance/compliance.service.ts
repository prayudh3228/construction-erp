import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ComplianceArea,
  type ComplianceRecordInput,
  type ComplianceStatus,
  hasGrant,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ComplianceService {
  constructor(
    private readonly db: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}
  private where(a: Authenticated): Prisma.ComplianceRecordWhereInput {
    return a.role.allProjects ? {} : { project: { assignments: { some: { userId: a.user.id } } } };
  }
  private present(r: {
    id: string;
    projectId: string;
    project: { code: string };
    area: string;
    category: string;
    title: string;
    description: string;
    dueDate: Date | null;
    status: string;
    createdByName: string;
    updatedAt: Date;
  }) {
    return {
      ...r,
      area: r.area.toLowerCase(),
      status: r.status.toLowerCase(),
      dueDate: r.dueDate?.toISOString().slice(0, 10) ?? null,
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async list(a: Authenticated, f: { area?: ComplianceArea; projectId?: string }) {
    const rows = await this.db.complianceRecord.findMany({
      where: {
        ...this.where(a),
        ...(f.area ? { area: f.area.toUpperCase() } : {}),
        ...(f.projectId ? { projectId: f.projectId } : {}),
      },
      include: { project: { select: { code: true } } },
      orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }],
      take: 1000,
    });
    return rows.map((r) => this.present(r));
  }
  async create(a: Authenticated, v: ComplianceRecordInput) {
    const p = await this.projects.assertVisible(a, v.projectId);
    const row = await this.db.$transaction(async (tx) => {
      const r = await tx.complianceRecord.create({
        data: {
          projectId: p.id,
          area: v.area.toUpperCase(),
          category: v.category,
          title: v.title,
          description: v.description ?? '',
          dueDate: v.dueDate ? new Date(`${v.dueDate}T00:00:00.000Z`) : null,
          status: (v.status ?? 'open').toUpperCase(),
          createdById: a.user.id,
          createdByName: a.user.displayName,
        },
        include: { project: { select: { code: true } } },
      });
      await this.audit.record(
        {
          event: 'compliance.created',
          area: v.area,
          actor: a,
          entityType: 'compliance_record',
          entityId: r.id,
          entityLabel: r.title,
          summary: `Created ${v.area} register entry for ${p.code}`,
        },
        tx,
      );
      return r;
    });
    return this.present(row);
  }
  async update(
    a: Authenticated,
    id: string,
    v: { status: ComplianceStatus; expectedUpdatedAt: string },
    area: ComplianceArea,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM compliance_records WHERE id=${id}::uuid FOR UPDATE`;
      const old = await tx.complianceRecord.findFirst({ where: { id, ...this.where(a) } });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'COMPLIANCE_NOT_FOUND', 'Register entry not found.');
      if (old.area.toLowerCase() !== area)
        throw apiError(HttpStatus.NOT_FOUND, 'COMPLIANCE_NOT_FOUND', 'Register entry not found.');
      if (!hasGrant(a.role.grants, old.area.toLowerCase() as ComplianceArea, 'edit'))
        throw apiError(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN',
          'You do not have access to this register.',
        );
      if (old.updatedAt.toISOString() !== v.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Entry changed; refresh and try again.');
      const row = await tx.complianceRecord.update({
        where: { id },
        data: { status: v.status.toUpperCase() },
        include: { project: { select: { code: true } } },
      });
      await this.audit.record(
        {
          event: 'compliance.status_changed',
          area: old.area.toLowerCase() as ComplianceArea,
          actor: a,
          entityType: 'compliance_record',
          entityId: id,
          entityLabel: old.title,
          summary: `Changed register status to ${v.status}`,
        },
        tx,
      );
      return this.present(row);
    });
  }
}
