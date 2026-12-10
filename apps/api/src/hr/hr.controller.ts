import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import {
  attendanceSchema,
  mobileAttendanceMutationSchema,
  employeeSchema,
  employeeUpdateSchema,
  hrSettingsSchema,
  leaveActionSchema,
  leaveSchema,
  leaveUpdateSchema,
} from '@erp/shared';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { HrService } from './hr.service';

@Controller('employees')
export class HrController {
  constructor(private readonly hr: HrService) {}

  @Get()
  @RequirePermission('employees', 'view')
  employees() {
    return this.hr.employees();
  }

  @Get('attendance-options')
  @RequirePermission('attendance', 'view')
  attendanceEmployees() {
    return this.hr.attendanceEmployees();
  }

  @Post()
  @RequirePermission('employees', 'create')
  createEmployee(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.hr.createEmployee(auth, parseBody(employeeSchema, body));
  }

  @Patch(':id')
  @RequirePermission('employees', 'edit')
  updateEmployee(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const req = parseBody(employeeUpdateSchema, body);
    return this.hr.updateEmployee(auth, id, req.expectedUpdatedAt, req.values);
  }

  @Get('attendance')
  @RequirePermission('attendance', 'view')
  attendance(@Query() query: unknown) {
    return this.hr.attendance(parseBody(z.object({ date: z.string().date() }), query).date);
  }

  @Get('attendance/self')
  @RequirePermission('attendance', 'view')
  myAttendance(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    const q = parseBody(z.object({ date: z.string().date(), projectId: z.string().uuid() }), query);
    return this.hr.myAttendance(auth, q.date, q.projectId);
  }

  @Post('attendance')
  @RequirePermission('attendance', 'create')
  recordAttendance(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.hr.recordAttendance(auth, parseBody(attendanceSchema, body));
  }

  @Post('attendance/mobile')
  @RequirePermission('attendance', 'create')
  mobileAttendance(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.hr.mobileAttendance(auth, parseBody(mobileAttendanceMutationSchema, body));
  }

  @Get('leaves')
  @RequirePermission('employees', 'view')
  leaves() {
    return this.hr.leaves();
  }

  @Get('leave-types')
  @RequirePermission('employees', 'view')
  leaveTypes() {
    return this.hr.settings();
  }

  @Post('leaves')
  @RequirePermission('employees', 'create')
  createLeave(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.hr.createLeave(auth, parseBody(leaveSchema, body));
  }

  @Patch('leaves/:id')
  @RequirePermission('employees', 'edit')
  updateLeave(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(leaveUpdateSchema, body);
    return this.hr.updateLeave(auth, id, req.expectedUpdatedAt, req.values);
  }

  @Post('leaves/:id/approve')
  @RequirePermission('employees', 'approve')
  approveLeave(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(leaveActionSchema, body);
    return this.hr.leaveAction(auth, id, req.expectedUpdatedAt, 'approve', req.note);
  }

  @Post('leaves/:id/return')
  @RequirePermission('employees', 'approve')
  returnLeave(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(leaveActionSchema, body);
    return this.hr.leaveAction(auth, id, req.expectedUpdatedAt, 'return', req.note);
  }

  @Post('leaves/:id/reject')
  @RequirePermission('employees', 'approve')
  rejectLeave(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(leaveActionSchema, body);
    return this.hr.leaveAction(auth, id, req.expectedUpdatedAt, 'reject', req.note);
  }
}

@Controller('admin/settings/hr')
export class HrSettingsController {
  constructor(private readonly hr: HrService) {}

  @Get()
  @RequirePermission('settings', 'view')
  get() {
    return this.hr.settings();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.hr.updateSettings(auth, parseBody(hrSettingsSchema, body));
  }
}
