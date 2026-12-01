import {
  DEMO_PROJECT_COST_CODES,
  DEMO_PROJECT_DETAILS,
  DEMO_PROJECTS,
  DEMO_STANDARD_COST_CODES,
} from '@erp/shared/demo';
import { costCodeParentCode } from '@erp/shared';
import { type Seed } from './seeds';

const day = (iso: string | null | undefined) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);

/**
 * FAKE project-master details for the demo projects (dates, client, site, blocks), a FAKE demo
 * standard cost-code list and a few project-only codes (Phase 5).
 */
export function demoProjectMasterSeed(): Seed {
  return {
    name: '0006-demo-project-master',
    description: 'Demo project dates, blocks and a demo cost-code list.',
    async run(tx) {
      const ids = new Map<string, string>();
      for (const p of DEMO_PROJECTS) {
        const d = DEMO_PROJECT_DETAILS[p.code];
        const row = await tx.project.findUnique({ where: { code: p.code } });
        if (!row || !d) continue;
        ids.set(p.code, row.id);
        await tx.project.update({
          where: { id: row.id },
          data: {
            stateCode: d.stateCode,
            clientName: d.clientName,
            siteAddress: d.siteAddress,
            estimatedStart: day(p.estimatedStart),
            estimatedCompletion: day(p.estimatedCompletion),
            actualStart: day(d.actualStart),
            actualCompletion: day(d.actualCompletion),
            statusNote: d.statusNote,
          },
        });
        await tx.projectBlock.createMany({
          data: d.blocks.map((b, i) => ({ projectId: row.id, ...b, sortOrder: i })),
        });
      }
      const standard = new Map<string, string>();
      for (const c of DEMO_STANDARD_COST_CODES) {
        const parent = costCodeParentCode(c.code);
        const row = await tx.costCode.create({
          data: {
            code: c.code,
            name: c.name,
            unit: c.unit ?? null,
            parentId: parent ? standard.get(parent)! : null,
          },
        });
        standard.set(c.code, row.id);
      }
      for (const [projectCode, codes] of Object.entries(DEMO_PROJECT_COST_CODES)) {
        const projectId = ids.get(projectCode);
        if (!projectId) continue;
        for (const c of codes) {
          const parent = costCodeParentCode(c.code);
          await tx.costCode.create({
            data: {
              projectId,
              code: c.code,
              name: c.name,
              unit: c.unit ?? null,
              parentId: parent ? standard.get(parent)! : null,
            },
          });
        }
      }
    },
  };
}
