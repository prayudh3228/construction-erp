import { DEMO_PROJECTS, DEMO_PROJECT_ASSIGNMENTS } from '@erp/shared/demo';
import { type Seed } from './seeds';

/**
 * FAKE demo projects (invented names and cities) and which demo users are assigned to which, so
 * project assignment can be reviewed: demo.site sees two sites, demo.sales only development
 * projects, Admin and Director see everything through their role.
 */
export function demoProjectsSeed(): Seed {
  return {
    name: '0004-demo-projects',
    description: 'Demo projects and project assignments for the demo users.',
    async run(tx) {
      const ids = new Map<string, string>();
      for (const p of DEMO_PROJECTS) {
        const row = await tx.project.create({
          data: {
            code: p.code,
            name: p.name,
            type: p.type === 'development' ? 'DEVELOPMENT' : 'CONTRACT',
            status: p.status.toUpperCase() as 'PLANNED' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED',
            city: p.city,
          },
        });
        ids.set(p.code, row.id);
      }
      for (const [username, codes] of Object.entries(DEMO_PROJECT_ASSIGNMENTS)) {
        const user = await tx.user.findUnique({ where: { username } });
        if (!user) continue;
        await tx.projectAssignment.createMany({
          data: codes.map((code) => ({ userId: user.id, projectId: ids.get(code)! })),
        });
      }
    },
  };
}
