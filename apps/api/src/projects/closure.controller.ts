import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { closureActionSchema, closureSaveSchema, closureTemplateSchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { ProjectClosureService } from './closure.service';

@Controller('projects/:projectId/closure')
export class ProjectClosureController {
  constructor(private readonly s: ProjectClosureService) {}
  @Get() @RequirePermission('projects', 'view') get(
    @CurrentAuth() a: Authenticated,
    @Param('projectId') id: string,
  ) {
    return this.s.get(a, id);
  }
  @Get('template') @RequirePermission('projects', 'view') template(
    @CurrentAuth() a: Authenticated,
    @Param('projectId') id: string,
  ) {
    return this.s.template(a, id);
  }
  @Put() @RequirePermission('projects', 'edit') save(
    @CurrentAuth() a: Authenticated,
    @Param('projectId') id: string,
    @Body() b: unknown,
  ) {
    return this.s.save(a, id, parseBody(closureSaveSchema, b));
  }
  @Post('submit') @RequirePermission('projects', 'edit') submit(
    @CurrentAuth() a: Authenticated,
    @Param('projectId') id: string,
    @Body() b: unknown,
  ) {
    return this.s.action(a, id, parseBody(closureActionSchema, b), 'submit');
  }
  @Post('approve') @RequirePermission('projects', 'approve') approve(
    @CurrentAuth() a: Authenticated,
    @Param('projectId') id: string,
    @Body() b: unknown,
  ) {
    return this.s.action(a, id, parseBody(closureActionSchema, b), 'approve');
  }
  @Post('return') @RequirePermission('projects', 'approve') returnForChanges(
    @CurrentAuth() a: Authenticated,
    @Param('projectId') id: string,
    @Body() b: unknown,
  ) {
    return this.s.action(a, id, parseBody(closureActionSchema, b), 'return');
  }
}

@Controller('admin/settings/project-closure')
export class ProjectClosureSettingsController {
  constructor(private readonly s: ProjectClosureService) {}
  @Get() @RequirePermission('settings', 'view') get() {
    return this.s.adminTemplate();
  }
  @Put() @RequirePermission('settings', 'edit') save(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.s.saveTemplate(a, parseBody(closureTemplateSchema, b));
  }
}
