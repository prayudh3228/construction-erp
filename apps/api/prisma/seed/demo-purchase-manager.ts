import { DEMO_ACCOUNTS, DEMO_PROJECT_ASSIGNMENTS } from '@erp/shared/demo';
import { hashPassword } from '../../src/auth/password-hasher';
import { type Seed } from './seeds';

const NEW_USERS = ['demo.purchasemgr'];

/**
 * FAKE demo Purchase manager (Q14: Purchase approves purchase orders, and the person who raised
 * an order never approves it), with project assignments. A fresh database already has the user
 * from the demo users seed, so this only fills in what is missing.
 */
export function demoPurchaseManagerSeed(): Seed {
  return {
    name: '0024-demo-purchase-manager',
    description: 'Demo Purchase manager who approves demo purchase orders, with assignments.',
    async run(tx) {
      const password = process.env.DEMO_USER_PASSWORD;
      if (!password)
        throw new Error('Set DEMO_USER_PASSWORD (see .env.example) to seed demo users');
      const passwordHash = await hashPassword(
        password,
        Number(process.env.PASSWORD_HASH_COST ?? 17),
      );
      const now = new Date();
      for (const username of NEW_USERS) {
        const account = DEMO_ACCOUNTS.find((a) => a.username === username)!;
        let user = await tx.user.findUnique({ where: { username } });
        user ??= await tx.user.create({
          data: {
            username,
            displayName: account.displayName,
            roleKey: account.role,
            email: `${username}@example.com`,
            passwordHash,
            passwordChangedAt: now,
          },
        });
        const projects = await tx.project.findMany({
          where: { code: { in: [...(DEMO_PROJECT_ASSIGNMENTS[username] ?? [])] } },
          select: { id: true },
        });
        await tx.projectAssignment.createMany({
          data: projects.map((p) => ({ userId: user.id, projectId: p.id })),
          skipDuplicates: true,
        });
      }
    },
  };
}
