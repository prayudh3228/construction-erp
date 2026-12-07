import { DEMO_BOQ_LINES, DEMO_BOQ_PROJECT, DEMO_INTAKES } from '@erp/shared/demo';
import {
  boqLineAmount,
  counterPeriod,
  formatDocumentNumber,
  headingLevel,
  rupees,
} from '@erp/shared';
import { Prisma } from '../../src/generated/prisma/client';
import { type Seed } from './seeds';

/**
 * FAKE Phase 7 data: default folders for every project that has none (projects seeded after the
 * migration), four demo intakes (open, approved, declined) and an approved demo BOQ R0 for
 * PRJ-001 with rates.
 */
export function demoDocumentsSeed(): Seed {
  return {
    name: '0008-demo-documents',
    description: 'Default folders for seeded projects, demo intakes and a demo BOQ (all fake).',
    async run(tx) {
      const settings = await tx.documentSettings.findUnique({ where: { id: 1 } });
      const folders = settings?.defaultFolders ?? [];
      for (const p of await tx.project.findMany({ select: { id: true } })) {
        if (await tx.documentFolder.count({ where: { projectId: p.id } })) continue;
        await tx.documentFolder.createMany({
          data: folders.map((name) => ({ projectId: p.id, name })),
        });
      }

      const parties = new Map(
        (await tx.party.findMany({ select: { id: true, tallyName: true } })).map((p) => [
          p.tallyName,
          p.id,
        ]),
      );
      for (const i of DEMO_INTAKES) {
        // The same numbers the application would give (intake series, per financial year).
        const period = counterPeriod('yearly', i.receivedOn);
        const [counter] = await tx.$queryRaw<{ last_value: bigint }[]>`
          INSERT INTO number_counters (series_key, period, scope_key, last_value)
          VALUES ('intake', ${period}, 'company', 1)
          ON CONFLICT (series_key, period, scope_key)
          DO UPDATE SET last_value = number_counters.last_value + 1
          RETURNING last_value`;
        const number = formatDocumentNumber('INT/{FY}/{SEQ:4}', {
          date: i.receivedOn,
          sequence: Number(counter!.last_value),
        });
        await tx.$executeRaw`INSERT INTO issued_numbers (series_key, number) VALUES ('intake', ${number})`;
        const decided = i.status === 'approved' || i.status === 'declined';
        await tx.projectIntake.create({
          data: {
            number,
            title: i.title,
            type: i.type === 'development' ? 'DEVELOPMENT' : 'CONTRACT',
            source: i.source,
            status:
              i.status === 'approved' ? 'APPROVED' : i.status === 'declined' ? 'DECLINED' : 'OPEN',
            receivedOn: new Date(`${i.receivedOn}T00:00:00.000Z`),
            dueOn: i.dueOn ? new Date(`${i.dueOn}T00:00:00.000Z`) : null,
            city: i.city,
            stateCode: i.stateCode,
            clientName: i.clientName,
            clientPartyId: i.clientParty ? (parties.get(i.clientParty) ?? null) : null,
            estimatedValue:
              i.estimatedValueRupees === null ? null : BigInt(i.estimatedValueRupees) * 100n,
            scope: i.scope,
            decisionNote: i.decisionNote,
            decidedAt: decided ? new Date(`${i.receivedOn}T10:00:00.000Z`) : null,
            decidedByName: decided ? 'Demo Director' : null,
            createdByName: 'Demo Planning',
          },
        });
      }

      const project = await tx.project.findUnique({ where: { code: DEMO_BOQ_PROJECT } });
      if (!project) return;
      const codes = new Map(
        (
          await tx.costCode.findMany({
            where: { OR: [{ projectId: null }, { projectId: project.id }] },
            select: { id: true, code: true },
          })
        ).map((c) => [c.code, c.id]),
      );
      const boq = await tx.boq.create({
        data: {
          projectId: project.id,
          revision: 0,
          title: 'Tender BOQ (demo)',
          status: 'DRAFT',
          sourceFileName: 'demo-boq.xlsx',
          createdByName: 'Demo Planning',
        },
      });
      await tx.boqItem.createMany({
        data: DEMO_BOQ_LINES.map((l, index) => {
          const heading = !l.quantity;
          const rate = l.rate ? rupees(l.rate) : null;
          const quantity = l.quantity ? Number(l.quantity).toFixed(3) : null;
          return {
            boqId: boq.id,
            position: index + 1,
            kind: heading ? 'heading' : 'item',
            level: heading ? headingLevel(l.itemRef) : null,
            itemRef: l.itemRef,
            description: l.description,
            unit: heading ? null : (l.unit ?? null),
            quantity: quantity === null ? null : new Prisma.Decimal(quantity),
            ratePaise: rate,
            amountPaise: rate !== null && quantity !== null ? boqLineAmount(quantity, rate) : null,
            costCodeId: !heading && l.costCode ? (codes.get(l.costCode) ?? null) : null,
          };
        }),
      });
      await tx.boq.update({
        where: { id: boq.id },
        data: {
          status: 'APPROVED',
          approvedAt: new Date('2026-11-15T06:00:00.000Z'),
          approvedByName: 'Demo Director',
        },
      });
    },
  };
}
