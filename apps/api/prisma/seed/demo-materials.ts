import { DEMO_MATERIALS } from '@erp/shared/demo';
import { type Seed } from './seeds';

/** FAKE starting material list (Q12): the stores will share the real one later. */
export function demoMaterialsSeed(): Seed {
  return {
    name: '0013-demo-materials',
    description: 'Demo material list with units, for picking indent lines (all fake).',
    async run(tx) {
      const existing = await tx.material.findMany({ select: { name: true } });
      const have = new Set(existing.map((m) => m.name.trim().toLowerCase()));
      await tx.material.createMany({
        data: DEMO_MATERIALS.filter((m) => !have.has(m.name.toLowerCase())).map((m) => ({
          name: m.name,
          unit: m.unit,
          category: m.category,
        })),
      });
    },
  };
}
