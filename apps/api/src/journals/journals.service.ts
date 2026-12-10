import { HttpStatus, Injectable } from '@nestjs/common';
import {
  approvalState,
  toIsoDateInIndia,
  type CreateJournal,
  type JournalView,
  type TrialBalanceRow,
  type UpdateJournalAccounts,
  type IsoDate,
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
  lines: {
    include: {
      account: true,
      project: { select: { code: true } },
      costCode: { select: { code: true } },
    },
    orderBy: { position: 'asc' as const },
  },
  approvals: { orderBy: [{ round: 'asc' as const }, { step: 'asc' as const }] },
};
type JournalRow = Prisma.ManualJournalGetPayload<{ include: typeof include }>;
const dateOf = (d: IsoDate) => new Date(`${d}T00:00:00.000Z`);

@Injectable()
export class JournalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly numbering: NumberingService,
    private readonly approvals: ApprovalRulesService,
    private readonly audit: AuditService,
  ) {}

  private view(row: JournalRow): JournalView {
    return {
      id: row.id,
      number: row.number,
      date: toIsoDateInIndia(row.date),
      reference: row.reference,
      narration: row.narration,
      totalPaise: row.totalPaise.toString(),
      status: row.status.toLowerCase() as JournalView['status'],
      updatedAt: row.updatedAt.toISOString(),
      lines: row.lines.map((l) => ({
        id: l.id,
        accountId: l.accountId,
        accountCode: l.account.code,
        accountName: l.account.name,
        memo: l.memo ?? undefined,
        projectId: l.projectId ?? undefined,
        projectCode: l.project?.code ?? null,
        costCodeId: l.costCodeId ?? undefined,
        costCode: l.costCode?.code ?? null,
        debitPaise: l.debitPaise.toString(),
        creditPaise: l.creditPaise.toString(),
      })),
    };
  }

  async accounts(activeOnly = true) {
    return this.prisma.journalAccount.findMany({
      where: activeOnly ? { active: true } : undefined,
      orderBy: [{ code: 'asc' }],
    });
  }

  async updateAccounts(auth: Authenticated, req: UpdateJournalAccounts) {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.journalAccount.findMany();
      const byId = new Map(existing.map((x) => [x.id, x]));
      const incomingIds = new Set(req.accounts.flatMap((a) => (a.id ? [a.id] : [])));
      if ([...incomingIds].some((id) => !byId.has(id)))
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'JOURNAL_ACCOUNT_NOT_FOUND',
          'Reload the chart before saving.',
        );
      const normalized = req.accounts.map((a) => ({
        ...a,
        code: a.code.trim(),
        name: a.name.trim(),
      }));
      const codes = new Set(normalized.map((a) => a.code.toLocaleLowerCase('en-IN')));
      if (codes.size !== normalized.length)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'JOURNAL_ACCOUNT_DUPLICATE',
          'Account codes must be unique.',
        );
      const result = [];
      for (const item of normalized) {
        if (item.id)
          result.push(
            await tx.journalAccount.update({
              where: { id: item.id },
              data: {
                code: item.code,
                name: item.name,
                type: item.type.toUpperCase() as never,
                active: item.active,
              },
            }),
          );
        else
          result.push(
            await tx.journalAccount.create({
              data: {
                code: item.code,
                name: item.name,
                type: item.type.toUpperCase() as never,
                active: item.active,
              },
            }),
          );
      }
      // Omitted accounts are retained so journal history cannot lose its chart references.
      await this.audit.record(
        {
          event: 'journal.accounts_updated',
          area: 'journals',
          actor: auth,
          entityType: 'journal_accounts',
          summary: 'Updated the chart of accounts.',
          details: { count: result.length },
        },
        tx,
      );
      return result;
    });
    return result.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      type: a.type.toLowerCase(),
      active: a.active,
    }));
  }

  private async checkedLines(auth: Authenticated, lines: CreateJournal['lines']) {
    const ids = [...new Set(lines.map((l) => l.accountId))];
    const accounts = await this.prisma.journalAccount.findMany({
      where: { id: { in: ids }, active: true },
      select: { id: true },
    });
    if (accounts.length !== ids.length)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'JOURNAL_ACCOUNT_INACTIVE',
        'Choose active accounts from the chart.',
      );
    const projects = new Set<string>();
    for (const line of lines) {
      if (line.projectId) {
        await this.projects.assertVisible(auth, line.projectId);
        projects.add(line.projectId);
      }
      if (line.costCodeId) {
        const code = await this.prisma.costCode.findUnique({
          where: { id: line.costCodeId },
          select: { projectId: true },
        });
        if (!code || (code.projectId && code.projectId !== line.projectId))
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'JOURNAL_COST_CODE_INVALID',
            'Choose a cost code belonging to the selected project.',
          );
      }
    }
    return projects;
  }

  private async assertRowProjectsVisible(auth: Authenticated, row: JournalRow) {
    for (const projectId of new Set(
      row.lines.map((line) => line.projectId).filter((id): id is string => Boolean(id)),
    )) {
      await this.projects.assertVisible(auth, projectId);
    }
  }

  private async saveLines(tx: Prisma.TransactionClient, id: string, lines: CreateJournal['lines']) {
    await tx.journalLine.deleteMany({ where: { journalId: id } });
    await tx.journalLine.createMany({
      data: lines.map((l, i) => ({
        journalId: id,
        position: i + 1,
        accountId: l.accountId,
        memo: l.memo || null,
        projectId: l.projectId || null,
        costCodeId: l.costCodeId || null,
        debitPaise: BigInt(l.debitPaise),
        creditPaise: BigInt(l.creditPaise),
      })),
    });
  }

  async list(
    auth: Authenticated,
    filters: { projectId?: string; status?: string; from?: IsoDate; to?: IsoDate },
  ): Promise<JournalView[]> {
    if (filters.projectId) await this.projects.assertVisible(auth, filters.projectId);
    const rows = await this.prisma.manualJournal.findMany({
      where: {
        ...(filters.status ? { status: filters.status.toUpperCase() as never } : {}),
        ...(filters.from || filters.to
          ? {
              date: {
                ...(filters.from ? { gte: dateOf(filters.from) } : {}),
                ...(filters.to ? { lte: dateOf(filters.to) } : {}),
              },
            }
          : {}),
        ...(filters.projectId ? { lines: { some: { projectId: filters.projectId } } } : {}),
      },
      include,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const visible = [];
    for (const row of rows) {
      try {
        await this.assertRowProjectsVisible(auth, row);
        visible.push(this.view(row));
      } catch {
        /* inaccessible project entries are hidden as not found */
      }
    }
    return visible;
  }

  async create(auth: Authenticated, req: CreateJournal): Promise<JournalView> {
    await this.checkedLines(auth, req.lines);
    const total = req.lines.reduce((n, l) => n + BigInt(l.debitPaise), 0n);
    const row = await this.prisma.$transaction(async (tx) => {
      const journal = await tx.manualJournal.create({
        data: {
          date: dateOf(req.date),
          reference: req.reference || null,
          narration: req.narration,
          totalPaise: total,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await this.saveLines(tx, journal.id, req.lines);
      await this.audit.record(
        {
          event: 'journal.created',
          area: 'journals',
          actor: auth,
          entityType: 'manual_journal',
          entityId: journal.id,
          summary: 'Created a draft journal.',
          details: { totalPaise: total.toString() },
        },
        tx,
      );
      return tx.manualJournal.findUniqueOrThrow({ where: { id: journal.id }, include });
    });
    return this.view(row);
  }

  async update(
    auth: Authenticated,
    id: string,
    expected: string,
    req: CreateJournal,
  ): Promise<JournalView> {
    await this.checkedLines(auth, req.lines);
    const total = req.lines.reduce((n, l) => n + BigInt(l.debitPaise), 0n);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manual_journals WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.manualJournal.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'JOURNAL_NOT_FOUND', 'There is no such journal.');
      if (
        old.status !== 'DRAFT' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'JOURNAL_STALE',
          'Only a current draft journal can be changed.',
        );
      const updated = await tx.manualJournal.update({
        where: { id },
        data: {
          date: dateOf(req.date),
          reference: req.reference || null,
          narration: req.narration,
          totalPaise: total,
          updatedAt: new Date(),
        },
      });
      await this.saveLines(tx, id, req.lines);
      await this.audit.record(
        {
          event: 'journal.updated',
          area: 'journals',
          actor: auth,
          entityType: 'manual_journal',
          entityId: id,
          summary: 'Changed a draft journal.',
        },
        tx,
      );
      return tx.manualJournal.findUniqueOrThrow({ where: { id: updated.id }, include });
    });
    return this.view(row);
  }

  async submit(auth: Authenticated, id: string, expected: string): Promise<JournalView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manual_journals WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.manualJournal.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'JOURNAL_NOT_FOUND', 'There is no such journal.');
      if (
        old.status !== 'DRAFT' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'JOURNAL_STALE',
          'Only a current draft journal can be submitted.',
        );
      await this.assertRowProjectsVisible(auth, old);
      const date = toIsoDateInIndia(old.date);
      const policy = await this.approvals.policyOn('journal', date as IsoDate, tx);
      const number =
        old.number ?? (await this.numbering.next(tx, 'journal', { date: date as IsoDate }));
      const updated = await tx.manualJournal.update({
        where: { id },
        data: {
          number,
          status: 'SUBMITTED',
          approvalPolicyId: policy.id,
          routeAmountPaise: old.totalPaise,
          round: old.round + 1,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          submittedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'journal.submitted',
          area: 'journals',
          actor: auth,
          entityType: 'manual_journal',
          entityId: id,
          entityLabel: number,
          summary: `Submitted journal ${number} for approval.`,
        },
        tx,
      );
      return tx.manualJournal.findUniqueOrThrow({ where: { id: updated.id }, include });
    });
    return this.view(row);
  }

  async approve(
    auth: Authenticated,
    id: string,
    expected: string,
    note: string,
  ): Promise<JournalView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manual_journals WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.manualJournal.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'JOURNAL_NOT_FOUND', 'There is no such journal.');
      if (
        old.status !== 'SUBMITTED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString() ||
        old.routeAmountPaise === null
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'JOURNAL_STALE',
          'Only a current submitted journal can be approved.',
        );
      await this.assertRowProjectsVisible(auth, old);
      const date = toIsoDateInIndia(old.date) as IsoDate;
      const given = old.approvals.filter((a) => a.round === old.round);
      const ctx = {
        makerUserId: old.createdById,
        approvals: given.map((a) => ({ userId: a.userId, roleKey: a.roleKey })),
      };
      await this.approvals.assertMayApprove(
        auth,
        'journal',
        old.routeAmountPaise as Paise,
        date,
        ctx,
        tx,
      );
      const policy = await this.approvals.policyOn('journal', date, tx);
      const next = approvalState(policy.policy, old.routeAmountPaise as Paise, {
        ...ctx,
        approvals: [...ctx.approvals, { userId: auth.user.id, roleKey: auth.role.key }],
      });
      await tx.manualJournalApproval.create({
        data: {
          journalId: id,
          round: old.round,
          step: given.length + 1,
          userId: auth.user.id,
          userName: auth.user.displayName,
          roleKey: auth.role.key,
          roleName: auth.role.name,
          note,
        },
      });
      const updated = await tx.manualJournal.update({
        where: { id },
        data: {
          ...(next.status === 'approved'
            ? {
                status: 'APPROVED',
                approvedById: auth.user.id,
                approvedByName: auth.user.displayName,
                approvedAt: new Date(),
              }
            : {}),
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: next.status === 'approved' ? 'journal.approved' : 'journal.approval_given',
          area: 'journals',
          actor: auth,
          entityType: 'manual_journal',
          entityId: id,
          entityLabel: old.number ?? undefined,
          summary:
            next.status === 'approved'
              ? `Approved journal ${old.number}.`
              : `Recorded an approval for journal ${old.number}.`,
        },
        tx,
      );
      return tx.manualJournal.findUniqueOrThrow({ where: { id: updated.id }, include });
    });
    return this.view(row);
  }

  async returnToDraft(
    auth: Authenticated,
    id: string,
    expected: string,
    note: string,
  ): Promise<JournalView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manual_journals WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.manualJournal.findUnique({ where: { id }, include });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'JOURNAL_NOT_FOUND', 'There is no such journal.');
      if (
        old.status !== 'SUBMITTED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'JOURNAL_STALE',
          'Only a current submitted journal can be returned.',
        );
      await this.assertRowProjectsVisible(auth, old);
      const updated = await tx.manualJournal.update({
        where: { id },
        data: { status: 'DRAFT', updatedAt: new Date() },
      });
      await this.audit.record(
        {
          event: 'journal.returned',
          area: 'journals',
          actor: auth,
          entityType: 'manual_journal',
          entityId: id,
          entityLabel: old.number ?? undefined,
          summary: `Returned journal ${old.number} to draft: ${note}.`,
        },
        tx,
      );
      return tx.manualJournal.findUniqueOrThrow({ where: { id: updated.id }, include });
    });
    return this.view(row);
  }

  async trialBalance(
    auth: Authenticated,
    from: IsoDate,
    to: IsoDate,
  ): Promise<{ rows: TrialBalanceRow[]; debitTotalPaise: string; creditTotalPaise: string }> {
    const grouped = await this.prisma.journalLine.groupBy({
      by: ['accountId'],
      where: {
        journal: { status: 'APPROVED', date: { gte: dateOf(from), lte: dateOf(to) } },
        ...(auth.role.allProjects
          ? {}
          : {
              OR: [
                { projectId: null },
                { project: { assignments: { some: { userId: auth.user.id } } } },
              ],
            }),
      },
      _sum: { debitPaise: true, creditPaise: true },
    });
    const accounts = await this.prisma.journalAccount.findMany({
      where: { id: { in: grouped.map((g) => g.accountId) } },
    });
    const rows = grouped
      .map((g) => {
        const a = accounts.find((x) => x.id === g.accountId)!;
        return {
          accountId: a.id,
          code: a.code,
          name: a.name,
          type: a.type.toLowerCase() as TrialBalanceRow['type'],
          debitPaise: (g._sum.debitPaise ?? 0n).toString(),
          creditPaise: (g._sum.creditPaise ?? 0n).toString(),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code));
    const debitTotalPaise = rows.reduce((n, r) => n + BigInt(r.debitPaise), 0n).toString();
    const creditTotalPaise = rows.reduce((n, r) => n + BigInt(r.creditPaise), 0n).toString();
    return { rows, debitTotalPaise, creditTotalPaise };
  }
}
