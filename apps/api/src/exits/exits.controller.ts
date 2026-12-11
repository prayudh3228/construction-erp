import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import {
  employeeExitActionSchema,
  employeeExitSchema,
  employeeExitUpdateSchema,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { ExitService } from './exits.service';
@Controller('employee-exits')
export class ExitController {
  constructor(private readonly exits: ExitService) {}
  @Get() @RequirePermission('employees', 'view') list() {
    return this.exits.list();
  }
  @Post() @RequirePermission('employees', 'create') create(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.exits.create(a, parseBody(employeeExitSchema, b));
  }
  @Patch(':id') @RequirePermission('employees', 'edit') update(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    const r = parseBody(employeeExitUpdateSchema, b);
    return this.exits.update(a, id, r.expectedUpdatedAt, r.values);
  }
  @Post(':id/submit') @RequirePermission('employees', 'edit') submit(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.exits.action(a, id, parseBody(employeeExitActionSchema, b), 'submit');
  }
  @Post(':id/approve') @RequirePermission('employees', 'approve') approve(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.exits.action(a, id, parseBody(employeeExitActionSchema, b), 'approve');
  }
  @Post(':id/complete') @RequirePermission('employees', 'edit') complete(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.exits.action(a, id, parseBody(employeeExitActionSchema, b), 'complete');
  }
}
