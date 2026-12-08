import { DEMO_BOQ_LINES, DEMO_BOQ_PROJECT } from '@erp/shared/demo';
import { estimateLineAmount, rupees } from '@erp/shared';
import { Prisma } from '../../src/generated/prisma/client';
import { type Seed } from './seeds';

/** FAKE cost rates (rupees) per BOQ item for the demo estimate: roughly 80% of the tender rate. */
const DEMO_COST_RATES: Record<string, string> = {
  '1.1': '245',
  '1.2': '130',
  '2.1': '4380',
  '2.2': '6420',
  '2.3': '66.75',
  '2.4': '410',
  '3.1': '4950',
  '3.2': '215',
  '4.1': '11800',
};

/** FAKE extra cost lines that are not in the client's BOQ (site overheads). */
const DEMO_OVERHEADS = [
  {
    description: 'Site office and stores',
    unit: 'LS',
    quantity: '1',
    rate: '1850000',
    code: '01.01',
  },
  {
    description: 'Site staff salaries',
    unit: 'month',
    quantity: '18',
    rate: '420000',
    code: '08.01',
  },
];

/**
 * FAKE Phase 8 data for PRJ-001: estimate V1 (from the demo BOQ, approved by the Director, so it
 * is the budget baseline) and V2 (a copy with more reinforcement steel, waiting for approval).
 */
export function demoEstimatesSeed(): Seed {
  return {
    name: '0009-demo-estimates',
    description: 'A demo budget baseline and a revision waiting for approval (all fake).',
    async run(tx) {
      const project = await tx.project.findUnique({ where: { code: DEMO_BOQ_PROJECT } });
      if (!project) return;
      const policy = await tx.approvalPolicyVersion.findFirst({
        where: { subject: 'estimate' },
        orderBy: { effectiveFrom: 'asc' },
      });
      if (!policy) return;
      const codes = new Map(
        (
          await tx.costCode.findMany({
            where: { OR: [{ projectId: null }, { projectId: project.id }] },
            select: { id: true, code: true },
          })
        ).map((c) => [c.code, c.id]),
      );
      const users = new Map(
        (
          await tx.user.findMany({
            where: { username: { in: ['demo.planning', 'demo.director'] } },
            select: { id: true, username: true, displayName: true },
          })
        ).map((u) => [u.username, u]),
      );
      const planner = users.get('demo.planning');
      const director = users.get('demo.director');

      const baseLines = [
        ...DEMO_BOQ_LINES.filter((l) => l.quantity).map((l) => ({
          itemRef: l.itemRef as string | null,
          description: l.description,
          unit: l.unit ?? 'nos',
          quantity: Number(l.quantity).toFixed(3),
          rate: rupees(DEMO_COST_RATES[l.itemRef] ?? '0'),
          costCode: l.costCode ?? null,
        })),
        ...DEMO_OVERHEADS.map((o) => ({
          itemRef: null,
          description: o.description,
          unit: o.unit,
          quantity: Number(o.quantity).toFixed(3),
          rate: rupees(o.rate),
          costCode: o.code,
        })),
      ];

      const make = async (
        version: number,
        title: string,
        sourceLabel: string,
        lines: typeof baseLines,
        submittedOn: string,
        approvedAt: Date | null,
      ) => {
        const amounts = lines.map((l) => estimateLineAmount(l.quantity, l.rate));
        const estimate = await tx.estimate.create({
          data: {
            projectId: project.id,
            version,
            title,
            source: version === 1 ? 'boq' : 'estimate',
            sourceLabel,
            totalPaise: amounts.reduce((a, b) => a + b, 0n),
            createdById: planner?.id ?? null,
            createdByName: planner?.displayName ?? 'Demo Planning',
          },
        });
        await tx.estimateLine.createMany({
          data: lines.map((l, i) => ({
            estimateId: estimate.id,
            position: i + 1,
            itemRef: l.itemRef,
            description: l.description,
            unit: l.unit,
            quantity: new Prisma.Decimal(l.quantity),
            ratePaise: l.rate,
            amountPaise: amounts[i]!,
            costCodeId: l.costCode ? (codes.get(l.costCode) ?? null) : null,
          })),
        });
        await tx.estimate.update({
          where: { id: estimate.id },
          data: {
            status: 'SUBMITTED',
            round: 1,
            estimateDate: new Date(`${submittedOn}T00:00:00.000Z`),
            approvalPolicyId: policy.id,
            submittedById: planner?.id ?? null,
            submittedByName: planner?.displayName ?? 'Demo Planning',
            submittedAt: new Date(`${submittedOn}T05:00:00.000Z`),
          },
        });
        if (approvedAt && director) {
          await tx.estimateApproval.create({
            data: {
              estimateId: estimate.id,
              round: 1,
              step: 1,
              userId: director.id,
              userName: director.displayName,
              roleKey: 'director',
              roleName: 'Director',
              createdAt: approvedAt,
            },
          });
          await tx.estimate.update({
            where: { id: estimate.id },
            data: { status: 'APPROVED', approvedAt },
          });
        }
      };

      await make(
        1,
        'Cost estimate (demo)',
        'BOQ R0',
        baseLines,
        '2026-11-20',
        new Date('2026-11-21T06:00:00.000Z'),
      );
      // V2: 5% more steel and two more months of site staff.
      await make(
        2,
        'Revised for steel (demo)',
        'Copy of V1',
        baseLines.map((l) =>
          l.itemRef === '2.3'
            ? { ...l, quantity: '347760.000' }
            : l.costCode === '08.01'
              ? { ...l, quantity: '20.000' }
              : l,
        ),
        '2026-12-05',
        null,
      );
    },
  };
}
