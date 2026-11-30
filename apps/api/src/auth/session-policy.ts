import { Inject, Injectable } from '@nestjs/common';
import { type SessionTimeoutKey, type SessionTimeouts } from '@erp/shared';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

/** Saved settings are re-read at most this often, so every API instance picks up a change. */
const REFRESH_MS = 30_000;

export type TimeoutValues = { [K in SessionTimeoutKey]: number };

/**
 * Session timeouts: the company setting (Admin > Company settings > Sign-in) where one is saved,
 * otherwise the server default from the environment (A31, A72). Cached in memory and re-read
 * every 30 seconds; the instance that saves a change reloads at once.
 */
@Injectable()
export class SessionPolicy {
  private values: TimeoutValues;
  private loadedAt = -Infinity;
  private loading: Promise<void> | null = null;
  /** Each load's number: an older load finishing late never overwrites a newer one. */
  private generation = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.values = this.defaults();
  }

  defaults(): TimeoutValues {
    return {
      webIdleMinutes: this.env.AUTH_IDLE_TIMEOUT_MINUTES,
      webAbsoluteHours: this.env.AUTH_ABSOLUTE_TIMEOUT_HOURS,
      mobileIdleHours: this.env.AUTH_MOBILE_IDLE_TIMEOUT_HOURS,
      mobileAbsoluteDays: this.env.AUTH_MOBILE_ABSOLUTE_TIMEOUT_DAYS,
    };
  }

  /** Saved values over the defaults. */
  combine(saved: SessionTimeouts | null): TimeoutValues {
    const d = this.defaults();
    return {
      webIdleMinutes: saved?.webIdleMinutes ?? d.webIdleMinutes,
      webAbsoluteHours: saved?.webAbsoluteHours ?? d.webAbsoluteHours,
      mobileIdleHours: saved?.mobileIdleHours ?? d.mobileIdleHours,
      mobileAbsoluteDays: saved?.mobileAbsoluteDays ?? d.mobileAbsoluteDays,
    };
  }

  /** The values in force (as of the last load). */
  current(): TimeoutValues {
    return this.values;
  }

  /** Re-read the saved settings when the copy is older than 30 seconds (or always with force). */
  async ensureFresh(force = false): Promise<void> {
    // Wall-clock time, not the injectable clock: tests move the clock by hours at a time.
    if (!force && Date.now() - this.loadedAt < REFRESH_MS) return;
    if (!force && this.loading) return this.loading;
    const generation = ++this.generation;
    const load = (async () => {
      const row = await this.prisma.securitySettings.findUnique({ where: { id: 1 } });
      if (generation !== this.generation) return;
      this.values = this.combine(row);
      this.loadedAt = Date.now();
    })();
    this.loading = load;
    try {
      await load;
    } finally {
      if (this.loading === load) this.loading = null;
    }
  }
}
