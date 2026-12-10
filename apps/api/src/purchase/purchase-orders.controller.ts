import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  acknowledgePoRequestSchema,
  addPoLinesFromAwardsRequestSchema,
  addPoLinesFromIndentRequestSchema,
  addPoLinesRequestSchema,
  approvePoRequestSchema,
  createGstRateVersionRequestSchema,
  createPoRequestSchema,
  type GstRateVersionView,
  issuePoRequestSchema,
  type OrderableAwardView,
  type OrderableIndentView,
  type PoDetail,
  poExpectedUpdatedAtSchema,
  type PoLineChangeResult,
  poListQuerySchema,
  poReasonRequestSchema,
  type PoSummary,
  reschedulePoRequestSchema,
  submitPoRequestSchema,
  toCsv,
  toIsoDateInIndia,
  updatePoLineRequestSchema,
  updatePoRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { z } from 'zod';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { GstRatesService } from './gst-rates.service';
import { PurchaseOrdersService } from './purchase-orders.service';

const BOM = String.fromCharCode(0xfeff);
const orderableQuery = z.object({ projectId: z.uuid('Choose a project.') });

/**
 * Purchase > Purchase orders (the `purchase_orders` module). Drafts need `create` (others'
 * drafts also `edit`); sending, vendor acceptance, delivery dates, revisions and closing need
 * `edit` (Purchase); approval runs through the approval-limit rules (`approve`). Cancelling needs
 * `view` here; the service checks the rest.
 */
@ApiTags('purchase-orders')
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  @RequirePermission('purchase_orders', 'view')
  @ApiOperation({
    summary:
      'Purchase orders of every visible project (?projectId=, ?vendorId=, ?status=, ?overdue=true)',
  })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<PoSummary[]> {
    return this.orders.list(auth, parseBody(poListQuerySchema, query));
  }

  @Get('export')
  @RequirePermission('purchase_orders', 'export')
  @ApiOperation({ summary: 'The listed purchase orders as CSV, one row per line' })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.orders.exportRows(auth, parseBody(poListQuerySchema, query));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.name.replace(/[^A-Za-z0-9._-]/g, '-')}-${toIsoDateInIndia(new Date())}.csv"`,
    );
    res.send(`${BOM}${toCsv(out.header, out.rows)}`);
  }

  @Get('orderable-indents')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Approved indents of a project with lines still open to order' })
  orderable(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<OrderableIndentView[]> {
    return this.orders.orderableIndents(auth, parseBody(orderableQuery, query).projectId);
  }

  @Post()
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Start a draft purchase order (optionally with lines)' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<PoSummary> {
    return this.orders.create(auth, parseBody(createPoRequestSchema, body));
  }

  @Get(':id')
  @RequirePermission('purchase_orders', 'view')
  @ApiOperation({ summary: 'One purchase order with lines, budget check, approval and history' })
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<PoDetail> {
    return this.orders.get(auth, id);
  }

  @Patch(':id')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: "Change a draft's vendor, block, delivery and terms" })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.update(auth, id, parseBody(updatePoRequestSchema, body));
  }

  @Post(':id/lines')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Add lines to the end of a draft' })
  addLines(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoLineChangeResult> {
    return this.orders.addLines(auth, id, parseBody(addPoLinesRequestSchema, body));
  }

  @Post(':id/lines/from-indent')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Copy lines of an approved indent, each for what it still has open' })
  addFromIndent(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoLineChangeResult> {
    return this.orders.addFromIndent(auth, id, parseBody(addPoLinesFromIndentRequestSchema, body));
  }

  @Get(':id/orderable-awards')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Awarded RFQ lines of this draft’s project and vendor still open' })
  orderableAwards(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
  ): Promise<OrderableAwardView[]> {
    return this.orders.orderableAwards(auth, id);
  }

  @Post(':id/lines/from-awards')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Copy awarded RFQ lines at the awarded rate, for what is still open' })
  addFromAwards(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoLineChangeResult> {
    return this.orders.addFromAwards(auth, id, parseBody(addPoLinesFromAwardsRequestSchema, body));
  }

  @Patch(':id/lines/:lineId')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Change one line of a draft' })
  updateLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
  ): Promise<PoLineChangeResult> {
    return this.orders.updateLine(auth, id, lineId, parseBody(updatePoLineRequestSchema, body));
  }

  @Delete(':id/lines/:lineId')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Remove one line of a draft (?expectedUpdatedAt=...)' })
  removeLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Query() query: unknown,
  ): Promise<PoLineChangeResult> {
    return this.orders.removeLine(
      auth,
      id,
      lineId,
      parseBody(poExpectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }

  @Post(':id/submit')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Check the budget, number the order and submit it for approval' })
  submit(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.submit(auth, id, parseBody(submitPoRequestSchema, body));
  }

  @Post(':id/withdraw')
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Take a submitted order back to draft (before any approval)' })
  withdraw(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.withdraw(
      auth,
      id,
      parseBody(poExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('purchase_orders', 'approve')
  @ApiOperation({ summary: 'Give the next approval under the PO approval limits' })
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    const req = parseBody(approvePoRequestSchema, body);
    return this.orders.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('purchase_orders', 'approve')
  @ApiOperation({ summary: 'Send a submitted order back to draft, with the reason' })
  returnToDraft(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.decide(auth, id, parseBody(poReasonRequestSchema, body), 'return');
  }

  @Post(':id/reject')
  @RequirePermission('purchase_orders', 'approve')
  @ApiOperation({ summary: 'Reject a submitted order (final), with the reason' })
  reject(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.decide(auth, id, parseBody(poReasonRequestSchema, body), 'reject');
  }

  @Post(':id/issue')
  @RequirePermission('purchase_orders', 'edit')
  @ApiOperation({ summary: 'Record that the approved order was sent to the vendor' })
  issue(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.issue(auth, id, parseBody(issuePoRequestSchema, body));
  }

  @Post(':id/acknowledge')
  @RequirePermission('purchase_orders', 'edit')
  @ApiOperation({ summary: 'Record that the vendor accepted the order' })
  acknowledge(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.acknowledge(auth, id, parseBody(acknowledgePoRequestSchema, body));
  }

  @Post(':id/reschedule')
  @RequirePermission('purchase_orders', 'edit')
  @ApiOperation({ summary: 'Change the expected delivery date of an approved or sent order' })
  reschedule(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.reschedule(auth, id, parseBody(reschedulePoRequestSchema, body));
  }

  @Post(':id/revise')
  @RequirePermission('purchase_orders', 'edit')
  @ApiOperation({ summary: 'Open the next revision of an approved or sent order (back to draft)' })
  revise(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.revise(auth, id, parseBody(poReasonRequestSchema, body));
  }

  @Post(':id/close')
  @RequirePermission('purchase_orders', 'edit')
  @ApiOperation({ summary: 'Close a sent order, with the reason' })
  close(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.close(auth, id, parseBody(poReasonRequestSchema, body));
  }

  @Post(':id/cancel')
  @RequirePermission('purchase_orders', 'view')
  @ApiOperation({
    summary: 'Cancel a numbered draft, or an approved or sent order, with the reason',
  })
  cancel(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PoSummary> {
    return this.orders.cancel(auth, id, parseBody(poReasonRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('purchase_orders', 'create')
  @ApiOperation({ summary: 'Delete a draft never submitted (?expectedUpdatedAt=...)' })
  remove(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<void> {
    return this.orders.remove(
      auth,
      id,
      parseBody(poExpectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }
}

/** Admin > Settings > Purchase > GST rates (the `settings` module). */
@ApiTags('settings')
@Controller('admin/settings/gst-rates')
export class GstRatesController {
  constructor(private readonly rates: GstRatesService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'The dated lists of GST rates a PO line may carry, newest first' })
  list(): Promise<GstRateVersionView[]> {
    return this.rates.list();
  }

  @Post()
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Add a list of GST rates starting today or later' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<GstRateVersionView[]> {
    return this.rates.create(auth, parseBody(createGstRateVersionRequestSchema, body));
  }

  @Delete(':id')
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Delete a list that has not started yet' })
  remove(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
  ): Promise<GstRateVersionView[]> {
    return this.rates.remove(auth, id);
  }
}
