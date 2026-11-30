import { z } from 'zod';

/**
 * Session timeouts as company settings (A31). Each value may be left empty to use the server's
 * default (its environment settings). Bounds keep a typo from signing everyone out every minute
 * or keeping a lost phone signed in for a year.
 */
export const SESSION_TIMEOUT_LIMITS = {
  webIdleMinutes: { min: 5, max: 8 * 60, label: 'Web: signed out after inactivity (minutes)' },
  webAbsoluteHours: { min: 1, max: 24, label: 'Web: signed out after (hours), however active' },
  mobileIdleHours: { min: 1, max: 30 * 24, label: 'Phone: signed out after inactivity (hours)' },
  mobileAbsoluteDays: { min: 1, max: 90, label: 'Phone: signed out after (days), however active' },
} as const;

export type SessionTimeoutKey = keyof typeof SESSION_TIMEOUT_LIMITS;

const bounded = (key: SessionTimeoutKey) =>
  z
    .number()
    .int('Use a whole number.')
    .min(SESSION_TIMEOUT_LIMITS[key].min, `At least ${SESSION_TIMEOUT_LIMITS[key].min}.`)
    .max(SESSION_TIMEOUT_LIMITS[key].max, `At most ${SESSION_TIMEOUT_LIMITS[key].max}.`)
    .nullable();

export const sessionTimeoutsSchema = z
  .object({
    webIdleMinutes: bounded('webIdleMinutes'),
    webAbsoluteHours: bounded('webAbsoluteHours'),
    mobileIdleHours: bounded('mobileIdleHours'),
    mobileAbsoluteDays: bounded('mobileAbsoluteDays'),
  })
  .strict();
export type SessionTimeouts = z.infer<typeof sessionTimeoutsSchema>;

export const updateSecuritySettingsRequestSchema = sessionTimeoutsSchema
  .extend({ password: z.string().min(1, 'Enter your password.').max(1024) })
  .strict();
export type UpdateSecuritySettingsRequest = z.infer<typeof updateSecuritySettingsRequestSchema>;

/** GET /api/admin/settings/security: the saved values (null = default) and what applies now. */
export interface SecuritySettings {
  saved: SessionTimeouts;
  effective: { [K in SessionTimeoutKey]: number };
  defaults: { [K in SessionTimeoutKey]: number };
  updatedAt: string;
  updatedBy: string | null;
}
