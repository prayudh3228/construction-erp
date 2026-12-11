import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { complianceRecordSchema, type ComplianceArea, COMPLIANCE_STATUSES } from '@erp/shared';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { forbidden, RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { ComplianceService } from './compliance.service';

@Controller('compliance')
export class ComplianceController {
  constructor(private readonly s: ComplianceService) {}
  private list(area: ComplianceArea, a: Authenticated, q: unknown) {
    const f = parseBody(z.object({ projectId: z.string().uuid().optional() }), q);
    return this.s.list(a, { ...f, area });
  }
  private create(area: ComplianceArea, a: Authenticated, b: unknown) {
    const v = parseBody(complianceRecordSchema, b);
    if (v.area !== area) forbidden();
    return this.s.create(a, v);
  }
  private update(area: ComplianceArea, a: Authenticated, id: string, b: unknown) {
    return this.s.update(
      a,
      id,
      parseBody(
        z.object({
          status: z.enum(COMPLIANCE_STATUSES),
          expectedUpdatedAt: z.string().datetime({ offset: true }),
        }),
        b,
      ),
      area,
    );
  }
  @Get('quality') @RequirePermission('quality', 'view') listQuality(
    @CurrentAuth() a: Authenticated,
    @Query() q: unknown,
  ) {
    return this.list('quality', a, q);
  }
  @Get('safety') @RequirePermission('safety', 'view') listSafety(
    @CurrentAuth() a: Authenticated,
    @Query() q: unknown,
  ) {
    return this.list('safety', a, q);
  }
  @Get('legal') @RequirePermission('legal', 'view') listLegal(
    @CurrentAuth() a: Authenticated,
    @Query() q: unknown,
  ) {
    return this.list('legal', a, q);
  }
  @Post('quality') @RequirePermission('quality', 'create') createQuality(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.create('quality', a, b);
  }
  @Post('safety') @RequirePermission('safety', 'create') createSafety(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.create('safety', a, b);
  }
  @Post('legal') @RequirePermission('legal', 'create') createLegal(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.create('legal', a, b);
  }
  @Patch('quality/:id') @RequirePermission('quality', 'edit') updateQuality(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.update('quality', a, id, b);
  }
  @Patch('safety/:id') @RequirePermission('safety', 'edit') updateSafety(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.update('safety', a, id, b);
  }
  @Patch('legal/:id') @RequirePermission('legal', 'edit') updateLegal(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.update('legal', a, id, b);
  }
}
