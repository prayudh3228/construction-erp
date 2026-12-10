import { Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import {
  tallyExportSchema,
  tallyMappingSchema,
  tallyOpeningImportSchema,
  tallyReconciliationQuerySchema,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { TallyService } from './tally.service';

@Controller('tally')
export class TallyController {
  constructor(private readonly tally: TallyService) {}

  @Get('mappings')
  @RequirePermission('tally', 'view')
  mappings() {
    return this.tally.mappings();
  }

  @Put('mappings')
  @RequirePermission('tally', 'edit')
  updateMappings(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.tally.updateMappings(auth, parseBody(tallyMappingSchema, body));
  }

  @Get('opening-imports')
  @RequirePermission('tally', 'view')
  openingImports() {
    return this.tally.openingImports();
  }

  @Post('opening-imports')
  @RequirePermission('tally', 'create')
  importOpening(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.tally.importOpening(auth, parseBody(tallyOpeningImportSchema, body));
  }

  @Post('exports')
  @RequirePermission('tally', 'export')
  exportJournals(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    const req = parseBody(tallyExportSchema, body);
    return this.tally.exportJournals(auth, req);
  }

  @Get('reconciliation')
  @RequirePermission('tally', 'view')
  reconcile(@Query() query: unknown) {
    return this.tally.reconcile(parseBody(tallyReconciliationQuerySchema, query).batchId);
  }
}
