import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ACCESS_ERROR_CODES,
  type Grants,
  type Role,
  type RoleOption,
  SYSTEM_ROLE_KEYS,
  addedGrants,
  grantsToPairs,
  getApprovalSubject,
  getModule,
  toIsoDateInIndia,
  hasGrant,
  normalizeGrants,
  pairsToGrants,
  roleRuleProblems,
  type createRoleRequestSchema,
  type updateRoleRequestSchema,
} from '@erp/shared';
import { type z } from 'zod';
import { type Authenticated, AuthService } from '../auth/auth.service';
import { AuditService, diffFields } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type CreateRole = z.output<typeof createRoleRequestSchema>;
type UpdateRole = z.output<typeof updateRoleRequestSchema>;

const WITH_DETAILS = {
  include: {
    permissions: { select: { module: true, action: true } },
    _count: { select: { users: { where: { status: 'ACTIVE' } } } },
  },
} as const;

type RoleWithDetails = Prisma.RoleGetPayload<typeof WITH_DETAILS>;

function present(row: RoleWithDetails): Role {
  return {
    key: row.key,
    name: row.name,
    description: row.description,
    system: row.system,
    allProjects: row.allProjects,
    requiresMfa: row.requiresMfa,
    grants: pairsToGrants(row.permissions),
    userCount: row._count.users,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function sameGrants(a: Grants, b: Grants): boolean {
  return JSON.stringify(normalizeGrants(a)) === JSON.stringify(normalizeGrants(b));
}

/**
 * Roles and what each may do. Every change that alters access asks for the actor's password
 * again; guard rails (roleRuleProblems) keep the company able to manage access and keep two-factor
 * on where the brief requires it. Every change is recorded in the audit log, in the same
 * transaction, with the permissions added and removed.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<Role[]> {
    const rows = await this.prisma.role.findMany(WITH_DETAILS);
    return sortRoles(rows.map(present));
  }

  async options(): Promise<RoleOption[]> {
    const rows = await this.prisma.role.findMany({
      select: { key: true, name: true, system: true, allProjects: true, requiresMfa: true },
    });
    return sortRoles(rows);
  }

  async get(key: string): Promise<Role> {
    const row = await this.prisma.role.findUnique({ where: { key }, ...WITH_DETAILS });
    if (!row) throw roleNotFound();
    return present(row);
  }

  private assertRules(key: string, role: Parameters<typeof roleRuleProblems>[1]): void {
    const problems = roleRuleProblems(key, role);
    if (problems.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        ACCESS_ERROR_CODES.invalidRole,
        'This role breaks a rule.',
        problems,
      );
    }
  }

  async create(actor: Authenticated, input: CreateRole): Promise<Role> {
    this.assertRules(input.key, input);
    await this.auth.confirmPassword(actor, input.password);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.role.create({
          data: {
            key: input.key,
            name: input.name,
            description: input.description,
            system: false,
            allProjects: input.allProjects,
            requiresMfa: input.requiresMfa,
            permissions: { create: grantsToPairs(input.grants) },
          },
        });
        const pairs = grantsToPairs(input.grants);
        await this.audit.record(
          {
            event: 'role.created',
            area: 'roles',
            entityType: 'role',
            entityId: input.key,
            entityLabel: input.name,
            summary: `Created the role ${input.name} with ${pairs.length} permission${pairs.length === 1 ? '' : 's'}`,
            details: {
              allProjects: input.allProjects,
              requiresMfa: input.requiresMfa,
              permissions: pairs.map(permissionLabel),
            },
          },
          tx,
        );
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw apiError(
          HttpStatus.CONFLICT,
          ACCESS_ERROR_CODES.roleKeyTaken,
          'A role with this key already exists.',
        );
      }
      throw e;
    }
    return this.get(input.key);
  }

  /**
   * The checks for an access change, given the role as it stands and the request. Run once before
   * the password is asked (quick answers) and again under the row lock on the fresh row, so two
   * admins editing at once can never combine into a role that breaks a rule.
   */
  private planUpdate(actor: Authenticated, key: string, current: Role, input: UpdateRole) {
    const next = {
      grants: input.grants ?? current.grants,
      allProjects: input.allProjects ?? current.allProjects,
      requiresMfa: input.requiresMfa ?? current.requiresMfa,
    };
    const accessChange =
      !sameGrants(next.grants, current.grants) ||
      next.allProjects !== current.allProjects ||
      next.requiresMfa !== current.requiresMfa;
    if (accessChange) {
      this.assertRules(key, next);
      if (actor.role.key === key) {
        // Nobody removes their own ability to manage roles (they could not undo it)...
        if (!hasGrant(next.grants, 'roles', 'edit')) {
          throw apiError(
            HttpStatus.CONFLICT,
            ACCESS_ERROR_CODES.forbidden,
            'You cannot take role management away from your own role. Ask another admin.',
          );
        }
        // ...and nobody widens their own access: that takes a second person (so an Admin
        // cannot quietly give themselves payroll).
        if (
          addedGrants(current.grants, next.grants).length ||
          (next.allProjects && !current.allProjects)
        ) {
          throw apiError(
            HttpStatus.CONFLICT,
            ACCESS_ERROR_CODES.forbidden,
            'You cannot add access to your own role. Ask another admin to make this change.',
          );
        }
      }
    }
    return { next, accessChange };
  }

  async update(actor: Authenticated, key: string, input: UpdateRole): Promise<Role> {
    const { accessChange } = this.planUpdate(actor, key, await this.get(key), input);
    if (accessChange) await this.auth.confirmPassword(actor, input.password);
    await this.prisma.$transaction(async (tx) => {
      // One change to a role at a time: lock the row, then decide on what is there now.
      await tx.$queryRaw`SELECT key FROM roles WHERE key = ${key} FOR UPDATE`;
      const row = await tx.role.findUnique({ where: { key }, ...WITH_DETAILS });
      if (!row) throw roleNotFound();
      const fresh = this.planUpdate(actor, key, present(row), input);
      await this.assertApproversKeepApprove(tx, key, fresh.next.grants);
      if (fresh.accessChange && !accessChange) {
        // Someone else changed the role meanwhile, so this edit now changes access too.
        await this.auth.confirmPassword(actor, input.password);
      }
      await tx.role.update({
        where: { key },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.allProjects !== undefined ? { allProjects: input.allProjects } : {}),
          ...(input.requiresMfa !== undefined ? { requiresMfa: input.requiresMfa } : {}),
        },
      });
      if (input.grants !== undefined) {
        await tx.rolePermission.deleteMany({ where: { roleKey: key } });
        await tx.rolePermission.createMany({
          data: grantsToPairs(fresh.next.grants).map((p) => ({ roleKey: key, ...p })),
        });
      }
      const before = present(row);
      const after = {
        name: input.name ?? before.name,
        description: input.description ?? before.description,
        allProjects: fresh.next.allProjects,
        requiresMfa: fresh.next.requiresMfa,
      };
      const changes = diffFields(before, after, [
        'name',
        'description',
        'allProjects',
        'requiresMfa',
      ]);
      const added = addedGrants(before.grants, fresh.next.grants).map(permissionLabel);
      const removed = addedGrants(fresh.next.grants, before.grants).map(permissionLabel);
      if (added.length) changes.push({ field: 'permissions added', from: null, to: added });
      if (removed.length) changes.push({ field: 'permissions removed', from: removed, to: null });
      if (changes.length) {
        const sensitive = addedGrants(before.grants, fresh.next.grants).some(
          (g) => getModule(g.module)?.sensitive,
        );
        await this.audit.record(
          {
            event: 'role.updated',
            area: 'roles',
            entityType: 'role',
            entityId: key,
            entityLabel: after.name,
            summary: [
              `Changed the role ${after.name}`,
              added.length
                ? `${added.length} permission${added.length === 1 ? '' : 's'} added`
                : '',
              removed.length
                ? `${removed.length} permission${removed.length === 1 ? '' : 's'} removed`
                : '',
              sensitive ? 'includes sensitive data' : '',
            ]
              .filter(Boolean)
              .join('; '),
            changes,
            details: { sensitiveAdded: sensitive },
          },
          tx,
        );
      }
    });
    return this.get(key);
  }

  async delete(actor: Authenticated, key: string, password: string): Promise<void> {
    const current = await this.get(key);
    if (current.system) {
      throw apiError(
        HttpStatus.CONFLICT,
        ACCESS_ERROR_CODES.systemRole,
        'Built-in roles cannot be deleted. You can change what they may do.',
      );
    }
    await this.auth.confirmPassword(actor, password);
    // Leavers keep their role for the record, so any user at all blocks deletion.
    const holders = await this.prisma.user.count({ where: { roleKey: key } });
    if (holders > 0) throw roleInUse(holders);
    await this.assertNotInApprovalLimits(key);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.role.delete({ where: { key } });
        await this.audit.record(
          {
            event: 'role.deleted',
            area: 'roles',
            entityType: 'role',
            entityId: key,
            entityLabel: current.name,
            summary: `Deleted the role ${current.name}`,
            details: { permissions: grantsToPairs(current.grants).map(permissionLabel) },
          },
          tx,
        );
      });
    } catch (e) {
      // Someone was given the role in the meantime (the foreign key refuses).
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2003', 'P2014'].includes(e.code)
      ) {
        await this.assertNotInApprovalLimits(key);
        throw roleInUse(1);
      }
      throw e;
    }
  }

  /**
   * A role named in approval limits that apply today or later must keep the approve permission
   * of that module, or those amounts could no longer be approved by anyone.
   */
  private async assertApproversKeepApprove(
    tx: Prisma.TransactionClient,
    key: string,
    grants: Grants,
  ): Promise<void> {
    const levels = await tx.approvalLevel.findMany({
      where: { roleKey: key },
      select: { version: { select: { id: true, subject: true, effectiveFrom: true } } },
    });
    if (!levels.length) return;
    const versions = await tx.approvalPolicyVersion.findMany({
      select: { id: true, subject: true, effectiveFrom: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    const today = toIsoDateInIndia(new Date());
    const inForce = (v: { id: string; subject: string; effectiveFrom: Date }) => {
      if (v.effectiveFrom.toISOString().slice(0, 10) >= today) return true;
      const current = versions.find(
        (x) => x.subject === v.subject && x.effectiveFrom.toISOString().slice(0, 10) <= today,
      );
      return current?.id === v.id;
    };
    const blocked = new Set<string>();
    for (const { version } of levels) {
      const subject = getApprovalSubject(version.subject);
      if (subject && inForce(version) && !hasGrant(grants, subject.module, 'approve')) {
        blocked.add(subject.label.toLowerCase());
      }
    }
    if (blocked.size) {
      throw apiError(
        HttpStatus.CONFLICT,
        ACCESS_ERROR_CODES.roleInUse,
        `This role approves ${[...blocked].join(', ')} in the approval limits. Change those limits first (Company settings > Approval limits), then remove the approve permission.`,
      );
    }
  }

  /** A role named in approval limits (any version, past ones included) cannot be deleted. */
  private async assertNotInApprovalLimits(key: string): Promise<void> {
    const used = await this.prisma.approvalLevel.findFirst({
      where: { roleKey: key },
      select: { version: { select: { subject: true } } },
    });
    if (used) {
      throw apiError(
        HttpStatus.CONFLICT,
        ACCESS_ERROR_CODES.roleInUse,
        'This role is named in approval limits (Company settings > Approval limits). Approval history keeps it, so it cannot be deleted.',
      );
    }
  }
}

/** "Payroll: approve", for the audit log. */
function permissionLabel(p: { module: string; action: string }): string {
  return `${getModule(p.module as Parameters<typeof getModule>[0]).label}: ${p.action}`;
}

/** Built-in roles in their usual order, then added roles by name. */
function sortRoles<T extends { key: string; name: string; system: boolean }>(roles: T[]): T[] {
  const rank = (r: T) => {
    const i = (SYSTEM_ROLE_KEYS as readonly string[]).indexOf(r.key);
    return r.system && i >= 0 ? i : SYSTEM_ROLE_KEYS.length;
  };
  return [...roles].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en-IN'));
}

function roleNotFound() {
  return apiError(HttpStatus.NOT_FOUND, ACCESS_ERROR_CODES.roleNotFound, 'There is no such role.');
}

function roleInUse(count: number) {
  return apiError(
    HttpStatus.CONFLICT,
    ACCESS_ERROR_CODES.roleInUse,
    `${count === 1 ? 'A user still has' : `${count} users still have`} this role (leavers included). Give them another role first.`,
  );
}
