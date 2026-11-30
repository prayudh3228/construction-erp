import {
  type AdminUser,
  type CreateUserRequest,
  type TemporaryPasswordResponse,
  type UpdateUserRequest,
  adminUserSchema,
  temporaryPasswordResponseSchema,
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
};

let client: UsersClient = httpUsersClient;
export const usersClient = (): UsersClient => client;
export function setUsersClient(next: UsersClient): void {
  client = next;
}

export const usersQueryKey = ['admin', 'users'] as const;
