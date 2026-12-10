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
  addRfqLinesRequestSchema,
  addRfqVendorsRequestSchema,
  awardRfqRequestSchema,
  createQuotationRequestSchema,
  createRfqRequestSchema,
  type RfqAvailableLine,
  rfqAvailableLinesQuerySchema,
  type RfqDetail,
  rfqExpectedUpdatedAtSchema,
  rfqListQuerySchema,
  rfqReasonRequestSchema,
  type RfqSummary,
  type RfqVendorOption,
  toCsv,
  toIsoDateInIndia,
  updateQuotationRequestSchema,
  updateRfqRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { RfqsService } from './rfqs.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

function sendCsv(
  res: Response,
  out: { name: string; header: string[]; rows: (string | null)[][] },
) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${out.name.replace(/[^A-Za-z0-9._-]/g, '-')}-${toIsoDateInIndia(new Date())}.csv"`,
  );
  res.send(`${BOM}${toCsv(out.header, out.rows)}`);
}

/**
 * Purchase > RFQs and quotes (the `rfqs` module). Drafting and sending need `create`; entering
 * quotes and cancelling need `edit`; awarding and revoking need `approve`; deleting a draft needs
 * `delete`. Every RFQ belongs to a project the person must be able to see (else 404).
 */
@ApiTags('rfqs')
@Controller('rfqs')
export class RfqsController {
  constructor(private readonly rfqs: RfqsService) {}

  @Get()
  @RequirePermission('rfqs', 'view')
  @ApiOperation({ summary: 'RFQs of every visible project (?projectId=, ?status=), newest first' })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<RfqSummary[]> {
    return this.rfqs.list(auth, parseBody(rfqListQuerySchema, query));
  }

  @Get('export')
  @RequirePermission('rfqs', 'export')
  @ApiOperation({ summary: 'The listed RFQs as CSV' })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    sendCsv(res, await this.rfqs.exportList(auth, parseBody(rfqListQuerySchema, query)));
  }

  @Get('available-lines')
  @RequirePermission('rfqs', 'view')
  @ApiOperation({
    summary: 'Approved indent lines of a project not yet on a live RFQ (?projectId=)',
  })
  availableLines(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<RfqAvailableLine[]> {
    return this.rfqs.availableLines(auth, parseBody(rfqAvailableLinesQuerySchema, query).projectId);
  }

  @Get('vendor-options')
  @RequirePermission('rfqs', 'view')
  @ApiOperation({ summary: 'Active creditors that can be invited to quote' })
  vendorOptions(): Promise<RfqVendorOption[]> {
    return this.rfqs.vendorOptions();
  }

  @Post()
  @RequirePermission('rfqs', 'create')
  @ApiOperation({ summary: 'Start a draft RFQ (optionally with indent lines and vendors)' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<RfqSummary> {
    return this.rfqs.create(auth, parseBody(createRfqRequestSchema, body));
  }

  @Get(':id')
  @RequirePermission('rfqs', 'view')
  @ApiOperation({ summary: 'One RFQ with lines, vendors, quotes, comparative statement and award' })
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<RfqDetail> {
    return this.rfqs.get(auth, id);
  }

  @Get(':id/export')
  @RequirePermission('rfqs', 'export')
  @ApiOperation({ summary: 'The comparative statement as CSV' })
  async exportComparison(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    sendCsv(res, await this.rfqs.exportComparison(auth, id));
  }

  @Patch(':id')
  @RequirePermission('rfqs', 'create')
  @ApiOperation({ summary: 'Change the title, due date or terms (draft or out for quotes)' })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.update(auth, id, parseBody(updateRfqRequestSchema, body));
  }

  @Post(':id/lines')
  @RequirePermission('rfqs', 'create')
  @ApiOperation({ summary: 'Add approved indent lines to a draft' })
  addLines(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.addLines(auth, id, parseBody(addRfqLinesRequestSchema, body));
  }

  @Delete(':id/lines/:lineId')
  @RequirePermission('rfqs', 'create')
  @ApiOperation({ summary: 'Take a line off a draft (?expectedUpdatedAt=...)' })
  removeLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Query() query: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.removeLine(
      auth,
      id,
      lineId,
      parseBody(rfqExpectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }

  @Post(':id/vendors')
  @RequirePermission('rfqs', 'create')
  @ApiOperation({ summary: 'Invite vendors (draft or out for quotes)' })
  addVendors(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.addVendors(auth, id, parseBody(addRfqVendorsRequestSchema, body));
  }

  @Delete(':id/vendors/:vendorId')
  @RequirePermission('rfqs', 'create')
  @ApiOperation({
    summary: 'Take an invited vendor off (no quote entered; ?expectedUpdatedAt=...)',
  })
  removeVendor(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('vendorId') vendorId: string,
    @Query() query: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.removeVendor(
      auth,
      id,
      vendorId,
      parseBody(rfqExpectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }

  @Post(':id/send')
  @RequirePermission('rfqs', 'create')
  @ApiOperation({ summary: 'Number the RFQ and mark it sent for quotes' })
  send(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.send(auth, id, parseBody(rfqExpectedUpdatedAtSchema, body).expectedUpdatedAt);
  }

  @Post(':id/quotations')
  @RequirePermission('rfqs', 'edit')
  @ApiOperation({ summary: "Enter an invited vendor's quotation" })
  createQuotation(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.createQuotation(auth, id, parseBody(createQuotationRequestSchema, body));
  }

  @Put(':id/quotations/:quotationId')
  @RequirePermission('rfqs', 'edit')
  @ApiOperation({ summary: 'Replace a quotation (a revised quote)' })
  updateQuotation(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('quotationId') quotationId: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.updateQuotation(
      auth,
      id,
      quotationId,
      parseBody(updateQuotationRequestSchema, body),
    );
  }

  @Delete(':id/quotations/:quotationId')
  @RequirePermission('rfqs', 'edit')
  @ApiOperation({ summary: 'Delete a quotation (?expectedUpdatedAt=...)' })
  deleteQuotation(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('quotationId') quotationId: string,
    @Query() query: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.deleteQuotation(
      auth,
      id,
      quotationId,
      parseBody(rfqExpectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }

  @Post(':id/award')
  @RequirePermission('rfqs', 'approve')
  @ApiOperation({ summary: 'Award lines to quotes (a reason when not the lowest landed cost)' })
  award(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.award(auth, id, parseBody(awardRfqRequestSchema, body));
  }

  @Post(':id/revoke-award')
  @RequirePermission('rfqs', 'approve')
  @ApiOperation({ summary: 'Revoke an award (with the reason) and go back to comparing' })
  revokeAward(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.revokeAward(auth, id, parseBody(rfqReasonRequestSchema, body));
  }

  @Post(':id/cancel')
  @RequirePermission('rfqs', 'edit')
  @ApiOperation({ summary: 'Cancel an RFQ out for quotes, with the reason' })
  cancel(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RfqSummary> {
    return this.rfqs.cancel(auth, id, parseBody(rfqReasonRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('rfqs', 'delete')
  @ApiOperation({ summary: 'Delete a draft RFQ never sent' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.rfqs.remove(auth, id);
  }
}
