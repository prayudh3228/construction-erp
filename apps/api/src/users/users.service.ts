import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  ADMIN_ERROR_CODES,
  type AdminUser,
  type CreateUserRequest,
  type TemporaryPasswordResponse,
  type UpdateUserRequest,
  checkPassword,
  roleKeySchema,
} from '@erp/shared';
import { randomInt } from 'node:crypto';
import { type Authenticated, AuthService } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { hashPassword } from '../auth/password-hasher';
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
 * Recording who did what (audit log) arrives in Phase 4.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  toAdminUser(user: User): AdminUser {
    const now = this.clock.now();
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      role: roleKeySchema.parse(user.roleKey),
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
    });
    return users.map((u) => this.toAdminUser(u));
  }

  private async find(id: string): Promise<User> {
    const user = /^[0-9a-f-]{36}$/i.test(id)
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
    await this.auth.confirmPassword(actor, input.password);
    const temporaryPassword = newTemporaryPassword(input.username);
    try {
      const user = await this.prisma.user.create({
        data: {
          username: input.username,
          displayName: input.displayName,
          email: input.email ?? null,
          roleKey: input.role,
          passwordHash: await hashPassword(temporaryPassword, this.env.PASSWORD_HASH_COST),
          mustChangePassword: true,
        },
      });
      return { user: this.toAdminUser(user), temporaryPassword };
    } catch (e) {
      this.translateUnique(e);
    }
  }

  async update(actor: Authenticated, id: string, input: UpdateUserRequest): Promise<AdminUser> {
    const target = await this.find(id);
    const roleChange = input.role !== undefined && input.role !== target.roleKey;
    if (roleChange) {
      this.notOnYourself(actor, target, 'change the role of');
      // A new role changes what the person may do: the admin confirms with their password.
      await this.auth.confirmPassword(actor, input.password);
    }
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        if (roleChange) await this.assertNotLastAdmin(tx, target.id, 'change the role of');
        return tx.user.update({
          where: { id: target.id },
          data: {
            ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(input.role !== undefined ? { roleKey: input.role } : {}),
          },
        });
      });
      return this.toAdminUser(user);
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
    const now = this.clock.now();
    const user = await this.prisma.$transaction(async (tx) => {
      await this.assertNotLastAdmin(tx, target.id, 'deactivate');
      const current = await tx.user.findUniqueOrThrow({ where: { id: target.id } });
      if (current.status !== 'ACTIVE') return current;
      await tx.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'user_deactivated' },
      });
      return tx.user.update({
        where: { id: target.id },
        data: { status: 'DEACTIVATED', deactivatedAt: now },
      });
    });
    return this.toAdminUser(user);
  }

  /** Someone coming back: active again, with a new temporary password to change at sign-in. */
  async reactivate(
    actor: Authenticated,
    id: string,
    password: string,
  ): Promise<TemporaryPasswordResponse> {
    const target = await this.find(id);
    await this.auth.confirmPassword(actor, password);
    if (target.status === 'ACTIVE') {
      throw apiError(HttpStatus.CONFLICT, 'ALREADY_ACTIVE', 'This user is already active.');
    }
    const temporaryPassword = newTemporaryPassword(target.username);
    const user = await this.prisma.user.update({
      where: { id: target.id },
      data: {
        status: 'ACTIVE',
        deactivatedAt: null,
        passwordHash: await hashPassword(temporaryPassword, this.env.PASSWORD_HASH_COST),
        passwordChangedAt: this.clock.now(),
        mustChangePassword: true,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    return { user: this.toAdminUser(user), temporaryPassword };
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
    return { user: this.toAdminUser(user), temporaryPassword };
  }

  /**
   * Lost phone without recovery codes: two-factor is removed and every session ends. A role that
   * requires it must set it up again at the next sign-in. Needs the admin's own password again.
   */
  async resetTwoFactor(actor: Authenticated, id: string, password: string): Promise<AdminUser> {
    const target = await this.find(id);
    this.notOnYourself(actor, target, 'reset two-factor for');
    await this.auth.confirmPassword(actor, password);
    const now = this.clock.now();
    // Two-factor removed and every session ended together, or not at all.
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.recoveryCode.deleteMany({ where: { userId: target.id } });
      await tx.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'two_factor_reset_by_admin' },
      });
      return tx.user.update({
        where: { id: target.id },
        data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null },
      });
    });
    return this.toAdminUser(user);
  }

  /** Locked after too many wrong tries: allow tries again now. */
  async unlock(id: string): Promise<AdminUser> {
    const target = await this.find(id);
    const user = await this.prisma.user.update({
      where: { id: target.id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
    return this.toAdminUser(user);
  }
}
