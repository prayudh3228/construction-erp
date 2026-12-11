import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  approvalState,
  hireAmountPaise,
  toIsoDateInIndia,
  type CreateHireAgreement,
  type CreateHireLog,
  type HireAgreementView,
  type HireStatus,
  type IsoDate,
  type Paise,
  type HireVendorView,
  DEFAULT_HIRE_TERMS,
} from '@erp/shared';
import { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { NumberingService } from '../settings/numbering.service';
import { ApprovalRulesService } from '../settings/approval-rules.service';
import { PrismaService } from '../prisma/prisma.service';

const include = {
  project: { select: { code: true } },
  vendor: { select: { tallyName: true, legalName: true } },
  approvals: { orderBy: [{ round: 'asc' }, { step: 'asc' }] },
  logs: { orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }] },
} satisfies Prisma.HireAgreementInclude;
type Row = Prisma.HireAgreementGetPayload<{ include: typeof include }>;
const dateOf = (d: IsoDate) => new Date(`${d}T00:00:00.000Z`);

@Injectable()
export class HireService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly numbering: NumberingService,
    private readonly approvals: ApprovalRulesService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private view(row: Row): HireAgreementView {
    const amountPaise = hireAmountPaise(
      row.ratePaise.toString(),
      row.quantity.toFixed(3),
      row.billingPeriods,
    );
    return {
      id: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      vendorId: row.vendorId,
      vendorName: row.vendor.tallyName || row.vendor.legalName,
      number: row.number,
      description: row.description,
      unit: row.unit,
      quantity: row.quantity.toFixed(3),
      billingPeriod: row.billingPeriod as HireAgreementView['billingPeriod'],
      billingPeriods: row.billingPeriods,
      ratePaise: row.ratePaise.toString(),
      amountPaise,
      startOn: toIsoDateInIndia(row.startOn),
      expectedReturn: toIsoDateInIndia(row.expectedReturn),
      actualReturn: row.actualReturn ? toIsoDateInIndia(row.actualReturn) : null,
      terms: row.terms,
      status: row.status.toLowerCase() as HireStatus,
      createdByName: row.createdByName,
      updatedAt: row.updatedAt.toISOString(),
      approvals: row.approvals.map((a) => ({
        step: a.step,
        userName: a.userName,
        roleName: a.roleName,
        note: a.note,
        at: a.createdAt.toISOString(),
      })),
      logs: row.logs.map((l) => ({
        id: l.id,
        eventType: l.eventType as HireAgreementView['logs'][number]['eventType'],
        occurredOn: toIsoDateInIndia(l.occurredOn),
        quantity: l.quantity?.toFixed(3) ?? null,
        note: l.note,
        createdByName: l.createdByName,
      })),
    };
  }

  private async locked(tx: Prisma.TransactionClient, id: string, expectedUpdatedAt: string) {
    await tx.$queryRaw`SELECT id FROM hire_agreements WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.hireAgreement.findUnique({ where: { id }, include });
    if (!row)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'HIRE_AGREEMENT_NOT_FOUND',
        'There is no such hire agreement.',
      );
    if (row.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString())
      throw apiError(
        HttpStatus.CONFLICT,
        'HIRE_AGREEMENT_STALE',
        'Reload this hire agreement before changing it.',
      );
    return row;
  }

  async list(auth: Authenticated, projectId?: string): Promise<HireAgreementView[]> {
    if (projectId) await this.projects.assertVisible(auth, projectId);
    const rows = await this.prisma.hireAgreement.findMany({
      where: projectId ? { projectId } : { project: this.projects.projectWhere(auth) },
      include,
      orderBy: [{ startOn: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    for (const id of new Set(rows.map((r) => r.projectId)))
      await this.projects.assertVisible(auth, id);
    return rows.map((r) => this.view(r));
  }

  async get(auth: Authenticated, id: string): Promise<HireAgreementView> {
    const row = await this.prisma.hireAgreement.findUnique({ where: { id }, include });
    if (!row)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'HIRE_AGREEMENT_NOT_FOUND',
        'There is no such hire agreement.',
      );
    await this.projects.assertVisible(auth, row.projectId);
    return this.view(row);
  }

  async vendors(): Promise<HireVendorView[]> {
    const rows = await this.prisma.party.findMany({
      where: { active: true, isCreditor: true },
      orderBy: { tallyName: 'asc' },
      select: { id: true, tallyName: true, legalName: true },
    });
    return rows.map((r) => ({ id: r.id, name: r.tallyName || r.legalName }));
  }

  async defaults(): Promise<{ defaultTerms: string }> {
    const row = await this.prisma.hireSettings.findUnique({
      where: { id: 1 },
      select: { defaultTerms: true },
    });
    return { defaultTerms: row?.defaultTerms ?? DEFAULT_HIRE_TERMS };
  }

  async create(auth: Authenticated, req: CreateHireAgreement): Promise<HireAgreementView> {
    const project = await this.projects.assertVisible(auth, req.projectId);
    if (!['PLANNED', 'ACTIVE'].includes(project.status.toUpperCase()))
      throw apiError(
        HttpStatus.CONFLICT,
        'HIRE_PROJECT_CLOSED',
        'Hire agreements can only be created for a planned or active project.',
      );
    const vendor = await this.prisma.party.findFirst({
      where: { id: req.vendorId, active: true, isCreditor: true },
    });
    if (!vendor)
      throw apiError(HttpStatus.BAD_REQUEST, 'HIRE_VENDOR_NOT_FOUND', 'Choose an active vendor.');
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.hireAgreement.create({
        data: {
          projectId: req.projectId,
          vendorId: req.vendorId,
          description: req.description,
          unit: req.unit,
          quantity: new Prisma.Decimal(req.quantity),
          billingPeriod: req.billingPeriod,
          billingPeriods: req.billingPeriods,
          ratePaise: BigInt(req.ratePaise),
          startOn: dateOf(req.startOn),
          expectedReturn: dateOf(req.expectedReturn),
          terms: req.terms,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
          updatedAt: now,
        },
        include,
      });
      await this.audit.record(
        {
          event: 'hire_agreement.created',
          area: 'hire',
          actor: auth,
          projectId: req.projectId,
          entityType: 'hire_agreement',
          entityId: saved.id,
          summary: 'Created a draft hire agreement.',
        },
        tx,
      );
      return saved;
    });
    return this.view(row);
  }

  async submit(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<HireAgreementView> {
    const now = this.clock.now();
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await this.locked(tx, id, expectedUpdatedAt);
      await this.projects.assertVisible(auth, row.projectId);
      if (row.status !== 'DRAFT')
        throw apiError(
          HttpStatus.CONFLICT,
          'HIRE_AGREEMENT_LOCKED',
          'Only a draft hire agreement can be submitted.',
        );
      const date = toIsoDateInIndia(row.startOn);
      const policy = await this.approvals.policyOn('hire_agreement', date, tx);
      const amount = BigInt(
        hireAmountPaise(row.ratePaise.toString(), row.quantity.toFixed(3), row.billingPeriods),
      ) as Paise;
      const number =
        row.number ??
        (await this.numbering.next(tx, 'hire_agreement', { date, projectId: row.projectId }));
      const updated = await tx.hireAgreement.update({
        where: { id },
        data: {
          number,
          status: 'SUBMITTED',
          approvalPolicyId: policy.id,
          routeAmountPaise: amount,
          round: row.round + 1,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          submittedAt: now,
          updatedAt: now,
        },
        include,
      });
      await this.audit.record(
        {
          event: 'hire_agreement.submitted',
          area: 'hire',
          actor: auth,
          projectId: row.projectId,
          entityType: 'hire_agreement',
          entityId: id,
          entityLabel: number,
          summary: `Submitted hire agreement ${number} for approval.`,
          changes: [{ field: 'status', from: 'draft', to: 'submitted' }],
          details: { amountPaise: amount.toString(), policyId: policy.id },
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async approve(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<HireAgreementView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await this.locked(tx, id, expectedUpdatedAt);
      await this.projects.assertVisible(auth, row.projectId);
      if (row.status !== 'SUBMITTED' || row.routeAmountPaise === null)
        throw apiError(
          HttpStatus.CONFLICT,
          'HIRE_AGREEMENT_LOCKED',
          'Only a submitted hire agreement can be approved.',
        );
      const date = toIsoDateInIndia(row.startOn);
      const amount = row.routeAmountPaise as Paise;
      const given = row.approvals.filter((a) => a.round === row.round);
      const ctx = {
        makerUserId: row.createdById,
        approvals: given.map((a) => ({ userId: a.userId, roleKey: a.roleKey })),
      };
      await this.approvals.assertMayApprove(auth, 'hire_agreement', amount, date, ctx, tx);
      const policy = await this.approvals.policyOn('hire_agreement', date, tx);
      const after = approvalState(policy.policy, amount, {
        ...ctx,
        approvals: [...ctx.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
      });
      const step = given.length + 1;
      await tx.hireAgreementApproval.create({
        data: {
          agreementId: id,
          round: row.round,
          step,
          userId: auth.user.id,
          userName: auth.user.displayName,
          roleKey: auth.role.key,
          roleName: auth.role.name,
          note: note || null,
        },
      });
      const now = this.clock.now();
      const updated = await tx.hireAgreement.update({
        where: { id },
        data: {
          ...(after.status === 'approved'
            ? {
                status: 'APPROVED',
                approvedById: auth.user.id,
                approvedByName: auth.user.displayName,
                approvedAt: now,
              }
            : {}),
          updatedAt: now,
        },
        include,
      });
      await this.audit.record(
        {
          event:
            after.status === 'approved'
              ? 'hire_agreement.approved'
              : 'hire_agreement.approval_given',
          area: 'hire',
          actor: auth,
          projectId: row.projectId,
          entityType: 'hire_agreement',
          entityId: id,
          entityLabel: row.number ?? undefined,
          summary:
            after.status === 'approved'
              ? `Approved hire agreement ${row.number}.`
              : `Recorded approval ${step} of ${after.steps.length} for hire agreement ${row.number}.`,
          details: { step, totalSteps: after.steps.length, note: note || null },
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async returnToDraft(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note: string,
  ): Promise<HireAgreementView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await this.locked(tx, id, expectedUpdatedAt);
      await this.projects.assertVisible(auth, row.projectId);
      if (row.status !== 'SUBMITTED')
        throw apiError(
          HttpStatus.CONFLICT,
          'HIRE_AGREEMENT_LOCKED',
          'Only a submitted hire agreement can be returned.',
        );
      const updated = await tx.hireAgreement.update({
        where: { id },
        data: { status: 'DRAFT', updatedAt: this.clock.now() },
        include,
      });
      await this.audit.record(
        {
          event: 'hire_agreement.returned_to_draft',
          area: 'hire',
          actor: auth,
          projectId: row.projectId,
          entityType: 'hire_agreement',
          entityId: id,
          entityLabel: row.number ?? undefined,
          summary: `Returned hire agreement ${row.number} to draft: ${note}.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async activate(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
  ): Promise<HireAgreementView> {
    return this.transition(
      auth,
      id,
      expectedUpdatedAt,
      'APPROVED',
      'ACTIVE',
      'hire_agreement.activated',
      'Started hired equipment',
      'DELIVERED',
    );
  }

  async returnEquipment(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    actualReturn: IsoDate,
    note: string,
  ): Promise<HireAgreementView> {
    return this.transition(
      auth,
      id,
      expectedUpdatedAt,
      'ACTIVE',
      'RETURNED',
      'hire_agreement.returned',
      note,
      'RETURNED',
      actualReturn,
    );
  }

  async close(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    note: string,
  ): Promise<HireAgreementView> {
    return this.transition(
      auth,
      id,
      expectedUpdatedAt,
      'RETURNED',
      'CLOSED',
      'hire_agreement.closed',
      note,
      'NOTE',
    );
  }

  private async transition(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    from: 'APPROVED' | 'ACTIVE' | 'RETURNED',
    to: 'ACTIVE' | 'RETURNED' | 'CLOSED',
    event: 'hire_agreement.activated' | 'hire_agreement.returned' | 'hire_agreement.closed',
    note: string,
    logType: 'DELIVERED' | 'RETURNED' | 'NOTE',
    actualReturn?: IsoDate,
  ): Promise<HireAgreementView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await this.locked(tx, id, expectedUpdatedAt);
      await this.projects.assertVisible(auth, row.projectId);
      if (row.status !== from)
        throw apiError(
          HttpStatus.CONFLICT,
          'HIRE_AGREEMENT_LOCKED',
          `Only a ${from.toLowerCase()} hire agreement can be changed this way.`,
        );
      if (actualReturn && actualReturn < toIsoDateInIndia(row.startOn))
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'HIRE_RETURN_BEFORE_START',
          'Actual return date cannot be before the hire start date.',
        );
      const now = this.clock.now();
      await tx.hireLog.create({
        data: {
          agreementId: id,
          eventType: logType,
          occurredOn: actualReturn ? dateOf(actualReturn) : now,
          quantity: null,
          note: note || null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      const updated = await tx.hireAgreement.update({
        where: { id },
        data: {
          status: to,
          ...(actualReturn ? { actualReturn: dateOf(actualReturn) } : {}),
          updatedAt: now,
        },
        include,
      });
      await this.audit.record(
        {
          event,
          area: 'hire',
          actor: auth,
          projectId: row.projectId,
          entityType: 'hire_agreement',
          entityId: id,
          entityLabel: row.number ?? undefined,
          summary: `${event === 'hire_agreement.activated' ? 'Started' : event === 'hire_agreement.returned' ? 'Recorded return of' : 'Closed'} hire agreement ${row.number}.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }

  async addLog(auth: Authenticated, id: string, req: CreateHireLog): Promise<HireAgreementView> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.hireAgreement.findUnique({ where: { id }, include });
      if (!row)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'HIRE_AGREEMENT_NOT_FOUND',
          'There is no such hire agreement.',
        );
      await this.projects.assertVisible(auth, row.projectId);
      if (row.status !== 'ACTIVE')
        throw apiError(
          HttpStatus.CONFLICT,
          'HIRE_AGREEMENT_LOCKED',
          'Usage logs can only be added while equipment is active.',
        );
      const log = await tx.hireLog.create({
        data: {
          agreementId: id,
          eventType: req.eventType,
          occurredOn: dateOf(req.occurredOn),
          quantity: req.quantity ? new Prisma.Decimal(req.quantity) : null,
          note: req.note,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      const updated = await tx.hireAgreement.update({
        where: { id },
        data: { updatedAt: this.clock.now() },
        include,
      });
      await this.audit.record(
        {
          event: 'hire_agreement.log_added',
          area: 'hire',
          actor: auth,
          projectId: row.projectId,
          entityType: 'hire_agreement',
          entityId: id,
          entityLabel: row.number ?? undefined,
          summary: `Added a ${log.eventType.toLowerCase()} log to hire agreement ${row.number}.`,
        },
        tx,
      );
      return updated;
    });
    return this.view(saved);
  }
}
