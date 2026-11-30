import { z } from 'zod';
import {
  DEPARTMENTS,
  type DepartmentAccess,
  type DepartmentId,
} from '../navigation/departments.js';
import {
  ACCESS_ADMIN_MODULES,
  ACTIONS,
  type Action,
  MODULES,
  MODULE_KEYS,
  type ModuleKey,
  actionSchema,
  getModule,
  moduleKeySchema,
} from './modules.js';

/** What a role may do: module -> granted actions. Modules with nothing granted are left out. */
export type Grants = Partial<Record<ModuleKey, readonly Action[]>>;

export const grantsSchema = z
  .partialRecord(moduleKeySchema, z.array(actionSchema).max(ACTIONS.length))
  .superRefine((g, ctx) => {
    // Refuse (rather than silently drop) actions the module does not offer.
    for (const problem of invalidGrants(g)) ctx.addIssue({ code: 'custom', message: problem });
  })
  .transform((g) => normalizeGrants(g as Grants));

/** One (module, action) pair, as stored in the role_permissions table. */
export interface Grant {
  module: ModuleKey;
  action: Action;
}

/**
 * Canonical form: modules and actions in registry order, no duplicates, nothing the module does
 * not offer, no empty entries. Two equal grant sets always normalise to the same value.
 */
export function normalizeGrants(grants: Grants): Grants {
  const out: Grants = {};
  for (const m of MODULES) {
    const given = grants[m.key];
    if (!given) continue;
    const actions = m.actions.filter((a) => given.includes(a));
    if (actions.length) out[m.key] = actions;
  }
  return out;
}

export function grantsToPairs(grants: Grants): Grant[] {
  const pairs: Grant[] = [];
  for (const [module, actions] of Object.entries(normalizeGrants(grants)) as [
    ModuleKey,
    Action[],
  ][]) {
    for (const action of actions) pairs.push({ module, action });
  }
  return pairs;
}

/** Pairs read from the database. Unknown modules or actions (from a newer version) are ignored. */
export function pairsToGrants(pairs: readonly { module: string; action: string }[]): Grants {
  const grants: Partial<Record<ModuleKey, Action[]>> = {};
  for (const p of pairs) {
    if (!(MODULE_KEYS as readonly string[]).includes(p.module)) continue;
    if (!(ACTIONS as readonly string[]).includes(p.action)) continue;
    const module = p.module as ModuleKey;
    (grants[module] ??= []).push(p.action as Action);
  }
  return normalizeGrants(grants);
}

export function hasGrant(grants: Grants, module: ModuleKey, action: Action): boolean {
  return grants[module]?.includes(action) ?? false;
}

/** Actions asked for that the module does not offer (these can never be granted). */
export function invalidGrants(grants: Partial<Record<string, readonly string[]>>): string[] {
  const problems: string[] = [];
  for (const [module, actions] of Object.entries(grants)) {
    if (!(MODULE_KEYS as readonly string[]).includes(module)) {
      problems.push(`${module}: unknown module`);
      continue;
    }
    const offered = getModule(module as ModuleKey).actions as readonly string[];
    for (const a of actions ?? []) {
      if (!offered.includes(a)) problems.push(`${module}: ${a} is not offered`);
    }
  }
  return problems;
}

/**
 * Departments the sidebar shows: those where the user can view at least one module that is not
 * just master data (viewing the project list does not open the Planning tab).
 */
export function departmentsForGrants(grants: Grants): DepartmentId[] {
  const shown = new Set<DepartmentId>();
  for (const m of MODULES) {
    if (!m.master && hasGrant(grants, m.key, 'view')) shown.add(m.department);
  }
  return DEPARTMENTS.filter((d) => shown.has(d.id)).map((d) => d.id);
}

/** Modules of a department the user can view (master data included). */
export function viewableModulesIn(grants: Grants, department: DepartmentId): ModuleKey[] {
  return MODULES.filter((m) => m.department === department && hasGrant(grants, m.key, 'view')).map(
    (m) => m.key,
  );
}

/** Grants in `next` that are not in `previous`. */
export function addedGrants(previous: Grants, next: Grants): Grant[] {
  return grantsToPairs(next).filter((p) => !hasGrant(previous, p.module, p.action));
}

export function sensitiveGrants(grants: readonly Grant[]): Grant[] {
  return grants.filter((g) => getModule(g.module).sensitive);
}

export function grantsAccessAdmin(grants: Grants): boolean {
  return ACCESS_ADMIN_MODULES.some((m) =>
    (['create', 'edit', 'delete'] as const).some((a) => hasGrant(grants, m, a)),
  );
}

export function countGrants(grants: Grants): number {
  return grantsToPairs(grants).length;
}

/** What the signed-in user may do, as the API reports it in /api/auth/me. */
export const userAccessSchema = z.object({
  permissions: grantsSchema,
  /** Sees every project; otherwise only the projects assigned to them. */
  allProjects: z.boolean(),
  /** Departments the sidebar shows, in registry order. */
  departments: z
    .array(z.string())
    .transform((ids) =>
      ids.filter((id): id is DepartmentId => DEPARTMENTS.some((d) => d.id === id)),
    ),
});
export type UserAccess = z.infer<typeof userAccessSchema>;

export const NO_ACCESS: UserAccess = { permissions: {}, allProjects: false, departments: [] };

export function userAccessFor(grants: Grants, allProjects: boolean): UserAccess {
  const permissions = normalizeGrants(grants);
  return { permissions, allProjects, departments: departmentsForGrants(permissions) };
}

/** What the UI may show. The API enforces access separately on every request. */
export function departmentAccessFor(access: UserAccess): DepartmentAccess {
  return { departments: access.departments };
}

export function can(access: UserAccess, module: ModuleKey, action: Action): boolean {
  return hasGrant(access.permissions, module, action);
}
