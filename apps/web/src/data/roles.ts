import { type CreateRoleRequest, type Role, type UpdateRoleRequest, roleSchema } from '@erp/shared';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

/** The role-administration calls the web app makes. Tests swap in a fake with setRolesClient(). */
export interface RolesClient {
  list(): Promise<Role[]>;
  /** `input.password` is the signed-in admin's own password. */
  create(input: CreateRoleRequest): Promise<Role>;
  /** The password is only needed when access (grants, projects, two-factor) changes. */
  update(key: string, input: UpdateRoleRequest): Promise<Role>;
  remove(key: string, password: string): Promise<void>;
}

const base = '/admin/roles';

export const httpRolesClient: RolesClient = {
  list: () => apiFetch(base, { schema: z.array(roleSchema) }),
  create: (input) => apiFetch(base, { method: 'POST', body: input, schema: roleSchema }),
  update: (key, input) =>
    apiFetch(`${base}/${key}`, { method: 'PATCH', body: input, schema: roleSchema }),
  remove: async (key, password) => {
    await apiFetch(`${base}/${key}`, { method: 'DELETE', body: { password } });
  },
};

let client: RolesClient = httpRolesClient;
export const rolesClient = (): RolesClient => client;
export function setRolesClient(next: RolesClient): void {
  client = next;
}

export const rolesQueryKey = ['admin', 'roles'] as const;
