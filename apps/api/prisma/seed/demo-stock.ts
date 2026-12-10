import { type Seed } from './seeds';

/** FAKE single store per demo project; companies can replace or add locations in the app. */
export function demoStockSeed(): Seed {
  return {
    name: '0017-demo-stock-locations',
    description: 'One fake main store location per demo project.',
    async run(tx) {
      const projects = await tx.project.findMany({ select: { id: true, code: true } });
      for (const project of projects) {
        await tx.stockLocation.upsert({
          where: { projectId_code: { projectId: project.id, code: 'MAIN' } },
          create: { projectId: project.id, code: 'MAIN', name: `${project.code} Main Store` },
          update: {},
        });
      }
    },
  };
}
