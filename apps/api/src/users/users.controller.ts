import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdminUser,
  type RoleOption,
  type TemporaryPasswordResponse,
  type UserProjectsResponse,
  adminConfirmRequestSchema,
  createUserRequestSchema,
  setUserProjectsRequestSchema,
  updateUserRequestSchema,
} from '@erp/shared';
import { RolesService } from '../access/roles.service';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { UsersService } from './users.service';

/**
 * User administration: the `users` permission (Admin by default). Anyone who can create or edit
 * users can give any role, so that permission is for people trusted with all access.
 */
@ApiTags('admin: users')
@Controller('admin/users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly roles: RolesService,
  ) {}

  @Get('role-options')
  @RequirePermission('users', 'view')
  @ApiOperation({ summary: 'Roles to choose from in the user dialogs' })
  roleOptions(): Promise<RoleOption[]> {
    return this.roles.options();
  }

  @Get(':id/projects')
  @RequirePermission('users', 'view')
  @ApiOperation({ summary: 'Projects assigned to a user' })
  projects(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
  ): Promise<UserProjectsResponse> {
    return this.users.projects(actor, id);
  }

  @Put(':id/projects')
  @RequirePermission('users', 'edit')
  @ApiOperation({ summary: 'Replace the projects assigned to a user; needs your password' })
  setProjects(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<UserProjectsResponse> {
    return this.users.setProjects(actor, id, parseBody(setUserProjectsRequestSchema, body));
  }

  @Get()
  @RequirePermission('users', 'view')
  @ApiOperation({ summary: 'All users (active first)' })
  list(): Promise<AdminUser[]> {
    return this.users.list();
  }

  @Post()
  @RequirePermission('users', 'create')
  @ApiOperation({ summary: 'Create a user; returns a temporary password ONCE' })
  create(
    @CurrentAuth() actor: Authenticated,
    @Body() body: unknown,
  ): Promise<TemporaryPasswordResponse> {
    return this.users.create(actor, parseBody(createUserRequestSchema, body));
  }

  @Patch(':id')
  @RequirePermission('users', 'edit')
  @ApiOperation({ summary: 'Change name, email or role' })
  update(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminUser> {
    return this.users.update(actor, id, parseBody(updateUserRequestSchema, body));
  }

  @Post(':id/deactivate')
  @RequirePermission('users', 'edit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Leaver: block sign-in and end every session now' })
  deactivate(@CurrentAuth() actor: Authenticated, @Param('id') id: string): Promise<AdminUser> {
    return this.users.deactivate(actor, id);
  }

  @Post(':id/reactivate')
  @RequirePermission('users', 'edit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Allow sign-in again; returns a new temporary password ONCE' })
  reactivate(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TemporaryPasswordResponse> {
    const { password } = parseBody(adminConfirmRequestSchema, body);
    return this.users.reactivate(actor, id, password);
  }

  @Post(':id/reset-password')
  @RequirePermission('users', 'edit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'New temporary password (ONCE); ends their sessions; needs your password',
  })
  resetPassword(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TemporaryPasswordResponse> {
    const { password } = parseBody(adminConfirmRequestSchema, body);
    return this.users.resetPassword(actor, id, password);
  }

  @Post(':id/reset-two-factor')
  @RequirePermission('users', 'edit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remove two-factor (lost phone); ends their sessions; needs your password',
  })
  resetTwoFactor(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminUser> {
    const { password } = parseBody(adminConfirmRequestSchema, body);
    return this.users.resetTwoFactor(actor, id, password);
  }

  @Post(':id/unlock')
  @RequirePermission('users', 'edit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clear a lock after too many wrong tries' })
  unlock(@Param('id') id: string): Promise<AdminUser> {
    return this.users.unlock(id);
  }
}
