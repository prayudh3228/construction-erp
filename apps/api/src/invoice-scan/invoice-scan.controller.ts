import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import {
  expectedInvoiceScanSchema,
  createInvoiceScanSchema,
  invoiceScanListSchema,
  invoiceScanFoldersSchema,
  updateInvoiceScanReviewSchema,
  updateInvoiceScanSettingsSchema,
  uploadDocumentQuerySchema,
} from '@erp/shared';
import { type Request } from 'express';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { InvoiceScanService } from './invoice-scan.service';
import { DocumentsService } from '../documents/documents.service';
import { readUpload } from '../documents/upload-body';

@Controller('invoice-scans')
export class InvoiceScanController {
  constructor(
    private readonly scans: InvoiceScanService,
    private readonly documents: DocumentsService,
  ) {}

  @Get('language')
  @RequirePermission('bills_payments', 'view')
  language() {
    return this.scans.language();
  }

  @Get('folders')
  @RequirePermission('bills_payments', 'create')
  folders(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.scans.folders(auth, parseBody(invoiceScanFoldersSchema, query).projectId);
  }

  @Post('file')
  @RequirePermission('bills_payments', 'create')
  async upload(@CurrentAuth() auth: Authenticated, @Query() query: unknown, @Req() req: Request) {
    const options = parseBody(uploadDocumentQuerySchema, query);
    const maxBytes = await this.documents.maxFileBytes();
    return this.documents.upload(auth, options, () => readUpload(req, maxBytes));
  }

  @Get()
  @RequirePermission('bills_payments', 'view')
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.scans.list(auth, parseBody(invoiceScanListSchema, query).projectId);
  }

  @Post()
  @RequirePermission('bills_payments', 'create')
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.scans.create(auth, parseBody(createInvoiceScanSchema, body));
  }

  @Patch(':id/review')
  @RequirePermission('bills_payments', 'edit')
  review(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(updateInvoiceScanReviewSchema, body);
    return this.scans.review(auth, id, req.expectedUpdatedAt, req.values);
  }

  @Post(':id/bill')
  @RequirePermission('bills_payments', 'create')
  makeBillDraft(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.scans.makeBillDraft(
      auth,
      id,
      parseBody(expectedInvoiceScanSchema, body).expectedUpdatedAt,
    );
  }
}

@Controller('admin/settings/invoice-scan')
export class InvoiceScanSettingsController {
  constructor(private readonly scans: InvoiceScanService) {}

  @Get()
  @RequirePermission('settings', 'view')
  get() {
    return this.scans.settings();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.scans.updateSettings(
      auth,
      parseBody(updateInvoiceScanSettingsSchema, body).language as never,
    );
  }
}
