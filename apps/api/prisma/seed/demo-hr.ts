import { type Seed } from './seeds';

/** Fake employee records only. Replace them with the verified employee list before go-live. */
export function demoHrSeed(): Seed {
  return {
    name: '0022-demo-hr',
    description: 'Fake employees and sample attendance/leave records.',
    async run(tx) {
      const rows = [
        {
          code: 'EMP-DEMO-001',
          name: 'Aarav Demo',
          department: 'Site',
          designation: 'Site engineer',
          user: 'demo.newstarter',
        },
        {
          code: 'EMP-DEMO-002',
          name: 'Mira Demo',
          department: 'Human Resources',
          designation: 'HR officer',
          user: 'demo.hr',
        },
      ];
      for (const row of rows) {
        const user = await tx.user.findUnique({ where: { username: row.user } });
        await tx.employee.upsert({
          where: { code: row.code },
          create: {
            code: row.code,
            name: row.name,
            department: row.department,
            designation: row.designation,
            joinedOn: new Date('2026-04-01T00:00:00.000Z'),
            userId: user?.id ?? null,
          },
          update: {},
        });
      }
    },
  };
}
