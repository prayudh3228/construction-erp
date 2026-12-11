import { type Seed } from './seeds';

/** Invented leads and units for exercising the development Sales screens. */
export function demoSalesSeed(): Seed {
  return {
    name: '0023-demo-sales',
    description: 'Fake development project leads and saleable units.',
    async run(tx) {
      const project = await tx.project.findUnique({ where: { code: 'PRJ-002' } });
      if (!project) return;
      const salesUser = await tx.user.findUnique({ where: { username: 'demo.sales' } });
      const actor = salesUser?.displayName ?? 'Demo Sales';
      await tx.salesUnit.upsert({
        where: { projectId_code: { projectId: project.id, code: 'A-101' } },
        create: {
          projectId: project.id,
          code: 'A-101',
          unitType: 'Apartment',
          area: '2 BHK · 980 sq ft',
          pricePaise: 825000000n,
          createdById: salesUser?.id ?? project.createdById ?? project.id,
          createdByName: actor,
        },
        update: {},
      });
      await tx.salesUnit.upsert({
        where: { projectId_code: { projectId: project.id, code: 'A-102' } },
        create: {
          projectId: project.id,
          code: 'A-102',
          unitType: 'Apartment',
          area: '3 BHK · 1,240 sq ft',
          pricePaise: 1125000000n,
          createdById: salesUser?.id ?? project.createdById ?? project.id,
          createdByName: actor,
        },
        update: {},
      });
      const existing = await tx.salesLead.findFirst({
        where: { projectId: project.id, name: 'Riya Demo' },
      });
      if (!existing) {
        await tx.salesLead.create({
          data: {
            projectId: project.id,
            name: 'Riya Demo',
            source: 'Website',
            status: 'CONTACTED',
            expectedBudgetPaise: 900000000n,
            note: 'Fake lead for workflow review.',
            createdById: salesUser?.id ?? project.id,
            createdByName: actor,
          },
        });
      }
    },
  };
}
