import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_ERROR_CODES, type Action, type ModuleKey, hasGrant } from '@erp/shared';
import { apiError } from '../common/api-error';
import { type AuthedRequest, IS_PUBLIC } from './decorators';

export const REQUIRED_PERMISSION = 'access:requiredPermission';
export const NO_PERMISSION_REQUIRED = 'access:noPermissionRequired';

export interface RequiredPermission {
  module: ModuleKey;
  action: Action;
}

/**
 * The permission a route needs: a module and an action (docs/PERMISSIONS.md). Put it on every
 * route of every business controller; the global PermissionGuard checks it on every request.
 */
export const RequirePermission = (module: ModuleKey, action: Action) =>
  SetMetadata(REQUIRED_PERMISSION, { module, action } satisfies RequiredPermission);

/**
 * For signed-in routes about the user themselves (who am I, sign out, change my password, my
 * projects). Every non-public route must carry this or @RequirePermission; a route with neither
 * is refused (fail closed), and a test checks that none exists.
 */
export const NoPermissionRequired = () => SetMetadata(NO_PERMISSION_REQUIRED, true);

export function forbidden(): never {
  throw apiError(
    HttpStatus.FORBIDDEN,
    ACCESS_ERROR_CODES.forbidden,
    'You do not have access to this.',
  );
}

/**
 * Global guard, after AuthGuard: the signed-in user's role must hold the route's permission.
 * Roles are read fresh on every request (AuthGuard loads them), so a change applies at once.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const required = this.reflector.getAllAndOverride<RequiredPermission | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    if (!required) {
      if (this.reflector.getAllAndOverride<boolean>(NO_PERMISSION_REQUIRED, targets)) return true;
      // A route that forgot to say what it needs is refused, never left open.
      this.logger.error(
        `Route ${context.getClass().name}.${context.getHandler().name} declares no permission; refused.`,
      );
      forbidden();
    }

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const role = req.auth?.role;
    if (role && hasGrant(role.grants, required.module, required.action)) return true;
    forbidden();
  }
}
