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
  addEstimateLinesRequestSchema,
  approveEstimateRequestSchema,
  budgetQuerySchema,
  type BudgetSummaryRow,
  type BudgetView,
  createEstimateRequestSchema,
  type EstimateDetail,
  type EstimateLineChangeResult,
  estimateQuerySchema,
  type EstimateSummary,
  expectedUpdatedAtSchema,
  returnEstimateRequestSchema,
  toCsv,
  toIsoDateInIndia,
  updateEstimateLineRequestSchema,
  updateEstimateRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { BudgetService } from './budget.service';
import { EstimatesService } from './estimates.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

function sendCsv(res: Response, name: string, csv: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, '-')}-${toIsoDateInIndia(new Date())}.csv"`,
  );
  res.send(`${BOM}${csv}`);
}

/** Planning > Estimates: cost estimate versions per project (the `estimates` module). */
@ApiTags('estimates')
@Controller('estimates')
export class EstimatesController {
  constructor(private readonly estimates: EstimatesService) {}

  @Get()
  @RequirePermission('estimates', 'view')
  @ApiOperation({ summary: "A project's estimate versions, newest first" })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<EstimateSummary[]> {
    return this.estimates.list(auth, parseBody(estimateQuerySchema, query).projectId);
  }

  @Post()
  @RequirePermission('estimates', 'create')
  @ApiOperation({
    summary: 'Start a new draft version: blank, from the approved BOQ, or a copy of a version',
  })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<EstimateSummary> {
    return this.estimates.create(auth, parseBody(createEstimateRequestSchema, body));
  }

  @Get(':id')
  @RequirePermission('estimates', 'view')
  @ApiOperation({ summary: 'One version with its lines, totals by cost code and approval state' })
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<EstimateDetail> {
    return this.estimates.get(auth, id);
  }

  @Get(':id/export')
  @RequirePermission('estimates', 'export')
  @ApiOperation({ summary: 'The version as CSV' })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.estimates.exportRows(auth, id);
    sendCsv(res, out.name, toCsv(out.header, out.rows));
  }

  @Patch(':id')
  @RequirePermission('estimates', 'edit')
  @ApiOperation({ summary: "Change a draft's title or note" })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<EstimateSummary> {
    return this.estimates.update(auth, id, parseBody(updateEstimateRequestSchema, body));
  }

  @Post(':id/lines')
  @RequirePermission('estimates', 'edit')
  @ApiOperation({ summary: 'Add lines to the end of a draft' })
  addLines(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<EstimateLineChangeResult> {
    return this.estimates.addLines(auth, id, parseBody(addEstimateLinesRequestSchema, body));
  }

  @Patch(':id/lines/:lineId')
  @RequirePermission('estimates', 'edit')
  @ApiOperation({ summary: 'Change one line of a draft' })
  updateLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
  ): Promise<EstimateLineChangeResult> {
    return this.estimates.updateLine(
      auth,
      id,
      lineId,
      parseBody(updateEstimateLineRequestSchema, body),
    );
  }

  @Delete(':id/lines/:lineId')
  @RequirePermission('estimates', 'edit')
  @ApiOperation({ summary: 'Remove one line of a draft (?expectedUpdatedAt=...)' })
  removeLine(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Query() query: unknown,
  ): Promise<EstimateLineChangeResult> {
    return this.estimates.removeLine(
      auth,
      id,
      lineId,
      parseBody(expectedUpdatedAtSchema, query).expectedUpdatedAt,
    );
  }

  @Post(':id/submit')
  @RequirePermission('estimates', 'edit')
  @ApiOperation({ summary: 'Submit a draft for approval' })
  submit(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<EstimateSummary> {
    return this.estimates.submit(
      auth,
      id,
      parseBody(expectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/withdraw')
  @RequirePermission('estimates', 'edit')
  @ApiOperation({ summary: 'Take a submitted version back to draft' })
  withdraw(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<EstimateSummary> {
    return this.estimates.withdraw(
      auth,
      id,
      parseBody(expectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('estimates', 'approve')
  @ApiOperation({
    summary: 'Give the next approval; the last one makes the version the budget baseline',
  })
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<EstimateSummary> {
    const req = parseBody(approveEstimateRequestSchema, body);
    return this.estimates.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('estimates', 'approve')
  @ApiOperation({ summary: 'Send a submitted version back to draft, with the reason' })
  returnToDraft(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<EstimateSummary> {
    return this.estimates.returnToDraft(auth, id, parseBody(returnEstimateRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('estimates', 'delete')
  @ApiOperation({ summary: 'Delete a draft version' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.estimates.remove(auth, id);
  }
}

/** Planning > Budget: the approved estimate by cost code (the `estimates` module). */
@ApiTags('budgets')
@Controller('budgets')
export class BudgetController {
  constructor(private readonly budgets: BudgetService) {}

  @Get()
  @RequirePermission('estimates', 'view')
  @ApiOperation({
    summary: "A project's budget baseline by cost code; ?compareTo= an earlier approved version",
  })
  view(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<BudgetView> {
    const q = parseBody(budgetQuerySchema, query);
    return this.budgets.view(auth, q.projectId, q.compareTo);
  }

  @Get('summary')
  @RequirePermission('estimates', 'view')
  @ApiOperation({ summary: 'Every visible project with its baseline and the version in progress' })
  summary(@CurrentAuth() auth: Authenticated): Promise<BudgetSummaryRow[]> {
    return this.budgets.summary(auth);
  }

  @Get('export')
  @RequirePermission('estimates', 'export')
  @ApiOperation({ summary: "A project's budget baseline as CSV" })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.budgets.exportRows(auth, parseBody(budgetQuerySchema, query).projectId);
    sendCsv(res, out.name, toCsv(out.header, out.rows));
  }
}
