import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  billExpectedUpdatedAtSchema,
  billListQuerySchema,
  createPaymentSchema,
  createVendorBillSchema,
  noteActionSchema,
  noteActionSchema as reasonSchema,
  paymentListQuerySchema,
  updatePaymentSchema,
  updateVendorBillSchema,
  type PaymentView,
  type VendorBillView,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { BillsService, PaymentsService } from './bills.service';

@ApiTags('vendor-bills')
@Controller('vendor-bills')
export class BillsController {
  constructor(private readonly bills: BillsService) {}

  @Get('vendors')
  @RequirePermission('bills_payments', 'create')
  vendors() {
    return this.bills.vendors();
  }

  @Get('match-options')
  @RequirePermission('bills_payments', 'create')
  matchOptions(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    const req = parseBody(billListQuerySchema, query);
    return this.bills.matchOptions(auth, req.projectId);
  }

  @Get()
  @RequirePermission('bills_payments', 'view')
  @ApiOperation({ summary: 'Vendor bills visible to the signed-in user' })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<VendorBillView[]> {
    const req = parseBody(billListQuerySchema, query);
    return this.bills.list(auth, req.projectId, req.status, req.vendorId);
  }

  @Get(':id')
  @RequirePermission('bills_payments', 'view')
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<VendorBillView> {
    return this.bills.get(auth, id);
  }

  @Post()
  @RequirePermission('bills_payments', 'create')
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<VendorBillView> {
    return this.bills.create(auth, parseBody(createVendorBillSchema, body));
  }

  @Patch(':id')
  @RequirePermission('bills_payments', 'edit')
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<VendorBillView> {
    return this.bills.updateDraft(auth, id, parseBody(updateVendorBillSchema, body));
  }

  @Post(':id/submit')
  @RequirePermission('bills_payments', 'create')
  submit(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<VendorBillView> {
    return this.bills.submit(
      auth,
      id,
      parseBody(billExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('bills_payments', 'approve')
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<VendorBillView> {
    const req = parseBody(noteActionSchema, body);
    return this.bills.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('bills_payments', 'approve')
  return(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<VendorBillView> {
    const req = parseBody(reasonSchema, body);
    return this.bills.returnToDraft(auth, id, req.expectedUpdatedAt, req.note);
  }
}

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('methods')
  @RequirePermission('bills_payments', 'view')
  methods() {
    return this.payments.methods();
  }

  @Get()
  @RequirePermission('bills_payments', 'view')
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<PaymentView[]> {
    const req = parseBody(paymentListQuerySchema, query);
    return this.payments.list(auth, req.projectId, req.status, req.vendorId);
  }

  @Post()
  @RequirePermission('bills_payments', 'create')
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<PaymentView> {
    return this.payments.create(auth, parseBody(createPaymentSchema, body));
  }

  @Patch(':id')
  @RequirePermission('bills_payments', 'edit')
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PaymentView> {
    return this.payments.updateDraft(auth, id, parseBody(updatePaymentSchema, body));
  }

  @Post(':id/submit')
  @RequirePermission('bills_payments', 'create')
  submit(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PaymentView> {
    return this.payments.submit(
      auth,
      id,
      parseBody(billExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('bills_payments', 'approve')
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PaymentView> {
    const req = parseBody(noteActionSchema, body);
    return this.payments.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('bills_payments', 'approve')
  return(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PaymentView> {
    const req = parseBody(reasonSchema, body);
    return this.payments.returnToDraft(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/paid')
  @RequirePermission('bills_payments', 'edit')
  markPaid(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PaymentView> {
    const req = parseBody(reasonSchema, body);
    return this.payments.markPaid(auth, id, req.expectedUpdatedAt, req.note);
  }
}
