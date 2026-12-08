import { DEMO_INDENTS } from '@erp/shared/demo';
import {
  approvalRoute,
  financialYearOf,
  indentAmountsByCode,
  indentBudgetCheck,
  indentLineAmount,
  indentRouteAmount,
  type Paise,
  rupees,
} from '@erp/shared';
import { Prisma } from '../../src/generated/prisma/client';
import { type Seed } from './seeds';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** 11:00 in India on a day. */
const morning = (iso: string) => new Date(`${iso}T05:30:00.000Z`);

/**
 * FAKE Phase 10 data: indents on PRJ-001 (approved, waiting for Planning, over budget and
 * waiting for the Director, returned, rejected, a draft), numbered in order of submission and
 * checked against the PRJ-001 budget baseline the way the API does it.
 */
export function demoIndentsSeed(): Seed {
  return {
    name: '0012-demo-indents',
    description: 'Demo indents in every state, with budget checks and approvals (all fake).',
    async run(tx) {
      const policy = await tx.approvalPolicyVersion.findFirst({
        where: { subject: 'indent' },
        orderBy: { effectiveFrom: 'asc' },
        include: { levels: { orderBy: { position: 'asc' } } },
      });
      if (!policy) return;
      const rules = {
        mode: policy.mode as 'single' | 'chain',
        selfApproval: policy.selfApproval,
        levels: policy.levels.map((l) => ({
          roleKey: l.roleKey,
          upTo: l.upToPaise as Paise | null,
        })),
      };
      const users = new Map(
        (
          await tx.user.findMany({
            where: { username: { startsWith: 'demo.' } },
            include: { role: { select: { name: true } } },
          })
        ).map((u) => [u.username, u]),
      );
      // In order of submission (drafts last), so numbers and committed amounts come out right.
      const ordered = [...DEMO_INDENTS].sort((a, b) =>
        (a.submittedOn ?? '9999').localeCompare(b.submittedOn ?? '9999'),
      );
      const sequence = new Map<string, number>();
      for (const d of ordered) {
        const project = await tx.project.findUnique({ where: { code: d.projectCode } });
        const raiser = users.get(d.raisedBy);
        if (!project || !raiser) continue;
        const block = d.block
          ? await tx.projectBlock.findFirst({ where: { projectId: project.id, code: d.block } })
          : null;
        const codes = new Map(
          (
            await tx.costCode.findMany({
              where: { OR: [{ projectId: null }, { projectId: project.id }] },
              select: { id: true, code: true, name: true },
            })
          ).map((c) => [c.code, c]),
        );
        const lines = d.lines.map((l, i) => {
          const rate = l.rate === '' ? null : rupees(l.rate);
          const quantity = Number(l.quantity).toFixed(3);
          return {
            position: i + 1,
            description: l.description,
            unit: l.unit,
            quantity: new Prisma.Decimal(quantity),
            ratePaise: rate,
            amountPaise: rate === null ? null : indentLineAmount(quantity, rate),
            costCodeId: codes.get(l.costCode)?.id ?? null,
            remarks: l.remarks ?? null,
          };
        });
        const total = lines.reduce((s, l) => s + (l.amountPaise ?? 0n), 0n) as Paise;
        const createdAt = morning(d.submittedOn ?? '2026-12-08');
        const indent = await tx.indent.create({
          data: {
            projectId: project.id,
            blockId: block?.id ?? null,
            priority: d.priority === 'urgent' ? 'URGENT' : 'NORMAL',
            requiredBy: day(d.requiredBy),
            purpose: d.purpose,
            totalPaise: total,
            createdById: raiser.id,
            createdByName: raiser.displayName,
            createdAt,
            updatedAt: createdAt,
          },
        });
        await tx.indentLine.createMany({ data: lines.map((l) => ({ ...l, indentId: indent.id })) });
        if (!d.submittedOn) continue;

        // The budget check as the API does it: baseline less other live indents.
        const baseline = await tx.estimate.findFirst({
          where: { projectId: project.id, status: 'APPROVED' },
          include: { lines: true },
        });
        const budget = new Map<string, Paise>();
        for (const l of baseline?.lines ?? []) {
          if (l.costCodeId && l.amountPaise !== null) {
            budget.set(l.costCodeId, ((budget.get(l.costCodeId) ?? 0n) + l.amountPaise) as Paise);
          }
        }
        const mine = indentAmountsByCode(
          lines.map((l) => ({ costCodeId: l.costCodeId, amount: l.amountPaise as Paise | null })),
        );
        const committedRows = await tx.indentLine.groupBy({
          by: ['costCodeId'],
          where: {
            indent: {
              projectId: project.id,
              status: { in: ['SUBMITTED', 'APPROVED'] },
              id: { not: indent.id },
            },
          },
          _sum: { amountPaise: true },
        });
        const committed = new Map(
          committedRows
            .filter((r) => r.costCodeId)
            .map((r) => [r.costCodeId!, (r._sum.amountPaise ?? 0n) as Paise]),
        );
        const check = indentBudgetCheck(mine, budget, committed, baseline !== null);
        const byId = new Map([...codes.values()].map((c) => [c.id, c]));
        const stored = {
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
        const routeAmount = indentRouteAmount(rules, total, check.overBudget, 'top_approver');

        const fy = financialYearOf(d.submittedOn).label;
        const key = `${project.id}:${fy}`;
        const next = (sequence.get(key) ?? 0) + 1;
        sequence.set(key, next);
        const number = `IND/${project.code}/${fy}/${String(next).padStart(4, '0')}`;
        await tx.$executeRaw`
          INSERT INTO number_counters (series_key, period, scope_key, last_value)
          VALUES ('indent', ${fy}, ${project.id}, ${next})
          ON CONFLICT (series_key, period, scope_key) DO UPDATE SET last_value = ${next}`;
        await tx.issuedNumber.create({
          data: { seriesKey: 'indent', number, issuedAt: morning(d.submittedOn) },
        });
        await tx.indent.update({
          where: { id: indent.id },
          data: {
            status: 'SUBMITTED',
            number,
            round: 1,
            indentDate: day(d.submittedOn),
            approvalPolicyId: policy.id,
            routeAmountPaise: routeAmount,
            overBudget: check.overBudget,
            overBudgetReason: check.overBudget
              ? (d.overBudgetReason ?? 'Budget revision to follow.')
              : null,
            budgetCheck: stored as unknown as Prisma.InputJsonValue,
            submittedById: raiser.id,
            submittedByName: raiser.displayName,
            submittedAt: morning(d.submittedOn),
          },
        });
        const decider = d.decidedBy ? users.get(d.decidedBy) : undefined;
        if (!decider || !d.decidedOn) continue;
        const at = morning(d.decidedOn);
        if (d.state === 'approved') {
          // Only the first step: the demo limits are single-step.
          const roleKeys = approvalRoute(rules, routeAmount)[0]?.roleKeys ?? [];
          if (!roleKeys.includes(decider.roleKey)) continue;
          await tx.indentApproval.create({
            data: {
              indentId: indent.id,
              round: 1,
              step: 1,
              userId: decider.id,
              userName: decider.displayName,
              roleKey: decider.roleKey,
              roleName: decider.role.name,
              createdAt: at,
            },
          });
          await tx.indent.update({
            where: { id: indent.id },
            data: { status: 'APPROVED', approvedAt: at, updatedAt: at },
          });
        } else if (d.state === 'returned') {
          await tx.indent.update({
            where: { id: indent.id },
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
              reason: d.reason ?? null,
              updatedAt: at,
            },
          });
        } else if (d.state === 'rejected') {
          await tx.indent.update({
            where: { id: indent.id },
            data: {
              status: 'REJECTED',
              closedById: decider.id,
              closedByName: decider.displayName,
              closedAt: at,
              reason: d.reason ?? null,
              updatedAt: at,
            },
          });
        }
      }
    },
  };
}
