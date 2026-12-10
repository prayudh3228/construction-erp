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
  addIndentLinesRequestSchema,
  approveIndentRequestSchema,
  createIndentRequestSchema,
  type IndentDetail,
  indentExpectedUpdatedAtSchema,
  type IndentLineChangeResult,
  indentListQuerySchema,
  indentReasonRequestSchema,
  type IndentSummary,
  purchaseSettingsSchema,
  type PurchaseSettingsView,
  submitIndentRequestSchema,
  toCsv,
  toIsoDateInIndia,
  updateIndentLineRequestSchema,
  updateIndentRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { IndentsService } from './indents.service';
import { PurchaseSettingsService } from './purchase-settings.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/**
 * Purchase > Indents (the `indents` module). Draft work needs `create` here; the service also
 * checks it is the person's own indent unless they hold `edit` (Purchase). Cancelling needs
 * `view` here; the service checks the rest (see IndentsService.mayCancel).
 */
@ApiTags('indents')
@Controller('indents')
export class IndentsController {
  constructor(private readonly indents: IndentsService) {}

  @Get()
  @RequirePermission('indents', 'view')
  @ApiOperation({
    summary: 'Indents of every visible project (?projectId=, ?status=), newest first',
  })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<IndentSummary[]> {
    return this.indents.list(auth, parseBody(indentListQuerySchema, query));
  }

  @Get('export')
  @RequirePermission('indents', 'export')
  @ApiOperation({ summary: 'The listed indents as CSV, one row per line' })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.indents.exportRows(auth, parseBody(indentListQuerySchema, query));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.name.replace(/[^A-Za-z0-9._-]/g, '-')}-${toIsoDateInIndia(new Date())}.csv"`,
    );
    res.send(`${BOM}${toCsv(out.header, out.rows)}`);
  }

  @Post()
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Start a draft indent (optionally with its lines)' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<IndentSummary> {
    return this.indents.create(auth, parseBody(createIndentRequestSchema, body));
  }

  @Get(':id')
  @RequirePermission('indents', 'view')
  @ApiOperation({ summary: 'One indent with its lines, budget check and approval state' })
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<IndentDetail> {
    return this.indents.get(auth, id);
  }

  @Patch(':id')
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: "Change a draft's block, required-by date, priority or purpose" })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    return this.indents.update(auth, id, parseBody(updateIndentRequestSchema, body));
  }

  @Post(':id/lines')
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Add lines to the end of a draft' })
  addLines(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentLineChangeResult> {
    return this.indents.addLines(auth, id, parseBody(addIndentLinesRequestSchema, body));
  }

  @Patch(':id/lines/:lineId')
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Change one line of a draft' })
  updateLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
  ): Promise<IndentLineChangeResult> {
    return this.indents.updateLine(
      auth,
      id,
      lineId,
      parseBody(updateIndentLineRequestSchema, body),
    );
  }

  @Delete(':id/lines/:lineId')
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Remove one line of a draft (?expectedUpdatedAt=...)' })
  removeLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Query() query: unknown,
  ): Promise<IndentLineChangeResult> {
    return this.indents.removeLine(
      auth,
      id,
      lineId,
      parseBody(indentExpectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }

  @Post(':id/submit')
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Check the budget, number the indent and submit it for approval' })
  submit(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    return this.indents.submit(auth, id, parseBody(submitIndentRequestSchema, body));
  }

  @Post(':id/withdraw')
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Take a submitted indent back to draft (before any approval)' })
  withdraw(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    return this.indents.withdraw(
      auth,
      id,
      parseBody(indentExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('indents', 'approve')
  @ApiOperation({ summary: 'Give the next approval under the indent approval limits' })
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    const req = parseBody(approveIndentRequestSchema, body);
    return this.indents.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('indents', 'approve')
  @ApiOperation({ summary: 'Send a submitted indent back to draft, with the reason' })
  returnToDraft(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    return this.indents.decide(auth, id, parseBody(indentReasonRequestSchema, body), 'return');
  }

  @Post(':id/reject')
  @RequirePermission('indents', 'approve')
  @ApiOperation({ summary: 'Reject a submitted indent (final), with the reason' })
  reject(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    return this.indents.decide(auth, id, parseBody(indentReasonRequestSchema, body), 'reject');
  }

  @Post(':id/cancel')
  @RequirePermission('indents', 'view')
  @ApiOperation({ summary: 'Cancel a numbered draft or an approved indent, with the reason' })
  cancel(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IndentSummary> {
    return this.indents.cancel(auth, id, parseBody(indentReasonRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('indents', 'create')
  @ApiOperation({ summary: 'Delete a draft never submitted (own draft, or with indents delete)' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.indents.remove(auth, id);
  }
}

/** Admin > Settings > Purchase (the `settings` module). */
@ApiTags('settings')
@Controller('admin/settings/purchase')
export class PurchaseSettingsController {
  constructor(private readonly settings: PurchaseSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Indent and purchase order settings (over budget, due soon, PO terms)' })
  view(): Promise<PurchaseSettingsView> {
    return this.settings.view();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Change the purchase settings (fields left out keep their values)' })
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<PurchaseSettingsView> {
    return this.settings.update(auth, parseBody(purchaseSettingsSchema.partial(), body));
  }
}
