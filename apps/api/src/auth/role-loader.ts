import { HttpStatus, Injectable } from '@nestjs/common';
import { ACCESS_ERROR_CODES, type Grants, pairsToGrants } from '@erp/shared';
import { apiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';

/** A user's role as the API uses it on every request: what it may do and see. */
export interface ResolvedRole {
  key: string;
  name: string;
  allProjects: boolean;
  requiresMfa: boolean;
  grants: Grants;
}

/** The shape Prisma returns for `include: ROLE_WITH_PERMISSIONS`. */
export interface RoleRow {
  key: string;
  name: string;
  allProjects: boolean;
  requiresMfa: boolean;
  permissions: { module: string; action: string }[];
}

export const ROLE_WITH_PERMISSIONS = {
  include: { permissions: { select: { module: true, action: true } } },
} as const;

export function resolveRole(row: RoleRow): ResolvedRole {
  return {
    key: row.key,
    name: row.name,
    allProjects: row.allProjects,
    requiresMfa: row.requiresMfa,
    grants: pairsToGrants(row.permissions),
  };
}

/**
 * Reads roles fresh from the database (no cache), so a change to a role or to someone's role
 * applies on their very next request.
 */
@Injectable()
export class RoleLoader {
  constructor(private readonly prisma: PrismaService) {}

  async load(key: string): Promise<ResolvedRole> {
    const row = await this.prisma.role.findUnique({ where: { key }, ...ROLE_WITH_PERMISSIONS });
    if (!row) {
      // Cannot happen while the foreign key holds; refuse rather than guess.
      throw apiError(HttpStatus.FORBIDDEN, ACCESS_ERROR_CODES.forbidden, 'Your role is missing.');
    }
    return resolveRole(row);
  }
}
