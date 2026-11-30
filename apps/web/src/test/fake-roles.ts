import {
  type CreateRoleRequest,
  type Role,
  type UpdateRoleRequest,
  SYSTEM_ROLES,
  normalizeGrants,
  roleRuleProblems,
} from '@erp/shared';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type RolesClient, setRolesClient } from '@/data/roles';
import { FAKE_PASSWORD } from './fake-auth';
import { fakeUsers } from './fake-users';

const at = '2026-11-01T09:00:00.000Z';

const err = (status: number, code: string, message: string, details?: string[]) =>
  new ApiRequestError(status, code, message, details);

/** Active users per built-in role in the fake, so the list has numbers to show. */
const USER_COUNTS: Record<string, number> = { admin: 1, finance: 1, site: 2 };

export function seedRoles(): Role[] {
  return SYSTEM_ROLES.map((r) => ({
    key: r.key,
    name: r.name,
    description: r.description,
    system: true,
    allProjects: r.allProjects,
    requiresMfa: r.requiresMfa,
    grants: normalizeGrants(r.grants),
    userCount: USER_COUNTS[r.key] ?? 0,
    updatedAt: at,
  }));
}

/** In-memory role administration that mirrors the API's rules. */
export class FakeRoles implements RolesClient {
  roles = seedRoles();

  private find(key: string): Role {
    const r = this.roles.find((x) => x.key === key);
    if (!r) throw err(404, 'ROLE_NOT_FOUND', 'That role was not found.');
    return r;
  }

  private checkPassword(password: string | undefined) {
    if (password !== FAKE_PASSWORD) {
      throw err(400, 'WRONG_CURRENT_PASSWORD', 'Your password is not right.');
    }
  }

  private syncOptions() {
    // The Users screen's role picker reads the same roles.
    fakeUsers.roleOptionList = this.roles.map((r) => ({
      key: r.key,
      name: r.name,
      system: r.system,
      allProjects: r.allProjects,
      requiresMfa: r.requiresMfa,
    }));
  }

  list = vi.fn(async () => this.roles);

  create = vi.fn(async (input: CreateRoleRequest) => {
    this.checkPassword(input.password);
    if (this.roles.some((r) => r.key === input.key)) {
      throw err(409, 'ROLE_KEY_TAKEN', 'That role key is already used.');
    }
    const grants = normalizeGrants(input.grants as Role['grants']);
    const problems = roleRuleProblems(input.key, { ...input, grants });
    if (problems.length) throw err(400, 'INVALID_ROLE', 'This role breaks a rule.', problems);
    const role: Role = {
      key: input.key,
      name: input.name,
      description: input.description ?? '',
      system: false,
      allProjects: input.allProjects,
      requiresMfa: input.requiresMfa,
      grants,
      userCount: 0,
      updatedAt: at,
    };
    this.roles = [...this.roles, role];
    this.syncOptions();
    return role;
  });

  update = vi.fn(async (key: string, input: UpdateRoleRequest) => {
    const current = this.find(key);
    const { password, ...change } = input;
    if (
      change.grants !== undefined ||
      change.allProjects !== undefined ||
      change.requiresMfa !== undefined
    ) {
      this.checkPassword(password);
    }
    const next: Role = {
      ...current,
      ...change,
      grants: normalizeGrants((change.grants ?? current.grants) as Role['grants']),
    };
    const problems = roleRuleProblems(key, next);
    if (problems.length) throw err(400, 'INVALID_ROLE', 'This role breaks a rule.', problems);
    this.roles = this.roles.map((r) => (r.key === key ? next : r));
    this.syncOptions();
    return next;
  });

  remove = vi.fn(async (key: string, password: string) => {
    this.checkPassword(password);
    const role = this.find(key);
    if (role.system) throw err(409, 'SYSTEM_ROLE', 'Built-in roles cannot be deleted.');
    if (role.userCount > 0) {
      throw err(409, 'ROLE_IN_USE', 'Move the people who hold this role to another role first.');
    }
    this.roles = this.roles.filter((r) => r.key !== key);
    this.syncOptions();
  });
}

export let fakeRoles = new FakeRoles();

/** Fresh fake roles before each test (also resets the Users fake's role options). */
export function resetFakeRoles(): void {
  fakeRoles = new FakeRoles();
  setRolesClient(fakeRoles);
}
