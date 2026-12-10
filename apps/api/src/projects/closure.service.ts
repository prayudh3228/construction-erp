import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ClosureSaveInput,
  type ProjectClosureView,
  type ClosureItem,
  type ClosureTemplate,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ProjectClosureService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}
  private view(r: {
    id: string;
    projectId: string;
    project: { code: string };
    status: string;
    items: Prisma.JsonValue;
    note: string;
    updatedAt: Date;
    requestedByName: string | null;
    approvedByName: string | null;
  }): ProjectClosureView {
    return {
      id: r.id,
      projectId: r.projectId,
      projectCode: r.project.code,
      status: r.status.toLowerCase() as ProjectClosureView['status'],
      items: r.items as unknown as ClosureItem[],
      note: r.note,
      updatedAt: r.updatedAt.toISOString(),
      requestedByName: r.requestedByName,
      approvedByName: r.approvedByName,
    };
  }
  private async load(projectId: string) {
    return this.db.projectClosure.findUnique({
      where: { projectId },
      include: { project: { select: { code: true } } },
    });
  }
  private defaultTemplate(): ClosureTemplate {
    return {
      checklist: [
        { key: 'financial', title: 'Final account and outstanding bills reviewed' },
        { key: 'purchase', title: 'Open purchase orders and hire agreements reviewed' },
        { key: 'stock', title: 'Project stock and hired items reconciled' },
        { key: 'funds', title: 'Site advances and vouchers reconciled' },
        { key: 'evidence', title: 'Project records and handover documents filed' },
        { key: 'compliance', title: 'Quality, safety and legal actions reviewed' },
      ],
    };
  }
  async template(a: Authenticated, projectId: string) {
    await this.access.assertVisible(a, projectId);
    const r = await this.db.projectClosureSettings.findUnique({ where: { id: 1 } });
    return r
      ? { checklist: r.checklist as unknown as ClosureTemplate['checklist'] }
      : this.defaultTemplate();
  }
  async adminTemplate() {
    const r = await this.db.projectClosureSettings.findUnique({ where: { id: 1 } });
    return r
      ? { checklist: r.checklist as unknown as ClosureTemplate['checklist'] }
      : this.defaultTemplate();
  }
  async saveTemplate(a: Authenticated, v: ClosureTemplate) {
    return this.db.$transaction(async (tx) => {
      const r = await tx.projectClosureSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          checklist: v.checklist as unknown as Prisma.InputJsonValue,
          updatedById: a.user.id,
          updatedByName: a.user.displayName,
        },
        update: {
          checklist: v.checklist as unknown as Prisma.InputJsonValue,
          updatedById: a.user.id,
          updatedByName: a.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'project.closure_template_updated',
          area: 'settings',
          actor: a,
          entityType: 'project_closure_settings',
          entityId: '1',
          entityLabel: 'Project closure checklist',
          summary: 'Updated project closeout checklist template',
        },
        tx,
      );
      return {
        checklist: r.checklist as unknown as ClosureTemplate['checklist'],
        updatedAt: r.updatedAt.toISOString(),
        updatedByName: r.updatedByName,
      };
    });
  }
  async get(a: Authenticated, projectId: string) {
    await this.access.assertVisible(a, projectId);
    const r = await this.load(projectId);
    return r ? this.view(r) : null;
  }
  async save(a: Authenticated, projectId: string, v: ClosureSaveInput) {
    const p = await this.access.assertVisible(a, projectId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id=${projectId}::uuid FOR UPDATE`;
      const old = await tx.projectClosure.findUnique({ where: { projectId } });
      if (old && v.expectedUpdatedAt && old.updatedAt.toISOString() !== v.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Closeout changed; refresh and try again.');
      if (old && !['DRAFT', 'RETURNED'].includes(old.status))
        throw apiError(
          HttpStatus.CONFLICT,
          'CLOSURE_LOCKED',
          'A submitted or approved closeout cannot be edited.',
        );
      const r = await tx.projectClosure.upsert({
        where: { projectId },
        create: {
          projectId,
          items: v.items as unknown as Prisma.InputJsonValue,
          note: v.note ?? '',
        },
        update: {
          items: v.items as unknown as Prisma.InputJsonValue,
          note: v.note ?? '',
          status: 'DRAFT',
          requestedById: null,
          requestedByName: null,
          approvedById: null,
          approvedByName: null,
        },
        include: { project: { select: { code: true } } },
      });
      await this.audit.record(
        {
          event: 'project.closure_saved',
          area: 'projects',
          actor: a,
          entityType: 'project_closure',
          entityId: r.id,
          entityLabel: p.code,
          projectId,
          summary: `Saved closeout checklist for ${p.code}`,
        },
        tx,
      );
      return this.view(r);
    });
  }
  async action(
    a: Authenticated,
    projectId: string,
    v: { expectedUpdatedAt: string; note?: string },
    action: 'submit' | 'approve' | 'return',
  ) {
    await this.access.assertVisible(a, projectId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM project_closures WHERE project_id=${projectId}::uuid FOR UPDATE`;
      const old = await tx.projectClosure.findUnique({ where: { projectId } });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'CLOSURE_NOT_FOUND',
          'Save a closeout checklist first.',
        );
      if (old.updatedAt.toISOString() !== v.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Closeout changed; refresh and try again.');
      if (action === 'submit') {
        if (!['DRAFT', 'RETURNED'].includes(old.status))
          throw apiError(
            HttpStatus.CONFLICT,
            'CLOSURE_STATE',
            'Only a draft closeout can be submitted.',
          );
        const items = old.items as unknown as ClosureItem[];
        if (!items.length || items.some((i) => !i.complete))
          throw apiError(
            HttpStatus.CONFLICT,
            'CLOSURE_INCOMPLETE',
            'Complete every checklist item before submitting.',
          );
      } else {
        if (old.status !== 'SUBMITTED')
          throw apiError(
            HttpStatus.CONFLICT,
            'CLOSURE_STATE',
            'Only a submitted closeout can be reviewed.',
          );
        if (action === 'approve' && old.requestedById === a.user.id)
          throw apiError(
            HttpStatus.FORBIDDEN,
            'CLOSURE_SELF_APPROVAL',
            'The person who submitted the closeout cannot approve it.',
          );
        if (action === 'return' && !v.note?.trim())
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'RETURN_NOTE_REQUIRED',
            'Add a reason when returning a closeout.',
          );
      }
      const status =
        action === 'submit' ? 'SUBMITTED' : action === 'approve' ? 'APPROVED' : 'RETURNED';
      const r = await tx.projectClosure.update({
        where: { projectId },
        data: {
          status,
          note: v.note?.trim() || old.note,
          ...(action === 'submit'
            ? {
                requestedById: a.user.id,
                requestedByName: a.user.displayName,
                approvedById: null,
                approvedByName: null,
              }
            : action === 'approve'
              ? { approvedById: a.user.id, approvedByName: a.user.displayName }
              : {}),
        },
        include: { project: { select: { code: true } } },
      });
      const event =
        action === 'submit'
          ? 'project.closure_submitted'
          : action === 'approve'
            ? 'project.closure_approved'
            : 'project.closure_returned';
      await this.audit.record(
        {
          event,
          area: 'projects',
          actor: a,
          entityType: 'project_closure',
          entityId: r.id,
          entityLabel: r.project.code,
          projectId,
          summary: `${action} project closeout ${r.project.code}`,
          details: { note: v.note ?? '' },
        },
        tx,
      );
      return this.view(r);
    });
  }
}
