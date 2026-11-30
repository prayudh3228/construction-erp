import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ADMIN_ERROR_CODES, type RoleKey } from '@erp/shared';
import { apiError } from '../common/api-error';
import { type AuthedRequest } from './decorators';

const REQUIRE_ROLES = 'auth:requireRoles';

/**
 * PROVISIONAL (Phase 2c): limit a controller or route to some role keys. Phase 3 replaces this
 * with the permission matrix (role x module x action). Runs after the global AuthGuard, so the
 * user is known and fully signed in.
 */
export const RequireRoles = (...roles: RoleKey[]) => SetMetadata(REQUIRE_ROLES, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<RoleKey[] | undefined>(REQUIRE_ROLES, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles) return true;
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const role = req.auth?.user.roleKey as RoleKey | undefined;
    if (role && roles.includes(role)) return true;
    throw apiError(
      HttpStatus.FORBIDDEN,
      ADMIN_ERROR_CODES.forbidden,
      'You do not have access to this.',
    );
  }
}
