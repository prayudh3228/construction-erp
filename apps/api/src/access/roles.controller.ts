import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type Role,
  createRoleRequestSchema,
  deleteRoleRequestSchema,
  updateRoleRequestSchema,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { RolesService } from './roles.service';

/** Roles and permissions (Admin > Roles). See docs/PERMISSIONS.md. */
@ApiTags('admin: roles')
@Controller('admin/roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermission('roles', 'view')
  @ApiOperation({ summary: 'Every role with its permissions and number of active users' })
  list(): Promise<Role[]> {
    return this.roles.list();
  }

  @Get(':key')
  @RequirePermission('roles', 'view')
  @ApiOperation({ summary: 'One role' })
  get(@Param('key') key: string): Promise<Role> {
    return this.roles.get(key);
  }

  @Post()
  @RequirePermission('roles', 'create')
  @ApiOperation({ summary: 'Add a role; needs your password' })
  create(@CurrentAuth() actor: Authenticated, @Body() body: unknown): Promise<Role> {
    return this.roles.create(actor, parseBody(createRoleRequestSchema, body));
  }

  @Patch(':key')
  @RequirePermission('roles', 'edit')
  @ApiOperation({ summary: 'Change a role; changes to access need your password' })
  update(
    @CurrentAuth() actor: Authenticated,
    @Param('key') key: string,
    @Body() body: unknown,
  ): Promise<Role> {
    return this.roles.update(actor, key, parseBody(updateRoleRequestSchema, body));
  }

  @Delete(':key')
  @HttpCode(204)
  @RequirePermission('roles', 'delete')
  @ApiOperation({ summary: 'Delete an added role nobody holds; needs your password' })
  async delete(
    @CurrentAuth() actor: Authenticated,
    @Param('key') key: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { password } = parseBody(deleteRoleRequestSchema, body);
    await this.roles.delete(actor, key, password);
  }
}
