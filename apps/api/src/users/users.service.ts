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

  /** The company must always keep at least one active Admin. */
  private async assertNotLastAdmin(target: User, what: string): Promise<void> {
    if (target.roleKey !== 'admin' || target.status !== 'ACTIVE') return;
    const others = await this.prisma.user.count({
      where: { roleKey: 'admin', status: 'ACTIVE', id: { not: target.id } },
    });
    if (others === 0) {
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

  async create(input: CreateUserRequest): Promise<TemporaryPasswordResponse> {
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
    if (input.role !== undefined && input.role !== target.roleKey) {
      this.notOnYourself(actor, target, 'change the role of');
      if (target.roleKey === 'admin') await this.assertNotLastAdmin(target, 'change the role of');
    }
    try {
      const user = await this.prisma.user.update({
        where: { id: target.id },
        data: {
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.role !== undefined ? { roleKey: input.role } : {}),
        },
      });
      return this.toAdminUser(user);
    } catch (e) {
      this.translateUnique(e);
    }
  }

  /** Leaver: cannot sign in any more and every open session ends now. The record stays. */
  async deactivate(actor: Authenticated, id: string): Promise<AdminUser> {
    const target = await this.find(id);
    this.notOnYourself(actor, target, 'deactivate');
    await this.assertNotLastAdmin(target, 'deactivate');
    if (target.status === 'ACTIVE') await this.auth.deactivateUser(target.id);
    return this.toAdminUser(await this.find(id));
  }

  /** Someone coming back: active again, with a new temporary password to change at sign-in. */
  async reactivate(id: string): Promise<TemporaryPasswordResponse> {
    const target = await this.find(id);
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
    await this.auth.confirmPassword(actor, password);
    const temporaryPassword = newTemporaryPassword(target.username);
    const user = await this.prisma.user.update({
      where: { id: target.id },
      data: {
        passwordHash: await hashPassword(temporaryPassword, this.env.PASSWORD_HASH_COST),
        passwordChangedAt: this.clock.now(),
        mustChangePassword: true,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await this.auth.revokeAllSessions(target.id, 'password_reset_by_admin');
    // The admin's confirmed try does not count against them.
    await this.prisma.user.update({ where: { id: actor.user.id }, data: { failedLoginCount: 0 } });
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
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.recoveryCode.deleteMany({ where: { userId: target.id } });
      return tx.user.update({
        where: { id: target.id },
        data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null },
      });
    });
    await this.auth.revokeAllSessions(target.id, 'two_factor_reset_by_admin');
    await this.prisma.user.update({ where: { id: actor.user.id }, data: { failedLoginCount: 0 } });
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
