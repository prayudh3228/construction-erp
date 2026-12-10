import { DEMO_RFQS } from '@erp/shared/demo';
import { type Seed } from './seeds';

/**
 * Q13 (10-12-2026): a line awarded to a vendor that is not the lowest needs the Director. The
 * demo award with such a line was made by demo.purchase on databases seeded before this rule;
 * record it as the Director's (fresh databases already seed it that way).
 */
export function demoRfqDirectorSeed(): Seed {
  return {
    name: '0015-demo-rfq-award-director',
    description: 'The demo award with a line not to the lowest is the Director’s (all fake).',
    async run(tx) {
      const director = await tx.user.findUnique({ where: { username: 'demo.director' } });
      if (!director) return;
      const titles = DEMO_RFQS.filter((r) => r.award?.by === 'demo.director').map((r) => r.title);
      await tx.rfq.updateMany({
        where: {
          title: { in: titles },
          status: 'AWARDED',
          awardedByName: 'Demo Purchase',
          awards: { some: { lowest: false } },
        },
        data: { awardedById: director.id, awardedByName: director.displayName },
      });
    },
  };
}
