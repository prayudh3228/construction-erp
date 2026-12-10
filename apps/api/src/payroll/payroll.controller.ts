import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import {
  employeePaySchema,
  payrollActionSchema,
  payrollPolicySchema,
  payrollRunSchema,
} from '@erp/shared';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { PayrollService } from './payroll.service';

@Controller('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}
  @Get('policies') @RequirePermission('payroll', 'view') policies() {
    return this.payroll.policies();
  }
  @Put('policies') @RequirePermission('settings', 'edit') policy(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.payroll.setPolicy(a, parseBody(payrollPolicySchema, b));
  }
  @Get('pay-versions') @RequirePermission('payroll', 'view') payVersions() {
    return this.payroll.payVersions();
  }
  @Get('employees') @RequirePermission('payroll', 'view') employees() {
    return this.payroll.employeeOptions();
  }
  @Post('pay-versions') @RequirePermission('payroll', 'edit') pay(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.payroll.setPay(a, parseBody(employeePaySchema, b));
  }
  @Get('runs') @RequirePermission('payroll', 'view') runs() {
    return this.payroll.runs();
  }
  @Post('runs') @RequirePermission('payroll', 'create') create(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.payroll.createRun(a, parseBody(payrollRunSchema, b));
  }
  @Post('runs/:id/submit') @RequirePermission('payroll', 'edit') submit(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.payroll.action(a, id, parseBody(payrollActionSchema, b), 'submit');
  }
  @Post('runs/:id/approve') @RequirePermission('payroll', 'approve') approve(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.payroll.action(a, id, parseBody(payrollActionSchema, b), 'approve');
  }
  @Post('runs/:id/paid') @RequirePermission('payroll', 'edit') paid(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.payroll.action(a, id, parseBody(payrollActionSchema, b), 'paid');
  }
}

@Controller('admin/settings/payroll')
export class PayrollSettingsController {
  constructor(private readonly payroll: PayrollService) {}
  @Get() @RequirePermission('settings', 'view') policies() {
    return this.payroll.policies();
  }
  @Post() @RequirePermission('settings', 'edit') add(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.payroll.setPolicy(a, parseBody(payrollPolicySchema, b));
  }
}
