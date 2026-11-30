import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from '../auth/password-policy.js';
import { projectSummarySchema } from '../navigation/project-scope.js';
import { ADMIN_LOCKED_GRANTS, type SystemRoleKey, isSystemRoleKey } from './default-roles.js';
import {
  type Grants,
  grantsAccessAdmin,
  grantsSchema,
  hasGrant,
  invalidGrants,
  normalizeGrants,
} from './grants.js';
import { ACTION_LABELS, type Action, getModule, type ModuleKey } from './modules.js';

/** Role keys: lower-case letters, digits and underscores, starting with a letter; 2 to 40. */
export const ROLE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

export const roleKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(ROLE_KEY_PATTERN, 'Use 2 to 40 lower-case letters, digits or underscores.');
export type RoleKey = string;

const passwordConfirmSchema = z
  .string()
  .min(1, 'Enter your password.')
  .max(PASSWORD_MAX_LENGTH * 4);

/** A role as the Roles screen shows it (GET /api/admin/roles). */
export const roleSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  /** Built in: cannot be deleted and its key never changes. */
  system: z.boolean(),
  allProjects: z.boolean(),
  requiresMfa: z.boolean(),
  grants: grantsSchema,
  /** Active users holding the role. */
  userCount: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type Role = z.infer<typeof roleSchema>;

/** Short form for pickers (user dialogs): any signed-in user with users:view may list it. */
export const roleOptionSchema = roleSchema.pick({
  key: true,
  name: true,
  system: true,
  allProjects: true,
  requiresMfa: true,
});
export type RoleOption = z.infer<typeof roleOptionSchema>;

const nameSchema = z.string().trim().min(1, 'Enter a name.').max(80);
const descriptionSchema = z.string().trim().max(400);

export const createRoleRequestSchema = z.object({
  key: roleKeySchema,
  name: nameSchema,
  description: descriptionSchema.default(''),
  allProjects: z.boolean(),
  requiresMfa: z.boolean(),
  grants: grantsSchema,
  /** Creating a role decides what people may do: confirmed with the admin's own password. */
  password: passwordConfirmSchema,
});
export type CreateRoleRequest = z.input<typeof createRoleRequestSchema>;

export const updateRoleRequestSchema = z
  .object({
    name: nameSchema,
    description: descriptionSchema,
    allProjects: z.boolean(),
    requiresMfa: z.boolean(),
    grants: grantsSchema,
    password: passwordConfirmSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).some((k) => k !== 'password'), 'Nothing to change.');
export type UpdateRoleRequest = z.input<typeof updateRoleRequestSchema>;

export const deleteRoleRequestSchema = z.object({ password: passwordConfirmSchema });

/** Projects a user is assigned to (admin view). */
export const userProjectsResponseSchema = z.object({
  userId: z.uuid(),
  /** The user's role sees every project anyway; assignments still apply if the role changes. */
  allProjects: z.boolean(),
  projectIds: z.array(z.string()),
});
export type UserProjectsResponse = z.infer<typeof userProjectsResponseSchema>;

export const setUserProjectsRequestSchema = z.object({
  projectIds: z.array(z.string().min(1).max(64)).max(1000),
  /** Assigning projects grants access: confirmed with the admin's own password. */
  password: passwordConfirmSchema,
});
export type SetUserProjectsRequest = z.infer<typeof setUserProjectsRequestSchema>;

/** GET /api/access/projects: the projects the signed-in user may work on. */
export const accessibleProjectsResponseSchema = z.array(projectSummarySchema);

export const ACCESS_ERROR_CODES = {
  forbidden: 'FORBIDDEN',
  roleNotFound: 'ROLE_NOT_FOUND',
  roleKeyTaken: 'ROLE_KEY_TAKEN',
  roleInUse: 'ROLE_IN_USE',
  systemRole: 'SYSTEM_ROLE',
  invalidRole: 'INVALID_ROLE',
  projectNotFound: 'PROJECT_NOT_FOUND',
} as const;

/**
 * Guard rails for a role's settings, checked by the API (and shown inline by the Roles screen).
 * Returns plain-language problems; empty means the role is acceptable.
 */
export function roleRuleProblems(
  key: string,
  role: { grants: Grants; requiresMfa: boolean; allProjects: boolean },
): string[] {
  const problems = invalidGrants(role.grants);
  const grants = normalizeGrants(role.grants);
  if (key === 'admin') {
    for (const [module, actions] of Object.entries(ADMIN_LOCKED_GRANTS) as [
      ModuleKey,
      Action[],
    ][]) {
      for (const a of actions) {
        if (!hasGrant(grants, module, a)) {
          problems.push(
            `Admin must keep ${getModule(module).label}: ${ACTION_LABELS[a]}, so access can always be managed.`,
          );
        }
      }
    }
  }
  if (isSystemRoleKey(key) && MFA_LOCKED_ROLES.includes(key) && !role.requiresMfa) {
    problems.push('Two-factor sign-in is always required for Admin, Director and Finance.');
  }
  if (grantsAccessAdmin(grants) && !role.requiresMfa) {
    problems.push('A role that can manage users or roles must require two-factor sign-in.');
  }
  return problems;
}

/** Built-in roles whose two-factor requirement comes from the brief and cannot be switched off. */
export const MFA_LOCKED_ROLES: readonly SystemRoleKey[] = ['admin', 'director', 'finance'];
