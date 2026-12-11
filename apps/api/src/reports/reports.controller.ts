import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { ReportsService } from './reports.service';
@Controller('reports')
export class ReportsController {
  constructor(private readonly s: ReportsService) {}
  @Get('overview') @RequirePermission('projects', 'view') overview(
    @CurrentAuth() a: Authenticated,
    @Query() q: unknown,
  ) {
    return this.s.overview(
      a,
      parseBody(z.object({ projectId: z.string().uuid().optional() }), q).projectId,
    );
  }
}
