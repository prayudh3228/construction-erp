import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  approveBaselineRequestSchema,
  createScheduleTaskRequestSchema,
  moveScheduleTaskRequestSchema,
  proposeBaselineRequestSchema,
  recordProgressBodySchema,
  rejectBaselineRequestSchema,
  type ScheduleAlertRow,
  scheduleAlertsQuerySchema,
  scheduleQuerySchema,
  scheduleSettingsSchema,
  type ScheduleSettingsView,
  type ScheduleSummaryRow,
  type ScheduleTaskView,
  type ScheduleUpdateView,
  type ScheduleView,
  toCsv,
  toIsoDateInIndia,
  updateScheduleTaskRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { ScheduleService, ScheduleSettingsService } from './schedule.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/** Planning > Schedule: tasks, milestones, progress and baselines (the `schedule` module). */
@ApiTags('schedule')
@Controller('schedule')
export class ScheduleController {
  constructor(private readonly schedule: ScheduleService) {}

  @Get()
  @RequirePermission('schedule', 'view')
  @ApiOperation({ summary: "A project's schedule: tasks, completion, baselines and alerts" })
  view(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<ScheduleView> {
    return this.schedule.view(auth, parseBody(scheduleQuerySchema, query).projectId);
  }

  @Get('summary')
  @RequirePermission('schedule', 'view')
  @ApiOperation({
    summary: 'Every visible project: planned and forecast completion, progress, alerts',
  })
  summary(@CurrentAuth() auth: Authenticated): Promise<ScheduleSummaryRow[]> {
    return this.schedule.summary(auth);
  }

  @Get('alerts')
  @RequirePermission('schedule', 'view')
  @ApiOperation({ summary: 'Schedule alerts on every visible project (or one, ?projectId=)' })
  alerts(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<ScheduleAlertRow[]> {
    return this.schedule.alerts(auth, parseBody(scheduleAlertsQuerySchema, query).projectId);
  }

  @Get('export')
  @RequirePermission('schedule', 'export')
  @ApiOperation({ summary: "A project's schedule as CSV" })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.schedule.exportRows(
      auth,
      parseBody(scheduleQuerySchema, query).projectId,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.name.replace(/[^A-Za-z0-9._-]/g, '-')}-${toIsoDateInIndia(new Date())}.csv"`,
    );
    res.send(`${BOM}${toCsv(out.header, out.rows)}`);
  }

  @Post('baseline-proposals')
  @RequirePermission('schedule_baseline', 'create')
  @ApiOperation({ summary: 'Propose a new baseline for the Director to approve (Q11)' })
  propose(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<ScheduleView> {
    return this.schedule.proposeBaseline(auth, parseBody(proposeBaselineRequestSchema, body));
  }

  @Post('baseline-proposals/:id/approve')
  @RequirePermission('schedule', 'approve')
  @ApiOperation({
    summary:
      'Approve a proposed baseline: fixes the planned dates (a new one moves them to the forecasts)',
  })
  approveBaseline(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ScheduleView> {
    return this.schedule.approveBaseline(auth, id, parseBody(approveBaselineRequestSchema, body));
  }

  @Post('baseline-proposals/:id/reject')
  @RequirePermission('schedule', 'approve')
  @ApiOperation({ summary: 'Send a proposed baseline back, with the reason' })
  rejectBaseline(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ScheduleView> {
    return this.schedule.rejectBaseline(auth, id, parseBody(rejectBaselineRequestSchema, body));
  }

  @Post('baseline-proposals/:id/withdraw')
  @RequirePermission('schedule_baseline', 'create')
  @ApiOperation({ summary: 'Withdraw your own proposed baseline' })
  withdrawBaseline(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
  ): Promise<ScheduleView> {
    return this.schedule.withdrawBaseline(auth, id);
  }

  @Post('tasks')
  @RequirePermission('schedule', 'create')
  @ApiOperation({ summary: 'Add a task or milestone at the end of the schedule' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<ScheduleTaskView> {
    return this.schedule.createTask(auth, parseBody(createScheduleTaskRequestSchema, body));
  }

  @Patch('tasks/:id')
  @RequirePermission('schedule', 'edit')
  @ApiOperation({ summary: 'Change name, block, notes, or planned dates (until baselined)' })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ScheduleTaskView> {
    return this.schedule.updateTask(auth, id, parseBody(updateScheduleTaskRequestSchema, body));
  }

  @Post('tasks/:id/progress')
  @RequirePermission('schedule', 'edit')
  @ApiOperation({ summary: 'Record progress: percent, actual dates, forecast and delay reason' })
  progress(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ScheduleTaskView> {
    return this.schedule.recordProgress(auth, id, parseBody(recordProgressBodySchema, body));
  }

  @Post('tasks/:id/move')
  @RequirePermission('schedule', 'edit')
  @ApiOperation({ summary: 'Move a task one place up or down' })
  move(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ScheduleTaskView[]> {
    return this.schedule.moveTask(
      auth,
      id,
      parseBody(moveScheduleTaskRequestSchema, body).direction,
    );
  }

  @Get('tasks/:id/history')
  @RequirePermission('schedule', 'view')
  @ApiOperation({ summary: "A task's progress and baseline history, newest first" })
  history(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
  ): Promise<ScheduleUpdateView[]> {
    return this.schedule.history(auth, id);
  }

  @Delete('tasks/:id')
  @HttpCode(204)
  @RequirePermission('schedule', 'delete')
  @ApiOperation({ summary: 'Delete a task with no progress that is not in a baseline' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.schedule.deleteTask(auth, id);
  }
}

/** Admin > Settings > Schedule (the `settings` module). */
@ApiTags('settings')
@Controller('admin/settings/schedule')
export class ScheduleSettingsController {
  constructor(private readonly settings: ScheduleSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Delay reasons and alert windows' })
  view(): Promise<ScheduleSettingsView> {
    return this.settings.view();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Change the delay reasons and alert windows' })
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<ScheduleSettingsView> {
    return this.settings.update(auth, parseBody(scheduleSettingsSchema, body));
  }
}
