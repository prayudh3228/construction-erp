import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  ACCESS_ERROR_CODES,
  ADMIN_ERROR_CODES,
  type AdminUser,
  type CreateUserRequest,
  type SetUserProjectsRequest,
  type TemporaryPasswordResponse,
  type UpdateUserRequest,
  type UserProjectsResponse,
  checkPassword,
  grantsAccessAdmin,
  hasGrant,
  pairsToGrants,
} from '@erp/shared';
import { randomInt } from 'node:crypto';
import { ProjectAccessService } from '../access/project-access.service';
import { type Authenticated, AuthService } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { hashPassword } from '../auth/password-hasher';
import { AuditService, diffFields } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';
import { Prisma, type User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Easy to read out or type: no 0/o, 1/l/i. */
const TEMP_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * A temporary password such as "k7qx-m2pd-hatr-9wve": 16 random characters (about 79 bits),
 * grouped for reading out. It passes the password rules; the user must replace it at first
 * sign-in.
 */
export function newTemporaryPassword(username: string): string {
  for (;;) {
    const chars = Array.from({ length: 16 }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]);
    const value = [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
    if (checkPassword(value, { username }).length === 0) return value;
  }
}

/**
 * User administration: create, edit, deactivate leavers, reactivate, reset password, reset
 * two-factor, unlock. Guard rails stop an admin locking themselves (or the company) out.
 * Every change is recorded in the audit log in the same transaction (Phase 4).
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly projectAccess: ProjectAccessService,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  private async roleName(key: string): Promise<string> {
    const role = await this.prisma.role.findUnique({ where: { key }, select: { name: true } });
    return role?.name ?? key;
  }

  /** Record a change to a user account (same transaction as the change). */
  private record(
    tx: Prisma.TransactionClient,
    event: Parameters<AuditService['record']>[0]['event'],
    target: Pick<User, 'id' | 'username' | 'displayName'>,
    summary: string,
    extra: Pick<Parameters<AuditService['record']>[0], 'changes' | 'details'> = {},
  ) {
    return this.audit.record(
      {
        event,
        area: 'users',
        entityType: 'user',
        entityId: target.id,
        entityLabel: `${target.displayName} (${target.username})`,
        summary,
        ...extra,
      },
      tx,
    );
  }

  toAdminUser(user: User, roleName: string): AdminUser {
    const now = this.clock.now();
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      role: user.roleKey,
      roleName,
      status: user.status === 'ACTIVE' ? 'active' : 'deactivated',
      mfaEnabled: user.totpEnabledAt !== null,
      mustChangePassword: user.mustChangePassword,
      locked: user.lockedUntil !== null && user.lockedUntil > now,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
      deactivatedAt: user.deactivatedAt?.toISOString() ?? null,
    };
  }

  async list(): Promise<AdminUser[]> {
    const users = await this.prisma.user.findMany({
      orderBy: [{ status: 'asc' }, { displayName: 'asc' }],
      include: { role: { select: { name: true } } },
    });
    return users.map((u) => this.toAdminUser(u, u.role.name));
  }

  /** The user as the admin screen shows it, with their role's current name. */
  private async present(user: User): Promise<AdminUser> {
    const role = await this.prisma.role.findUnique({
      where: { key: user.roleKey },
      select: { name: true },
    });
    return this.toAdminUser(user, role?.name ?? user.roleKey);
  }

  /** A role named in a request must exist (roles can be added and deleted since Phase 3). */
  private async assertRoleExists(key: string): Promise<void> {
    const found = await this.prisma.role.findUnique({ where: { key }, select: { key: true } });
    if (!found) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        ACCESS_ERROR_CODES.roleNotFound,
        'There is no such role.',
      );
    }
  }

  private async find(id: string): Promise<User> {
    const user = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      ? await this.prisma.user.findUnique({ where: { id } })
      : null;
    if (!user) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        ADMIN_ERROR_CODES.userNotFound,
        'There is no such user.',
      );
    }
    return user;
  }

  /**
   * Accounts whose role can manage users or roles, and giving such a role, are for people who can
   * manage roles themselves. Otherwise a "user desk" role could reset an Admin's password and
   * two-factor and sign in as that Admin.
   */
  private async assertMayHandleRole(actor: Authenticated, roleKey: string): Promise<void> {
    if (hasGrant(actor.role.grants, 'roles', 'edit')) return;
    const perms = await this.prisma.rolePermission.findMany({
      where: { roleKey },
      select: { module: true, action: true },
    });
    if (grantsAccessAdmin(pairsToGrants(perms))) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        ACCESS_ERROR_CODES.forbidden,
        'Only someone who can manage roles may change accounts that manage access.',
      );
    }
  }

  private notOnYourself(actor: Authenticated, target: User, what: string): void {
    if (actor.user.id === target.id) {
      throw apiError(
        HttpStatus.CONFLICT,
        ADMIN_ERROR_CODES.notOnYourself,
        `You cannot ${what} your own account here.`,
      );
    }
  }

  /**
   * The company must always keep at least one active Admin. Runs inside the transaction that
   * makes the change, after locking every active Admin row, so two admins demoting or
   * deactivating each other at the same moment cannot leave none: the second waits for the
   * first, then sees the new state.
   */
  private async assertNotLastAdmin(
    tx: Prisma.TransactionClient,
    targetId: string,
    what: string,
  ): Promise<void> {
    const admins = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE role_key = 'admin' AND status = 'ACTIVE' FOR UPDATE`;
    if (!admins.some((a) => a.id === targetId)) return; // not an active admin (any more)
    if (admins.length <= 1) {
      throw apiError(
        HttpStatus.CONFLICT,
        ADMIN_ERROR_CODES.lastAdmin,
        `This is the only active Admin, so you cannot ${what} it. Make someone else an Admin first.`,
      );
    }
  }

  /** Unique username/email clashes come back from the database as readable errors. */
  private translateUnique(error: unknown): never {
    // The role was deleted between the check and the write (foreign key).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        ACCESS_ERROR_CODES.roleNotFound,
        'There is no such role.',
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = JSON.stringify(error.meta ?? {});
      if (target.includes('email')) {
        throw apiError(
          HttpStatus.CONFLICT,
          ADMIN_ERROR_CODES.emailTaken,
          'Another user already has this email.',
        );
      }
      throw apiError(
        HttpStatus.CONFLICT,
        ADMIN_ERROR_CODES.usernameTaken,
        'This username is already taken.',
      );
    }
    throw error;
  }

  async create(actor: Authenticated, input: CreateUserRequest): Promise<TemporaryPasswordResponse> {
    await this.assertRoleExists(input.role);
    await this.assertMayHandleRole(actor, input.role);
    await this.auth.confirmPassword(actor, input.password);
    const temporaryPassword = newTemporaryPassword(input.username);
    const passwordHash = await hashPassword(temporaryPassword, this.env.PASSWORD_HASH_COST);
    const roleName = await this.roleName(input.role);
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            username: input.username,
            displayName: input.displayName,
            email: input.email ?? null,
            roleKey: input.role,
            passwordHash,
            mustChangePassword: true,
          },
        });
        await this.record(
          tx,
          'user.created',
          created,
          `Created ${created.displayName} as ${roleName}`,
          {
            details: { username: created.username, email: created.email, role: input.role },
          },
        );
        return created;
      });
      return { user: await this.present(user), temporaryPassword };
    } catch (e) {
      this.translateUnique(e);
    }
  }

  async update(actor: Authenticated, id: string, input: UpdateUserRequest): Promise<AdminUser> {
    const target = await this.find(id);
    const roleChange = input.role !== undefined && input.role !== target.roleKey;
    if (roleChange) {
      this.notOnYourself(actor, target, 'change the role of');
      await this.assertRoleExists(input.role as string);
      await this.assertMayHandleRole(actor, target.roleKey);
      await this.assertMayHandleRole(actor, input.role as string);
      // A new role changes what the person may do: the admin confirms with their password.
      await this.auth.confirmPassword(actor, input.password);
    }
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        // Same lock order as deactivate (active Admins first, then the row), so two admin
        // changes at once queue instead of deadlocking.
        if (input.role !== undefined) {
          await tx.$queryRaw`
            SELECT id FROM users WHERE role_key = 'admin' AND status = 'ACTIVE' FOR UPDATE`;
        }
        // Decide on the row as it is now (locked), not as it was read before the password check.
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${target.id}::uuid FOR UPDATE`;
        const now = await tx.user.findUniqueOrThrow({ where: { id: target.id } });
        if (input.role !== undefined && input.role !== now.roleKey) {
          if (!roleChange) {
            this.notOnYourself(actor, now, 'change the role of');
            await this.auth.confirmPassword(actor, input.password);
          }
          await this.assertMayHandleRole(actor, now.roleKey);
          await this.assertNotLastAdmin(tx, target.id, 'change the role of');
        }
        const updated = await tx.user.update({
          where: { id: target.id },
          data: {
            ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(input.role !== undefined ? { roleKey: input.role } : {}),
          },
        });
        const changes = diffFields(
          { name: now.displayName, email: now.email, role: now.roleKey },
          { name: updated.displayName, email: updated.email, role: updated.roleKey },
          ['name', 'email', 'role'],
        );
        if (changes.length) {
          const roleChanged = updated.roleKey !== now.roleKey;
          await this.record(
            tx,
            'user.updated',
            updated,
            roleChanged
              ? `Changed the role of ${updated.displayName} from ${now.roleKey} to ${updated.roleKey}`
              : `Changed ${changes.map((c) => c.field).join(' and ')} of ${updated.displayName}`,
            { changes },
          );
        }
        return updated;
      });
      return this.present(user);
    } catch (e) {
      this.translateUnique(e);
    }
  }

  /**
   * Leaver: cannot sign in any more and every open session ends now, in one transaction (with
   * the last-Admin check). The record stays for the audit trail.
   */
  async deactivate(actor: Authenticated, id: string): Promise<AdminUser> {
    const target = await this.find(id);
    this.notOnYourself(actor, target, 'deactivate');
    await this.assertMayHandleRole(actor, target.roleKey);
    const now = this.clock.now();
    const user = await this.prisma.$transaction(async (tx) => {
      await this.assertNotLastAdmin(tx, target.id, 'deactivate');
      const current = await tx.user.findUniqueOrThrow({ where: { id: target.id } });
      if (current.status !== 'ACTIVE') return current;
      const ended = await tx.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'user_deactivated' },
      });
      await this.record(
        tx,
        'user.deactivated',
        current,
        `Deactivated ${current.displayName} (leaver); ${ended.count} open session${ended.count === 1 ? '' : 's'} ended`,
        { details: { sessionsEnded: ended.count } },
      );
      return tx.user.update({
        where: { id: target.id },
        data: { status: 'DEACTIVATED', deactivatedAt: now },
      });
    });
    return this.present(user);
  }

  /** Someone coming back: active again, with a new temporary password to change at sign-in. */
  async reactivate(
    actor: Authenticated,
    id: string,
    password: string,
  ): Promise<TemporaryPasswordResponse> {
    const target = await this.find(id);
    await this.assertMayHandleRole(actor, target.roleKey);
    await this.auth.confirmPassword(actor, password);
    if (target.status === 'ACTIVE') {
      throw apiError(HttpStatus.CONFLICT, 'ALREADY_ACTIVE', 'This user is already active.');
    }
    const temporaryPassword = newTemporaryPassword(target.username);
    const passwordHash = await hashPassword(temporaryPassword, this.env.PASSWORD_HASH_COST);
    const user = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: target.id },
        data: {
          status: 'ACTIVE',
          deactivatedAt: null,
          passwordHash,
          passwordChangedAt: this.clock.now(),
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      await this.record(
        tx,
        'user.reactivated',
        updated,
        `Reactivated ${updated.displayName} with a new temporary password`,
      );
      return updated;
    });
    return { user: await this.present(user), temporaryPassword };
  }

  /**
   * Forgotten password: a new temporary password (shown once), every session ends, the lock is
   * cleared. Needs the admin's own password again.
   */
  async resetPassword(
    actor: Authenticated,
    id: string,
    password: string,
  ): Promise<TemporaryPasswordResponse> {
    const target = await this.find(id);
    this.notOnYourself(actor, target, 'reset the password of');
    await this.assertMayHandleRole(actor, target.roleKey);
    if (target.status !== 'ACTIVE') {
      throw apiError(
        HttpStatus.CONFLICT,
        'USER_DEACTIVATED',
        'This user is deactivated. Reactivate them instead; that gives a new temporary password.',
      );
    }
    await this.auth.confirmPassword(actor, password);
    const temporaryPassword = newTemporaryPassword(target.username);
    const passwordHash = await hashPassword(temporaryPassword, this.env.PASSWORD_HASH_COST);
    const now = this.clock.now();
    // New password and the end of their sessions happen together, or not at all.
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'password_reset_by_admin' },
      });
      await this.record(
        tx,
        'user.password_reset',
        target,
        `Reset the password of ${target.displayName}; their sessions ended`,
      );
      return tx.user.update({
        where: { id: target.id },
        data: {
          passwordHash,
          passwordChangedAt: now,
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
    });
    return { user: await this.present(user), temporaryPassword };
  }

  /**
   * Lost phone without recovery codes: two-factor is removed and every session ends. A role that
   * requires it must set it up again at the next sign-in. Needs the admin's own password again.
   */
  async resetTwoFactor(actor: Authenticated, id: string, password: string): Promise<AdminUser> {
    const target = await this.find(id);
    this.notOnYourself(actor, target, 'reset two-factor for');
    await this.assertMayHandleRole(actor, target.roleKey);
    await this.auth.confirmPassword(actor, password);
    const now = this.clock.now();
    // Two-factor removed and every session ended together, or not at all.
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.recoveryCode.deleteMany({ where: { userId: target.id } });
      await tx.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'two_factor_reset_by_admin' },
      });
      await this.record(
        tx,
        'user.two_factor_reset',
        target,
        `Removed two-factor sign-in for ${target.displayName}; their sessions ended`,
      );
      return tx.user.update({
        where: { id: target.id },
        data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null },
      });
    });
    return this.present(user);
  }

  /** Locked after too many wrong tries: allow tries again now. */
  async unlock(id: string): Promise<AdminUser> {
    const target = await this.find(id);
    const user = await this.prisma.$transaction(async (tx) => {
      await this.record(tx, 'user.unlocked', target, `Unlocked ${target.displayName}`);
      return tx.user.update({
        where: { id: target.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    });
    return this.present(user);
  }

  /** Projects assigned to a user (Admin > Users > Projects). */
  async projects(actor: Authenticated, id: string): Promise<UserProjectsResponse> {
    const target = await this.find(id);
    const [role, rows] = await Promise.all([
      this.prisma.role.findUnique({
        where: { key: target.roleKey },
        select: { allProjects: true },
      }),
      this.prisma.projectAssignment.findMany({
        // Only projects the asker can see themselves: the rest are not revealed.
        where: { userId: target.id, project: this.projectAccess.projectWhere(actor) },
        select: { projectId: true },
        orderBy: { project: { code: 'asc' } },
      }),
    ]);
    return {
      userId: target.id,
      allProjects: role?.allProjects ?? false,
      projectIds: rows.map((r) => r.projectId),
    };
  }

  /**
   * Replace a user's project assignments. It grants access, so it needs the actor's password, is
   * not allowed on yourself, and only touches projects the actor can see: assignments to other
   * projects stay as they are, and assigning a project you cannot see is refused.
   */
  async setProjects(
    actor: Authenticated,
    id: string,
    input: SetUserProjectsRequest,
  ): Promise<UserProjectsResponse> {
    const target = await this.find(id);
    this.notOnYourself(actor, target, 'change the projects of');
    // Password first, so project ids cannot be probed without it.
    await this.auth.confirmPassword(actor, input.password);
    const wanted = [...new Set(input.projectIds)];
    const visible = await this.prisma.project.findMany({
      where: this.projectAccess.projectWhere(actor),
      select: { id: true },
    });
    const visibleIds = new Set(visible.map((p) => p.id));
    const unknown = wanted.filter((p) => !visibleIds.has(p));
    if (unknown.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        ACCESS_ERROR_CODES.projectNotFound,
        'Some of these projects do not exist.',
        unknown.map((p) => `projectIds: ${p.slice(0, 64)}`),
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.projectAssignment.findMany({
        where: { userId: target.id, projectId: { in: [...visibleIds] } },
        select: { projectId: true },
      });
      const had = new Set(before.map((b) => b.projectId));
      await tx.projectAssignment.deleteMany({
        where: { userId: target.id, projectId: { in: [...visibleIds], notIn: wanted } },
      });
      await tx.projectAssignment.createMany({
        data: wanted.map((projectId) => ({
          userId: target.id,
          projectId,
          assignedById: actor.user.id,
        })),
        skipDuplicates: true,
      });
      const added = wanted.filter((p) => !had.has(p));
      const removed = [...had].filter((p) => !wanted.includes(p));
      if (added.length || removed.length) {
        const codes = await tx.project.findMany({
          where: { id: { in: [...added, ...removed] } },
          select: { id: true, code: true },
        });
        const code = (id: string) => codes.find((c) => c.id === id)?.code ?? id;
        await this.record(
          tx,
          'user.projects_changed',
          target,
          [
            added.length ? `added ${added.map(code).join(', ')}` : '',
            removed.length ? `removed ${removed.map(code).join(', ')}` : '',
          ]
            .filter(Boolean)
            .join('; ')
            .replace(/^./, (c) => `Projects of ${target.displayName}: ${c}`),
          { details: { added: added.map(code), removed: removed.map(code) } },
        );
      }
    });
    return this.projects(actor, target.id);
  }
}
