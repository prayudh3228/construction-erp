import { HttpStatus, Injectable } from '@nestjs/common';
import {
  approvalState,
  toIsoDateInIndia,
  type CreateSiteFund,
  type SettleSiteFund,
  type SiteFundView,
  type Paise,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { ApprovalRulesService } from '../settings/approval-rules.service';
import { NumberingService } from '../settings/numbering.service';
import { PrismaService } from '../prisma/prisma.service';

const include = {
  project: { select: { code: true } },
  expenses: { orderBy: [{ date: 'asc' as const }, { position: 'asc' as const }] },
  approvals: { orderBy: [{ round: 'asc' as const }, { step: 'asc' as const }] },
} satisfies Prisma.SiteFundVoucherInclude;
type FundRow = Prisma.SiteFundVoucherGetPayload<{ include: typeof include }>;
const dateOf = (value: string) => new Date(`${value}T00:00:00.000Z`);

@Injectable()
export class SiteFundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly approvals: ApprovalRulesService,
    private readonly numbering: NumberingService,
    private readonly audit: AuditService,
  ) {}

  private view(row: FundRow): SiteFundView {
    return {
      id: row.id,
      number: row.number,
      projectId: row.projectId,
      projectCode: row.project.code,
      date: toIsoDateInIndia(row.date),
      custodian: row.custodian,
      purpose: row.purpose,
      amountPaise: row.amountPaise.toString(),
      status: row.status.toLowerCase() as SiteFundView['status'],
      returnedPaise: row.returnedPaise.toString(),
      updatedAt: row.updatedAt.toISOString(),
      expenses: row.expenses.map((expense) => ({
        id: expense.id,
        date: toIsoDateInIndia(expense.date),
        description: expense.description,
        category: expense.category,
        amountPaise: expense.amountPaise.toString(),
        receiptReference: expense.receiptReference,
      })),
    };
  }

  async list(auth: Authenticated) {
    const rows = await this.prisma.siteFundVoucher.findMany({
      where: { project: this.projects.projectWhere(auth) },
      include,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    return rows.map((row) => this.view(row));
  }

  async create(auth: Authenticated, input: CreateSiteFund) {
    await this.projects.assertVisible(auth, input.projectId);
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.siteFundVoucher.create({
        data: {
          projectId: input.projectId,
          date: dateOf(input.date),
          custodian: input.custodian,
          purpose: input.purpose,
          amountPaise: BigInt(input.amountPaise),
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'site_fund.created',
          area: 'site_funds',
          actor: auth,
          projectId: input.projectId,
          entityType: 'site_fund_voucher',
          entityId: saved.id,
          summary: 'Created a draft site fund voucher.',
          details: { amountPaise: input.amountPaise },
        },
        tx,
      );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }

  async update(auth: Authenticated, id: string, expected: string, input: CreateSiteFund) {
    await this.projects.assertVisible(auth, input.projectId);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_fund_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.siteFundVoucher.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'SITE_FUND_NOT_FOUND',
          'There is no such site fund voucher.',
        );
      await this.projects.assertVisible(auth, old.projectId);
      if (
        old.status !== 'DRAFT' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SITE_FUND_STALE',
          'Only a current draft site fund voucher can be changed.',
        );
      const saved = await tx.siteFundVoucher.update({
        where: { id },
        data: {
          projectId: input.projectId,
          date: dateOf(input.date),
          custodian: input.custodian,
          purpose: input.purpose,
          amountPaise: BigInt(input.amountPaise),
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'site_fund.updated',
          area: 'site_funds',
          actor: auth,
          projectId: saved.projectId,
          entityType: 'site_fund_voucher',
          entityId: id,
          summary: 'Changed a draft site fund voucher.',
        },
        tx,
      );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }

  async submit(auth: Authenticated, id: string, expected: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_fund_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.siteFundVoucher.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'SITE_FUND_NOT_FOUND',
          'There is no such site fund voucher.',
        );
      await this.projects.assertVisible(auth, old.projectId);
      if (
        old.status !== 'DRAFT' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SITE_FUND_STALE',
          'Only a current draft can be submitted.',
        );
      const date = toIsoDateInIndia(old.date);
      const policy = await this.approvals.policyOn('site_fund_voucher', date as never, tx);
      const number =
        old.number ??
        (await this.numbering.next(tx, 'site_fund_voucher', {
          date: date as never,
          projectId: old.projectId,
        }));
      const saved = await tx.siteFundVoucher.update({
        where: { id },
        data: {
          number,
          status: 'SUBMITTED',
          approvalPolicyId: policy.id,
          routeAmountPaise: old.amountPaise,
          round: old.round + 1,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'site_fund.submitted',
          area: 'site_funds',
          actor: auth,
          projectId: old.projectId,
          entityType: 'site_fund_voucher',
          entityId: id,
          entityLabel: number,
          summary: `Submitted site fund ${number} for approval.`,
        },
        tx,
      );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }

  async approve(auth: Authenticated, id: string, expected: string, note?: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_fund_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.siteFundVoucher.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'SITE_FUND_NOT_FOUND',
          'There is no such site fund voucher.',
        );
      await this.projects.assertVisible(auth, old.projectId);
      if (
        old.status !== 'SUBMITTED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString() ||
        old.routeAmountPaise === null
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SITE_FUND_STALE',
          'Only a current submitted voucher can be approved.',
        );
      const date = toIsoDateInIndia(old.date) as never;
      const given = old.approvals.filter((approval) => approval.round === old.round);
      const context = {
        makerUserId: old.createdById ?? old.submittedById ?? 'unknown',
        approvals: given.map((approval) => ({
          userId: approval.userId,
          roleKey: approval.roleKey,
        })),
      };
      await this.approvals.assertMayApprove(
        auth,
        'site_fund_voucher',
        old.routeAmountPaise as Paise,
        date,
        context,
        tx,
      );
      const policy = await this.approvals.policyOn('site_fund_voucher', date, tx);
      const next = approvalState(policy.policy, old.routeAmountPaise as Paise, {
        ...context,
        approvals: [...context.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
      });
      await tx.siteFundApproval.create({
        data: {
          voucherId: id,
          round: old.round,
          step: given.length + 1,
          userId: auth.user.id,
          userName: auth.user.displayName,
          roleKey: auth.role.key,
          roleName: auth.role.name,
          note: note ?? null,
        },
      });
      const saved = await tx.siteFundVoucher.update({
        where: { id },
        data: {
          ...(next.status === 'approved'
            ? {
                status: 'APPROVED',
                approvedById: auth.user.id,
                approvedByName: auth.user.displayName,
              }
            : {}),
          updatedAt: new Date(),
        },
      });
      if (next.status === 'approved')
        await this.audit.record(
          {
            event: 'site_fund.approved',
            area: 'site_funds',
            actor: auth,
            projectId: old.projectId,
            entityType: 'site_fund_voucher',
            entityId: id,
            entityLabel: old.number ?? undefined,
            summary: `Approved site fund ${old.number}.`,
          },
          tx,
        );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }

  async returnToDraft(auth: Authenticated, id: string, expected: string, note: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_fund_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.siteFundVoucher.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'SITE_FUND_NOT_FOUND',
          'There is no such site fund voucher.',
        );
      await this.projects.assertVisible(auth, old.projectId);
      if (
        old.status !== 'SUBMITTED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SITE_FUND_STALE',
          'Only a current submitted voucher can be returned.',
        );
      const saved = await tx.siteFundVoucher.update({
        where: { id },
        data: { status: 'DRAFT', updatedAt: new Date() },
      });
      await this.audit.record(
        {
          event: 'site_fund.returned',
          area: 'site_funds',
          actor: auth,
          projectId: old.projectId,
          entityType: 'site_fund_voucher',
          entityId: id,
          entityLabel: old.number ?? undefined,
          summary: `Returned site fund ${old.number}: ${note}`,
        },
        tx,
      );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }

  async issue(auth: Authenticated, id: string, expected: string, note?: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_fund_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.siteFundVoucher.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'SITE_FUND_NOT_FOUND',
          'There is no such site fund voucher.',
        );
      await this.projects.assertVisible(auth, old.projectId);
      if (
        old.status !== 'APPROVED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SITE_FUND_STALE',
          'Only a current approved voucher can be issued.',
        );
      const saved = await tx.siteFundVoucher.update({
        where: { id },
        data: {
          status: 'ISSUED',
          issuedById: auth.user.id,
          issuedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'site_fund.issued',
          area: 'site_funds',
          actor: auth,
          projectId: old.projectId,
          entityType: 'site_fund_voucher',
          entityId: id,
          entityLabel: old.number ?? undefined,
          summary: `Recorded issue of site fund ${old.number}.`,
          details: { amountPaise: old.amountPaise.toString(), note },
        },
        tx,
      );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }

  async settle(auth: Authenticated, id: string, input: SettleSiteFund) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_fund_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.siteFundVoucher.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'SITE_FUND_NOT_FOUND',
          'There is no such site fund voucher.',
        );
      await this.projects.assertVisible(auth, old.projectId);
      if (
        old.status !== 'ISSUED' ||
        old.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SITE_FUND_STALE',
          'Only a current issued voucher can be settled.',
        );
      const spent = input.expenses.reduce((sum, expense) => sum + BigInt(expense.amountPaise), 0n);
      if (spent + BigInt(input.returnedPaise) !== old.amountPaise)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SITE_FUND_UNRECONCILED',
          'Expenses plus returned cash must equal the issued fund amount.',
        );
      await tx.siteFundExpense.createMany({
        data: input.expenses.map((expense, index) => ({
          voucherId: id,
          position: index + 1,
          date: dateOf(expense.date),
          description: expense.description,
          category: expense.category,
          amountPaise: BigInt(expense.amountPaise),
          receiptReference: expense.receiptReference || null,
        })),
      });
      const saved = await tx.siteFundVoucher.update({
        where: { id },
        data: {
          status: 'SETTLED',
          settledOn: dateOf(input.settledOn),
          returnedPaise: BigInt(input.returnedPaise),
          settlementNote: input.note || null,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'site_fund.settled',
          area: 'site_funds',
          actor: auth,
          projectId: old.projectId,
          entityType: 'site_fund_voucher',
          entityId: id,
          entityLabel: old.number ?? undefined,
          summary: `Settled site fund ${old.number}.`,
          details: { spentPaise: spent.toString(), returnedPaise: input.returnedPaise },
        },
        tx,
      );
      return tx.siteFundVoucher.findUniqueOrThrow({ where: { id: saved.id }, include });
    });
    return this.view(row);
  }
}
