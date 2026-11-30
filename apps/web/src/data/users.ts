import {
  type AdminUser,
  type CreateUserRequest,
  type RoleOption,
  type SetUserProjectsRequest,
  type TemporaryPasswordResponse,
  type UpdateUserRequest,
  type UserProjectsResponse,
  adminUserSchema,
  roleOptionSchema,
  temporaryPasswordResponseSchema,
  userProjectsResponseSchema,
} from '@erp/shared';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

/** The user-administration calls the web app makes. Tests swap in a fake with setUsersClient(). */
export interface UsersClient {
  list(): Promise<AdminUser[]>;
  create(input: CreateUserRequest): Promise<TemporaryPasswordResponse>;
  update(id: string, input: UpdateUserRequest): Promise<AdminUser>;
  deactivate(id: string): Promise<AdminUser>;
  /** `password` is the signed-in admin's own password. */
  reactivate(id: string, password: string): Promise<TemporaryPasswordResponse>;
  /** `password` is the signed-in admin's own password. */
  resetPassword(id: string, password: string): Promise<TemporaryPasswordResponse>;
  resetTwoFactor(id: string, password: string): Promise<AdminUser>;
  unlock(id: string): Promise<AdminUser>;
  /** Roles a user can be given (any role, including ones added on the Roles screen). */
  roleOptions(): Promise<RoleOption[]>;
  userProjects(id: string): Promise<UserProjectsResponse>;
  /** `password` is the signed-in admin's own password. */
  setUserProjects(id: string, input: SetUserProjectsRequest): Promise<UserProjectsResponse>;
}

const base = '/admin/users';

export const httpUsersClient: UsersClient = {
  list: () => apiFetch(base, { schema: z.array(adminUserSchema) }),
  create: (input) =>
    apiFetch(base, { method: 'POST', body: input, schema: temporaryPasswordResponseSchema }),
  update: (id, input) =>
    apiFetch(`${base}/${id}`, { method: 'PATCH', body: input, schema: adminUserSchema }),
  deactivate: (id) =>
    apiFetch(`${base}/${id}/deactivate`, { method: 'POST', schema: adminUserSchema }),
  reactivate: (id, password) =>
    apiFetch(`${base}/${id}/reactivate`, {
      method: 'POST',
      body: { password },
      schema: temporaryPasswordResponseSchema,
    }),
  resetPassword: (id, password) =>
    apiFetch(`${base}/${id}/reset-password`, {
      method: 'POST',
      body: { password },
      schema: temporaryPasswordResponseSchema,
    }),
  resetTwoFactor: (id, password) =>
    apiFetch(`${base}/${id}/reset-two-factor`, {
      method: 'POST',
      body: { password },
      schema: adminUserSchema,
    }),
  unlock: (id) => apiFetch(`${base}/${id}/unlock`, { method: 'POST', schema: adminUserSchema }),
  roleOptions: () => apiFetch(`${base}/role-options`, { schema: z.array(roleOptionSchema) }),
  userProjects: (id) => apiFetch(`${base}/${id}/projects`, { schema: userProjectsResponseSchema }),
  setUserProjects: (id, input) =>
    apiFetch(`${base}/${id}/projects`, {
      method: 'PUT',
      body: input,
      schema: userProjectsResponseSchema,
    }),
};

let client: UsersClient = httpUsersClient;
export const usersClient = (): UsersClient => client;
export function setUsersClient(next: UsersClient): void {
  client = next;
}

export const usersQueryKey = ['admin', 'users'] as const;
export const roleOptionsQueryKey = ['admin', 'users', 'role-options'] as const;
export const userProjectsQueryKey = (id: string) => ['admin', 'users', id, 'projects'] as const;
