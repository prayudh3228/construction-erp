import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { labourActionSchema, labourStatementSchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { LabourService } from './labour.service';
@Controller('labour-statements')
export class LabourController {
  constructor(private readonly labour: LabourService) {}
  @Get() @RequirePermission('labour_contractors', 'view') list(@CurrentAuth() a: Authenticated) {
    return this.labour.list(a);
  }
  @Get('options') @RequirePermission('labour_contractors', 'create') options(
    @CurrentAuth() a: Authenticated,
  ) {
    return this.labour.options(a);
  }
  @Post() @RequirePermission('labour_contractors', 'create') create(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.labour.create(a, parseBody(labourStatementSchema, b));
  }
  @Post(':id/submit') @RequirePermission('labour_contractors', 'edit') submit(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.labour.action(a, id, parseBody(labourActionSchema, b), 'submit');
  }
  @Post(':id/approve') @RequirePermission('labour_contractors', 'approve') approve(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.labour.action(a, id, parseBody(labourActionSchema, b), 'approve');
  }
  @Post(':id/paid') @RequirePermission('labour_contractors', 'edit') paid(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.labour.action(a, id, parseBody(labourActionSchema, b), 'paid');
  }
}
