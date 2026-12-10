import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { siteReportActionSchema, siteReportSchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { SiteReportsService } from './site-reports.service';
import { z } from 'zod';
@Controller('site-reports')
export class SiteReportsController {
  constructor(private readonly s: SiteReportsService) {}
  @Get() @RequirePermission('site_reports', 'view') list(
    @CurrentAuth() a: Authenticated,
    @Query() q: unknown,
  ) {
    return this.s.list(
      a,
      parseBody(z.object({ projectId: z.string().uuid().optional() }), q).projectId,
    );
  }
  @Post() @RequirePermission('site_reports', 'create') create(
    @CurrentAuth() a: Authenticated,
    @Body() b: unknown,
  ) {
    return this.s.create(a, parseBody(siteReportSchema, b));
  }
  @Patch(':id') @RequirePermission('site_reports', 'edit') update(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    const r = parseBody(
      siteReportSchema
        .omit({ projectId: true, reportDate: true })
        .extend({ expectedUpdatedAt: z.string().datetime({ offset: true }) }),
      b,
    );
    return this.s.update(a, id, r.expectedUpdatedAt, r);
  }
  @Post(':id/submit') @RequirePermission('site_reports', 'edit') submit(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.s.action(a, id, parseBody(siteReportActionSchema, b), 'submit');
  }
  @Post(':id/approve') @RequirePermission('site_reports', 'approve') approve(
    @CurrentAuth() a: Authenticated,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.s.action(a, id, parseBody(siteReportActionSchema, b), 'approve');
  }
}
