import { SYSTEM_ROLES, SYSTEM_ROLE_KEYS, type SystemRoleKey } from '../access/default-roles.js';

/**
 * Built-in role keys. Since Phase 3 roles live in the database (an Admin can add more and change
 * what each may do); these are the ones seeded from `access/default-roles.ts`.
 */
export const ROLE_KEYS = SYSTEM_ROLE_KEYS;

/** Display names of the built-in roles (demo sign-in list). Use the API's role name elsewhere. */
export const ROLE_LABELS: Record<SystemRoleKey, string> = Object.fromEntries(
  SYSTEM_ROLES.map((r) => [r.key, r.name]),
) as Record<SystemRoleKey, string>;

/** Built-in roles that require two-factor sign-in by default (the brief: Admin, Director, Finance). */
export const MFA_REQUIRED_ROLES: readonly SystemRoleKey[] = SYSTEM_ROLES.filter(
  (r) => r.requiresMfa,
).map((r) => r.key);
