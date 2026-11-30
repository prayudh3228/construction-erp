import {
  type AdminUser,
  type CreateUserRequest,
  type RoleOption,
  type SetUserProjectsRequest,
  type UpdateUserRequest,
  type UserProjectsResponse,
  SYSTEM_ROLES,
} from '@erp/shared';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type UsersClient, setUsersClient } from '@/data/users';
import { FAKE_PASSWORD } from './fake-auth';

/** The id of the signed-in admin that signIn() creates (see fakeMe). */
export const SELF_ID = '0b9d7c1e-2f0a-4b8e-9a51-3d2c1b0a9f8e';
export const TEMP_PASSWORD = 'amber-falcon-3917';

const at = '2026-11-01T09:00:00.000Z';

function user(partial: Partial<AdminUser> & Pick<AdminUser, 'id' | 'username'>): AdminUser {
  return {
    displayName: partial.username,
    email: null,
    role: 'site',
    status: 'active',
    mfaEnabled: false,
    mustChangePassword: false,
    locked: false,
    lastLoginAt: null,
    createdAt: at,
    deactivatedAt: null,
    ...partial,
    roleName: partial.roleName ?? roleNameOf(partial.role ?? 'site'),
  };
}

/** The built-in roles as the role-options endpoint lists them. */
export function systemRoleOptions(): RoleOption[] {
  return SYSTEM_ROLES.map((r) => ({
    key: r.key,
    name: r.name,
    system: true,
    allProjects: r.allProjects,
    requiresMfa: r.requiresMfa,
  }));
}

const roleNameOf = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)?.name ?? key;

export function seedUsers(): AdminUser[] {
  return [
    user({
      id: SELF_ID,
      username: 'test.admin',
      displayName: 'Test Admin',
      email: 'test.admin@example.com',
      role: 'admin',
      mfaEnabled: true,
      lastLoginAt: '2026-11-27T10:30:00.000Z',
    }),
    user({
      id: '11111111-1111-4111-8111-111111111111',
      username: 'meera.iyer',
      displayName: 'Meera Iyer',
      email: 'meera.iyer@example.com',
      role: 'finance',
      mfaEnabled: true,
      locked: true,
      lastLoginAt: '2026-11-20T08:00:00.000Z',
    }),
    user({
      id: '22222222-2222-4222-8222-222222222222',
      username: 'ravi.kumar',
      displayName: 'Ravi Kumar',
      role: 'site',
      mustChangePassword: true,
    }),
    user({
      id: '33333333-3333-4333-8333-333333333333',
      username: 'old.timer',
      displayName: 'Old Timer',
      role: 'stores',
      status: 'deactivated',
      deactivatedAt: '2026-10-15T09:00:00.000Z',
    }),
  ];
}

const err = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);

/** In-memory user administration that mirrors the API's rules. */
export class FakeUsers implements UsersClient {
  users = seedUsers();
  /** Tests push extra roles here (the Roles screen's fake does so when a role is added). */
  roleOptionList: RoleOption[] = systemRoleOptions();
  /** user id -> assigned project ids */
  assignments: Record<string, string[]> = {};

  private roleName(key: string): string {
    return this.roleOptionList.find((r) => r.key === key)?.name ?? roleNameOf(key);
  }

  private find(id: string): AdminUser {
    const u = this.users.find((x) => x.id === id);
    if (!u) throw err(404, 'USER_NOT_FOUND', 'That user was not found.');
    return u;
  }

  private put(id: string, change: Partial<AdminUser>): AdminUser {
    const next = { ...this.find(id), ...change };
    this.users = this.users.map((u) => (u.id === id ? next : u));
    return next;
  }

  private notSelf(id: string) {
    if (id === SELF_ID) {
      throw err(409, 'NOT_ON_YOURSELF', 'You cannot do this to your own account.');
    }
  }

  private checkPassword(password: string) {
    if (password !== FAKE_PASSWORD) {
      throw err(400, 'WRONG_CURRENT_PASSWORD', 'Your password is not right.');
    }
  }

  list = vi.fn(async () => this.users);

  create = vi.fn(async (input: CreateUserRequest) => {
    this.checkPassword(input.password);
    if (this.users.some((u) => u.username === input.username)) {
      throw err(409, 'USERNAME_TAKEN', 'That username is already taken.');
    }
    const created = user({
      id: crypto.randomUUID(),
      username: input.username,
      displayName: input.displayName,
      email: input.email ?? null,
      role: input.role,
      roleName: this.roleName(input.role),
      mustChangePassword: true,
    });
    this.users = [...this.users, created];
    return { user: created, temporaryPassword: TEMP_PASSWORD };
  });

  update = vi.fn(async (id: string, input: UpdateUserRequest) => {
    if (input.role !== undefined && input.role !== this.find(id).role) this.notSelf(id);
    if (input.role !== undefined && input.role !== this.find(id).role) {
      this.checkPassword(input.password ?? '');
    }
    const { password: _password, ...change } = input;
    return this.put(id, change.role ? { ...change, roleName: this.roleName(change.role) } : change);
  });

  deactivate = vi.fn(async (id: string) => {
    this.notSelf(id);
    return this.put(id, { status: 'deactivated', deactivatedAt: at });
  });

  reactivate = vi.fn(async (id: string, password: string) => {
    this.checkPassword(password);
    const u = this.put(id, { status: 'active', deactivatedAt: null, mustChangePassword: true });
    return { user: u, temporaryPassword: TEMP_PASSWORD };
  });

  resetPassword = vi.fn(async (id: string, password: string) => {
    this.notSelf(id);
    this.checkPassword(password);
    if (this.find(id).status === 'deactivated') {
      throw err(409, 'USER_DEACTIVATED', 'This user is deactivated. Reactivate them instead.');
    }
    const u = this.put(id, { mustChangePassword: true, locked: false });
    return { user: u, temporaryPassword: TEMP_PASSWORD };
  });

  resetTwoFactor = vi.fn(async (id: string, password: string) => {
    this.notSelf(id);
    this.checkPassword(password);
    return this.put(id, { mfaEnabled: false });
  });

  unlock = vi.fn(async (id: string) => this.put(id, { locked: false }));

  roleOptions = vi.fn(async () => this.roleOptionList);

  private projectsOf(id: string): UserProjectsResponse {
    const role = this.roleOptionList.find((r) => r.key === this.find(id).role);
    return {
      userId: id,
      allProjects: role?.allProjects ?? false,
      projectIds: this.assignments[id] ?? [],
    };
  }

  userProjects = vi.fn(async (id: string) => this.projectsOf(id));

  setUserProjects = vi.fn(async (id: string, input: SetUserProjectsRequest) => {
    this.notSelf(id);
    this.checkPassword(input.password);
    this.assignments[id] = input.projectIds;
    return this.projectsOf(id);
  });
}

export let fakeUsers = new FakeUsers();

/** Fresh fake user list before each test. */
export function resetFakeUsers(): void {
  fakeUsers = new FakeUsers();
  setUsersClient(fakeUsers);
}
