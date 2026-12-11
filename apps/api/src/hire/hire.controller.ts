import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createHireAgreementSchema,
  createHireLogSchema,
  hireExpectedUpdatedAtSchema,
  hireListQuerySchema,
  hireNoteSchema,
  hireReasonSchema,
  hireReturnSchema,
  type HireAgreementView,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { HireService } from './hire.service';

@ApiTags('hire')
@Controller('hire-agreements')
export class HireController {
  constructor(private readonly hire: HireService) {}

  @Get()
  @RequirePermission('hire', 'view')
  @ApiOperation({ summary: 'Hire agreements for visible projects (?projectId=)' })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<HireAgreementView[]> {
    return this.hire.list(auth, parseBody(hireListQuerySchema, query).projectId);
  }

  @Get('vendors')
  @RequirePermission('hire', 'create')
  vendors() {
    return this.hire.vendors();
  }

  @Get('defaults')
  @RequirePermission('hire', 'view')
  defaults() {
    return this.hire.defaults();
  }

  @Get(':id')
  @RequirePermission('hire', 'view')
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<HireAgreementView> {
    return this.hire.get(auth, id);
  }

  @Post()
  @RequirePermission('hire', 'create')
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<HireAgreementView> {
    return this.hire.create(auth, parseBody(createHireAgreementSchema, body));
  }

  @Post(':id/submit')
  @RequirePermission('hire', 'create')
  submit(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    return this.hire.submit(
      auth,
      id,
      parseBody(hireExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('hire', 'approve')
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    const req = parseBody(hireNoteSchema, body);
    return this.hire.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('hire', 'approve')
  returnToDraft(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    const req = parseBody(hireReasonSchema, body);
    return this.hire.returnToDraft(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/activate')
  @RequirePermission('hire', 'edit')
  activate(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    return this.hire.activate(
      auth,
      id,
      parseBody(hireExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/return-equipment')
  @RequirePermission('hire', 'edit')
  returnEquipment(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    const req = parseBody(hireReturnSchema, body);
    return this.hire.returnEquipment(auth, id, req.expectedUpdatedAt, req.actualReturn, req.note);
  }

  @Post(':id/close')
  @RequirePermission('hire', 'edit')
  close(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    const req = parseBody(hireReasonSchema, body);
    return this.hire.close(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/logs')
  @RequirePermission('hire', 'create')
  addLog(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HireAgreementView> {
    return this.hire.addLog(auth, id, parseBody(createHireLogSchema, body));
  }
}
