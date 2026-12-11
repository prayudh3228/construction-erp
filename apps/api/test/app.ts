import { type INestApplication, type Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { CLOCK, type Clock } from '../src/auth/clock';
import { configureApp } from '../src/app.setup';
import { ENV } from '../src/config/config.module';
import { type Env, loadEnv } from '../src/config/env';

/** Boot the real app (same wiring as main.ts) with optional env overrides. */
export async function createTestApp(
  overrides: Partial<Env> = {},
  options: { clock?: Clock; controllers?: Type[] } = {},
): Promise<INestApplication> {
  let builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  })
    .overrideProvider(ENV)
    // Low hashing cost keeps tests fast; production enforces at least 17.
    .useValue({
      ...loadEnv(),
      NODE_ENV: 'test',
      PASSWORD_HASH_COST: 12,
      // Every test signs in from 127.0.0.1; per-address throttling has its own test.
      AUTH_IP_MAX_FAILURES: 10_000,
      ...overrides,
    });
  if (options.clock) builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  return app;
}

/** A clock tests can move forward: `clock.advance(31 * 60_000)`. */
export class FakeClock implements Clock {
  constructor(private current = new Date('2026-11-26T04:30:00.000Z')) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

type RawDb = {
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
};

/**
 * Phase 32: a project may only be completed once its closeout is approved. Tests that complete
 * projects directly record an approved (empty) closeout first.
 */
export async function approveCloseout(prisma: RawDb, projectId: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "project_closures" ("project_id", "status", "items", "updated_at")
    VALUES (${projectId}::uuid, 'APPROVED', '[]'::jsonb, now())
    ON CONFLICT ("project_id") DO NOTHING`;
}

/** Closeouts cannot be deleted by design; test cleanup removes them with triggers off. */
export async function deleteCloseouts(
  tx: RawDb & { $executeRawUnsafe: (q: string) => Promise<number> },
  projectIds: string[],
): Promise<void> {
  if (projectIds.length === 0) return;
  await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
  await tx.$executeRaw`DELETE FROM "project_closures" WHERE "project_id" = ANY(${projectIds}::uuid[])`;
}
