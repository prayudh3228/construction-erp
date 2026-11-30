import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdminUser,
  type TemporaryPasswordResponse,
  adminConfirmRequestSchema,
  createUserRequestSchema,
  updateUserRequestSchema,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequireRoles, RolesGuard } from '../auth/roles.guard';
import { parseBody } from '../common/api-error';
import { UsersService } from './users.service';

/** User administration. PROVISIONAL: Admin role only, until the Phase 3 permission model. */
@ApiTags('admin: users')
@Controller('admin/users')
@UseGuards(RolesGuard)
@RequireRoles('admin')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'All users (active first)' })
  list(): Promise<AdminUser[]> {
    return this.users.list();
  }

  @Post()
  @ApiOperation({ summary: 'Create a user; returns a temporary password ONCE' })
  create(
    @CurrentAuth() actor: Authenticated,
    @Body() body: unknown,
  ): Promise<TemporaryPasswordResponse> {
    return this.users.create(actor, parseBody(createUserRequestSchema, body));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change name, email or role' })
  update(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminUser> {
    return this.users.update(actor, id, parseBody(updateUserRequestSchema, body));
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Leaver: block sign-in and end every session now' })
  deactivate(@CurrentAuth() actor: Authenticated, @Param('id') id: string): Promise<AdminUser> {
    return this.users.deactivate(actor, id);
  }

  @Post(':id/reactivate')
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
  @HttpCode(200)
  @ApiOperation({ summary: 'Clear a lock after too many wrong tries' })
  unlock(@Param('id') id: string): Promise<AdminUser> {
    return this.users.unlock(id);
  }
}
