import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from './clock';
import { Inject } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Shared, database-backed failed-source limiter for horizontally scaled API processes. */
@Injectable()
export class DatabaseAttemptLimiter {
  constructor(
    private readonly db: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly maxFailures: number,
    private readonly windowMs: number,
  ) {}

  private digest(key: string) {
    return createHash('sha256').update(key).digest('hex');
  }

  async isBlocked(key: string): Promise<boolean> {
    const since = new Date(this.clock.now().getTime() - this.windowMs);
    const count = await this.db.authIpFailure.count({
      where: { ipHash: this.digest(key), attemptedAt: { gt: since } },
    });
    return count >= this.maxFailures;
  }

  async recordFailure(key: string): Promise<void> {
    const ipHash = this.digest(key);
    const now = this.clock.now();
    const since = new Date(now.getTime() - this.windowMs);
    await this.db.$transaction(async (tx) => {
      // Serialize this address across API instances so bursts are counted consistently.
      // Advisory lock functions return PostgreSQL `void`, which `$queryRaw` cannot deserialize
      // through Prisma's PostgreSQL adapter. Execute the statement without reading its result.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ipHash}, 34981))`;
      await tx.authIpFailure.create({ data: { ipHash, attemptedAt: now } });
      // Expired rows no longer participate in decisions; prune in bounded batches.
      if (Math.random() < 0.02) {
        await tx.$executeRaw`WITH expired AS (
          SELECT id FROM auth_ip_failures WHERE attempted_at < ${since}::timestamptz - interval '1 day'
          ORDER BY attempted_at ASC LIMIT 1000
        ) DELETE FROM auth_ip_failures f USING expired WHERE f.id = expired.id`;
      }
    });
  }
}
