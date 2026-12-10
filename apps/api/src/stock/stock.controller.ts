import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createGoodsReceiptRequestSchema,
  stockExpectedUpdatedAtSchema,
  type GoodsReceiptView,
  createStockLocationRequestSchema,
  stockListQuerySchema,
  type OrderableStockLineView,
  type StockBalanceView,
  type StockLocationView,
  createStockIssueSchema,
  createStockTransferSchema,
  stockDocumentPostSchema,
  type StockIssueView,
  type StockTransferView,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { StockService } from './stock.service';
import { StockMovementsService } from './stock-movements.service';

@ApiTags('stock')
@Controller('stock')
export class StockController {
  constructor(
    private readonly stock: StockService,
    private readonly movements: StockMovementsService,
  ) {}

  @Get('issues')
  @RequirePermission('stock', 'view')
  listIssues(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<StockIssueView[]> {
    const q = parseBody(stockListQuerySchema, query);
    return this.movements.listIssues(auth, q.projectId);
  }

  @Get('transfers')
  @RequirePermission('stock', 'view')
  listTransfers(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<StockTransferView[]> {
    const q = parseBody(stockListQuerySchema, query);
    return this.movements.listTransfers(auth, q.projectId);
  }

  @Post('issues')
  @RequirePermission('stock', 'create')
  @ApiOperation({ summary: 'Create a draft issue from project stock' })
  createIssue(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<StockIssueView> {
    return this.movements.createIssue(auth, parseBody(createStockIssueSchema, body));
  }

  @Post('issues/:id/post')
  @RequirePermission('stock', 'approve')
  @ApiOperation({ summary: 'Post a stock issue and deduct its quantities' })
  postIssue(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<StockIssueView> {
    return this.movements.postIssue(
      auth,
      id,
      parseBody(stockDocumentPostSchema, body).expectedUpdatedAt,
    );
  }

  @Post('transfers')
  @RequirePermission('stock', 'create')
  @ApiOperation({ summary: 'Create a draft transfer between project locations' })
  createTransfer(
    @CurrentAuth() auth: Authenticated,
    @Body() body: unknown,
  ): Promise<StockTransferView> {
    return this.movements.createTransfer(auth, parseBody(createStockTransferSchema, body));
  }

  @Post('transfers/:id/post')
  @RequirePermission('stock', 'approve')
  @ApiOperation({ summary: 'Post a stock transfer between locations' })
  postTransfer(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<StockTransferView> {
    return this.movements.postTransfer(
      auth,
      id,
      parseBody(stockDocumentPostSchema, body).expectedUpdatedAt,
    );
  }

  @Get('locations')
  @RequirePermission('stock', 'view')
  @ApiOperation({ summary: 'Active stock locations for visible projects (?projectId=)' })
  locations(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<StockLocationView[]> {
    const q = parseBody(stockListQuerySchema, query);
    return this.stock.locations(auth, q.projectId);
  }

  @Post('locations')
  @RequirePermission('stock', 'create')
  createLocation(
    @CurrentAuth() auth: Authenticated,
    @Body() body: unknown,
  ): Promise<StockLocationView> {
    return this.stock.createLocation(auth, parseBody(createStockLocationRequestSchema, body));
  }

  @Get('receipts')
  @RequirePermission('stock', 'view')
  receipts(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<GoodsReceiptView[]> {
    const q = parseBody(stockListQuerySchema, query);
    return this.stock.listReceipts(auth, q.projectId);
  }

  @Get('order-lines')
  @RequirePermission('stock', 'create')
  orderableLines(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<OrderableStockLineView[]> {
    const q = parseBody(stockListQuerySchema, query);
    return this.stock.orderableLines(auth, q.projectId);
  }

  @Post('receipts')
  @RequirePermission('stock', 'create')
  createReceipt(
    @CurrentAuth() auth: Authenticated,
    @Body() body: unknown,
  ): Promise<GoodsReceiptView> {
    return this.stock.createReceipt(auth, parseBody(createGoodsReceiptRequestSchema, body));
  }

  @Post('receipts/:id/post')
  @RequirePermission('stock', 'approve')
  postReceipt(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GoodsReceiptView> {
    return this.stock.postReceipt(
      auth,
      id,
      parseBody(stockExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Get('balances')
  @RequirePermission('stock', 'view')
  balances(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<StockBalanceView[]> {
    const q = parseBody(stockListQuerySchema, query);
    return this.stock.balances(auth, q.projectId, q.locationId);
  }
}
