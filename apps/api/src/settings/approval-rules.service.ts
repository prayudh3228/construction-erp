import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  APPROVAL_ERROR_CODES,
  APPROVAL_REFUSALS,
  APPROVAL_SUBJECTS,
  type ApprovalCheckResponse,
  type ApprovalContext,
  type ApprovalPolicy,
  type ApprovalState,
  type ApprovalSubjectInfo,
  type ApprovalSubjectView,
  type ApprovalVersionView,
  type IsoDate,
  type Paise,
  approvalPolicyProblems,
  approvalRefusal,
  approvalRoute,
  approvalState,
  describeLevel,
  getApprovalSubject,
  hasGrant,
  pairsToGrants,
  toIsoDateInIndia,
  toPaiseString,
  versionOn,
} from '@erp/shared';
import { type z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { type Authenticated, AuthService } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { UUID } from '../common/db';
import { PrismaService } from '../prisma/prisma.service';
import { type approvalPolicyInputSchema } from '@erp/shared';

type PolicyInput = z.output<typeof approvalPolicyInputSchema>;

const WITH_LEVELS = {
  include: {
    levels: { orderBy: { position: 'asc' }, include: { role: { select: { name: true } } } },
  },
} as const;
type VersionRow = Prisma.ApprovalPolicyVersionGetPayload<typeof WITH_LEVELS>;

/** A DATE column comes back as midnight UTC; this is its calendar date. */
function isoOf(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

function policyOf(row: VersionRow): ApprovalPolicy {
  return {
    mode: row.mode as ApprovalPolicy['mode'],
    selfApproval: row.selfApproval,
    levels: row.levels.map((l) => ({ roleKey: l.roleKey, upTo: l.upToPaise as Paise | null })),
  };
}

/**
 * Approval limits (Admin > Company settings > Approval limits) and the checks later phases call
 * before recording an approval:
 *
 *   await approvals.assertMayApprove(actor, 'purchase_order', amount, poDate, { makerUserId, approvals });
 *
 * Versions are dated: one effective from today or later can still be changed or deleted; older
 * ones are history (documents were approved under them) and stay as they are.
 */
@Injectable()
export class ApprovalRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  private subject(key: string): ApprovalSubjectInfo {
    const subject = getApprovalSubject(key);
    if (!subject) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        APPROVAL_ERROR_CODES.subjectNotFound,
        'There is no such kind of document to approve.',
      );
    }
    return subject;
  }

  private view(row: VersionRow, current: boolean): ApprovalVersionView {
    const effectiveFrom = isoOf(row.effectiveFrom);
    return {
      id: row.id,
      subject: row.subject,
      effectiveFrom,
      mode: row.mode as ApprovalVersionView['mode'],
      selfApproval: row.selfApproval,
      levels: row.levels.map((l) => ({
        roleKey: l.roleKey,
        roleName: l.role.name,
        upTo: l.upToPaise === null ? null : l.upToPaise.toString(),
      })),
      note: row.note,
      editable: effectiveFrom >= this.today(),
      current,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedByName,
    };
  }

  /** Roles that may be named for a subject: they hold `approve` on its module. */
  private async approverRoles(): Promise<
    Map<string, { key: string; name: string; modules: Set<string> }>
  > {
    const roles = await this.prisma.role.findMany({
      select: { key: true, name: true, permissions: { select: { module: true, action: true } } },
      orderBy: { name: 'asc' },
    });
    return new Map(
      roles.map((r) => [
        r.key,
        {
          key: r.key,
          name: r.name,
          modules: new Set(
            APPROVAL_SUBJECTS.filter((s) =>
              hasGrant(pairsToGrants(r.permissions), s.module, 'approve'),
            ).map((s) => s.module),
          ),
        },
      ]),
    );
  }

  async list(): Promise<ApprovalSubjectView[]> {
    const [rows, roles] = await Promise.all([
      this.prisma.approvalPolicyVersion.findMany({
        ...WITH_LEVELS,
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.approverRoles(),
    ]);
    const today = this.today();
    return APPROVAL_SUBJECTS.map((subject) => {
      const versions = rows.filter((r) => r.subject === subject.key);
      const current = versionOn(
        versions.map((v) => ({ id: v.id, effectiveFrom: isoOf(v.effectiveFrom) })),
        today,
      );
      return {
        ...subject,
        approverRoles: [...roles.values()]
          .filter((r) => r.modules.has(subject.module))
          .map(({ key, name }) => ({ key, name })),
        versions: versions.map((v) => this.view(v, v.id === current?.id)),
      };
    });
  }

  /** Rules, roles that exist and may approve, and a start date from today on. */
  private async validate(subject: ApprovalSubjectInfo, input: PolicyInput, effectiveFrom: IsoDate) {
    const policy: ApprovalPolicy = {
      mode: input.mode,
      selfApproval: input.selfApproval,
      levels: input.levels.map((l) => ({ roleKey: l.roleKey, upTo: l.upTo })),
    };
    const problems = approvalPolicyProblems(policy);
    const roles = await this.approverRoles();
    input.levels.forEach((l, i) => {
      const role = roles.get(l.roleKey);
      if (!role) problems.push(`Level ${i + 1}: there is no such role.`);
      else if (!role.modules.has(subject.module)) {
        problems.push(
          `Level ${i + 1}: the ${role.name} role cannot approve ${subject.label.toLowerCase()} (give it the approve permission in Roles first).`,
        );
      }
    });
    if (effectiveFrom < this.today()) {
      problems.push('New limits can start today or later; earlier dates are history.');
    }
    if (problems.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        APPROVAL_ERROR_CODES.invalidPolicy,
        'These approval limits cannot be saved.',
        problems,
      );
    }
    return { policy, roles };
  }

  private summaryOf(policy: ApprovalPolicy, roles: Map<string, { name: string }>): string {
    const levels = policy.levels
      .map((l) =>
        describeLevel({ roleName: roles.get(l.roleKey)?.name ?? l.roleKey, upTo: l.upTo }),
      )
      .join('; ');
    return `${policy.mode === 'chain' ? 'Each level in turn' : 'One approval'}: ${levels}${policy.selfApproval ? '; self-approval allowed' : ''}`;
  }

  private levelsData(input: PolicyInput) {
    return input.levels.map((l, position) => ({ position, roleKey: l.roleKey, upToPaise: l.upTo }));
  }

  async create(
    actor: Authenticated,
    subjectKey: string,
    effectiveFrom: IsoDate,
    input: PolicyInput,
    password: string,
  ): Promise<ApprovalVersionView> {
    const subject = this.subject(subjectKey);
    const { policy, roles } = await this.validate(subject, input, effectiveFrom);
    await this.auth.confirmPassword(actor, password);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.approvalPolicyVersion.create({
          data: {
            subject: subject.key,
            effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
            mode: input.mode,
            selfApproval: input.selfApproval,
            note: input.note,
            updatedById: actor.user.id,
            updatedByName: actor.user.displayName,
            levels: { create: this.levelsData(input) },
          },
          ...WITH_LEVELS,
        });
        await this.audit.record(
          {
            event: 'settings.approval_version_created',
            area: 'settings',
            entityType: 'approval_policy',
            entityId: created.id,
            entityLabel: `${subject.label} from ${effectiveFrom}`,
            summary: `New approval limits for ${subject.label.toLowerCase()} from ${effectiveFrom}. ${this.summaryOf(policy, roles)}`,
            details: { subject: subject.key, effectiveFrom, ...this.auditPolicy(policy) },
          },
          tx,
        );
        return created;
      });
      return this.view(row, false);
    } catch (e) {
      throw translateDateTaken(e);
    }
  }

  private auditPolicy(policy: ApprovalPolicy) {
    return {
      mode: policy.mode,
      selfApproval: policy.selfApproval,
      levels: policy.levels.map((l) => ({
        roleKey: l.roleKey,
        upToPaise: l.upTo === null ? null : toPaiseString(l.upTo),
      })),
    };
  }

  /** The version locked for a change, refused when it is history. */
  private async lockEditable(tx: Prisma.TransactionClient, id: string): Promise<VersionRow> {
    if (!UUID.test(id)) throw versionNotFound();
    await tx.$queryRaw`SELECT id FROM approval_policy_versions WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.approvalPolicyVersion.findUnique({ where: { id }, ...WITH_LEVELS });
    if (!row) throw versionNotFound();
    if (isoOf(row.effectiveFrom) < this.today()) {
      throw apiError(
        HttpStatus.CONFLICT,
        APPROVAL_ERROR_CODES.versionLocked,
        'These limits already applied before today, so they are kept as history. Add new limits from today instead.',
      );
    }
    return row;
  }

  async update(
    actor: Authenticated,
    id: string,
    effectiveFrom: IsoDate,
    input: PolicyInput,
    password: string,
  ): Promise<ApprovalVersionView> {
    const existing = await this.prisma.approvalPolicyVersion.findUnique({
      where: { id: UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000' },
      select: { subject: true },
    });
    if (!existing) throw versionNotFound();
    const subject = this.subject(existing.subject);
    const { policy, roles } = await this.validate(subject, input, effectiveFrom);
    await this.auth.confirmPassword(actor, password);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const before = await this.lockEditable(tx, id);
        // Moving the start later must not leave days with no limits at all.
        if (effectiveFrom > isoOf(before.effectiveFrom)) {
          const earlier = await tx.approvalPolicyVersion.count({
            where: {
              subject: before.subject,
              id: { not: id },
              effectiveFrom: { lte: before.effectiveFrom },
            },
          });
          if (earlier === 0) {
            throw apiError(
              HttpStatus.CONFLICT,
              APPROVAL_ERROR_CODES.lastVersion,
              'Starting these limits later would leave days with no limits at all. Add new limits for the later date instead.',
            );
          }
        }
        await tx.approvalLevel.deleteMany({ where: { versionId: id } });
        const updated = await tx.approvalPolicyVersion.update({
          where: { id },
          data: {
            effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
            mode: input.mode,
            selfApproval: input.selfApproval,
            note: input.note,
            updatedById: actor.user.id,
            updatedByName: actor.user.displayName,
            levels: { create: this.levelsData(input) },
          },
          ...WITH_LEVELS,
        });
        const beforePolicy = policyOf(before);
        const beforeNames = new Map(before.levels.map((l) => [l.roleKey, { name: l.role.name }]));
        await this.audit.record(
          {
            event: 'settings.approval_version_updated',
            area: 'settings',
            entityType: 'approval_policy',
            entityId: id,
            entityLabel: `${subject.label} from ${effectiveFrom}`,
            summary: `Changed approval limits for ${subject.label.toLowerCase()} from ${effectiveFrom}. ${this.summaryOf(policy, roles)}`,
            changes: [
              {
                field: 'limits',
                from: `${isoOf(before.effectiveFrom)}: ${this.summaryOf(beforePolicy, beforeNames)}`,
                to: `${effectiveFrom}: ${this.summaryOf(policy, roles)}`,
              },
            ],
            details: {
              subject: subject.key,
              before: { ...this.auditPolicy(beforePolicy), note: before.note },
              after: { ...this.auditPolicy(policy), note: input.note },
            },
          },
          tx,
        );
        return updated;
      });
      return this.view(row, false);
    } catch (e) {
      throw translateDateTaken(e);
    }
  }

  async delete(actor: Authenticated, id: string, password: string): Promise<void> {
    await this.auth.confirmPassword(actor, password);
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockEditable(tx, id);
      const subject = this.subject(row.subject);
      const others = await tx.approvalPolicyVersion.count({
        where: { subject: row.subject, id: { not: id }, effectiveFrom: { lte: row.effectiveFrom } },
      });
      if (others === 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          APPROVAL_ERROR_CODES.lastVersion,
          'Without these limits nothing could be approved from this date. Change them instead.',
        );
      }
      await tx.approvalPolicyVersion.delete({ where: { id } });
      const names = new Map(row.levels.map((l) => [l.roleKey, { name: l.role.name }]));
      await this.audit.record(
        {
          event: 'settings.approval_version_deleted',
          area: 'settings',
          entityType: 'approval_policy',
          entityId: id,
          entityLabel: `${subject.label} from ${isoOf(row.effectiveFrom)}`,
          summary: `Deleted the approval limits for ${subject.label.toLowerCase()} that were to start ${isoOf(row.effectiveFrom)}. ${this.summaryOf(policyOf(row), names)}`,
          details: { subject: subject.key, ...this.auditPolicy(policyOf(row)) },
        },
        tx,
      );
    });
  }

  /** The limits that apply to a document of this kind dated `date`. */
  async policyOn(
    subjectKey: string,
    date: IsoDate,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<{
    id: string;
    effectiveFrom: IsoDate;
    policy: ApprovalPolicy;
    roleNames: Map<string, string>;
  }> {
    this.subject(subjectKey);
    const row = await db.approvalPolicyVersion.findFirst({
      where: { subject: subjectKey, effectiveFrom: { lte: new Date(`${date}T00:00:00.000Z`) } },
      orderBy: { effectiveFrom: 'desc' },
      ...WITH_LEVELS,
    });
    if (!row) {
      throw apiError(
        HttpStatus.CONFLICT,
        APPROVAL_ERROR_CODES.noVersion,
        `No approval limits apply on ${date}. Add them in Company settings > Approval limits.`,
      );
    }
    return {
      id: row.id,
      effectiveFrom: isoOf(row.effectiveFrom),
      policy: policyOf(row),
      roleNames: new Map(row.levels.map((l) => [l.roleKey, l.role.name])),
    };
  }

  /** Who must approve a document of this kind, amount and date ("try it" on the settings screen). */
  async check(subjectKey: string, amount: Paise, date: IsoDate): Promise<ApprovalCheckResponse> {
    const found = await this.policyOn(subjectKey, date);
    return {
      subject: subjectKey,
      amount: toPaiseString(amount),
      versionId: found.id,
      effectiveFrom: found.effectiveFrom,
      mode: found.policy.mode,
      steps: approvalRoute(found.policy, amount).map((s) => ({
        roleKeys: s.roleKeys,
        roleNames: s.roleKeys.map((k) => found.roleNames.get(k) ?? k),
      })),
    };
  }

  /** Where a document stands (for later phases' status screens). */
  async state(
    subjectKey: string,
    amount: Paise,
    date: IsoDate,
    ctx: ApprovalContext,
    db?: Prisma.TransactionClient,
  ): Promise<ApprovalState> {
    const { policy } = await this.policyOn(subjectKey, date, db);
    return approvalState(policy, amount, ctx);
  }

  /**
   * Refuse (403 APPROVAL_REFUSED) unless this person may give the next approval now: their role
   * holds the module's approve permission and the dated limits put them at the next step.
   */
  async assertMayApprove(
    actor: Authenticated,
    subjectKey: string,
    amount: Paise,
    date: IsoDate,
    ctx: ApprovalContext,
    db?: Prisma.TransactionClient,
  ): Promise<void> {
    const subject = this.subject(subjectKey);
    if (!hasGrant(actor.role.grants, subject.module, 'approve')) {
      throw refused(APPROVAL_REFUSALS.notYourLevel);
    }
    const { policy } = await this.policyOn(subjectKey, date, db);
    const refusal = approvalRefusal(policy, amount, ctx, {
      userId: actor.user.id,
      roleKey: actor.role.key,
    });
    if (refusal) throw refused(APPROVAL_REFUSALS[refusal]);
  }
}

function refused(message: string) {
  return apiError(HttpStatus.FORBIDDEN, APPROVAL_ERROR_CODES.refused, message);
}

function versionNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    APPROVAL_ERROR_CODES.versionNotFound,
    'There are no such approval limits.',
  );
}

function translateDateTaken(e: unknown): unknown {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    return apiError(
      HttpStatus.CONFLICT,
      APPROVAL_ERROR_CODES.dateTaken,
      'Limits already start on that date. Change those instead, or pick another date.',
    );
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
    return apiError(
      HttpStatus.BAD_REQUEST,
      APPROVAL_ERROR_CODES.invalidPolicy,
      'A role in these limits no longer exists.',
    );
  }
  return e;
}
