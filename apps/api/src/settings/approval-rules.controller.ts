import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ApprovalCheckResponse,
  type ApprovalSubjectView,
  type ApprovalVersionView,
  approvalCheckRequestSchema,
  createApprovalVersionRequestSchema,
  deleteApprovalVersionRequestSchema,
  updateApprovalVersionRequestSchema,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { ApprovalRulesService } from './approval-rules.service';

/** Admin > Company settings > Approval limits: dated limits per kind of document. */
@ApiTags('admin: settings')
@Controller('admin/approval-rules')
export class ApprovalRulesController {
  constructor(private readonly rules: ApprovalRulesService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Every kind of document with its dated approval limits' })
  list(): Promise<ApprovalSubjectView[]> {
    return this.rules.list();
  }

  @Post('check')
  @HttpCode(200)
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Who must approve a document of this kind, amount (paise) and date' })
  check(@Body() body: unknown): Promise<ApprovalCheckResponse> {
    const { subject, amount, date } = parseBody(approvalCheckRequestSchema, body);
    return this.rules.check(subject, amount, date);
  }

  @Post()
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Add limits from a date (today or later); needs your password' })
  create(@CurrentAuth() actor: Authenticated, @Body() body: unknown): Promise<ApprovalVersionView> {
    const { subject, effectiveFrom, password, ...policy } = parseBody(
      createApprovalVersionRequestSchema,
      body,
    );
    return this.rules.create(actor, subject, effectiveFrom, policy, password);
  }

  @Patch(':id')
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Change limits that start today or later; needs your password' })
  update(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ApprovalVersionView> {
    const { effectiveFrom, password, ...policy } = parseBody(
      updateApprovalVersionRequestSchema,
      body,
    );
    return this.rules.update(actor, id, effectiveFrom, policy, password);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Delete limits that start today or later; needs your password' })
  async delete(
    @CurrentAuth() actor: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { password } = parseBody(deleteApprovalVersionRequestSchema, body);
    await this.rules.delete(actor, id, password);
  }
}
