import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import {
  salesActionSchema,
  salesBookingSchema,
  salesCollectionSchema,
  salesLeadSchema,
  salesInvoiceRateQuerySchema,
  salesInvoiceSchema,
  salesProjectQuerySchema,
  salesSettingsSchema,
  salesUnitSchema,
  updateSalesLeadSchema,
  updateSalesUnitSchema,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { SalesService } from './sales.service';

@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('settings')
  @RequirePermission('sales', 'view')
  settings() {
    return this.sales.settings();
  }

  @Get('gst-rates')
  @RequirePermission('sales', 'view')
  gstRates(@Query() query: unknown) {
    return this.sales.invoiceRates(parseBody(salesInvoiceRateQuerySchema, query).date);
  }

  @Get('leads')
  @RequirePermission('sales', 'view')
  leads(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.sales.listLeads(auth, parseBody(salesProjectQuerySchema, query).projectId);
  }

  @Post('leads')
  @RequirePermission('sales', 'create')
  createLead(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.sales.createLead(auth, parseBody(salesLeadSchema, body));
  }

  @Put('leads/:id')
  @RequirePermission('sales', 'edit')
  updateLead(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const value = parseBody(updateSalesLeadSchema, body);
    return this.sales.updateLead(auth, id, value.expectedUpdatedAt, value);
  }

  @Get('units')
  @RequirePermission('sales', 'view')
  units(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.sales.listUnits(auth, parseBody(salesProjectQuerySchema, query).projectId);
  }

  @Post('units')
  @RequirePermission('sales', 'create')
  createUnit(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.sales.createUnit(auth, parseBody(salesUnitSchema, body));
  }

  @Put('units/:id')
  @RequirePermission('sales', 'edit')
  updateUnit(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const value = parseBody(updateSalesUnitSchema, body);
    return this.sales.updateUnit(auth, id, value.expectedUpdatedAt, value);
  }

  @Get('bookings')
  @RequirePermission('sales', 'view')
  bookings(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.sales.listBookings(auth, parseBody(salesProjectQuerySchema, query).projectId);
  }

  @Post('bookings')
  @RequirePermission('sales', 'create')
  createBooking(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.sales.createBooking(auth, parseBody(salesBookingSchema, body));
  }

  @Post('bookings/:id/confirm')
  @RequirePermission('sales', 'approve')
  confirmBooking(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const value = parseBody(salesActionSchema, body);
    return this.sales.bookingAction(auth, id, value.expectedUpdatedAt, 'confirm', value.note);
  }

  @Post('bookings/:id/cancel')
  @RequirePermission('sales', 'approve')
  cancelBooking(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const value = parseBody(salesActionSchema, body);
    return this.sales.bookingAction(auth, id, value.expectedUpdatedAt, 'cancel', value.note);
  }

  @Post('bookings/:id/collections')
  @RequirePermission('sales', 'create')
  collection(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    return this.sales.recordCollection(auth, id, parseBody(salesCollectionSchema, body));
  }

  @Post('bookings/:id/invoice')
  @RequirePermission('sales', 'create')
  invoice(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    return this.sales.issueInvoice(auth, id, parseBody(salesInvoiceSchema, body));
  }
}

@Controller('admin/settings/sales')
export class SalesSettingsController {
  constructor(private readonly sales: SalesService) {}

  @Get()
  @RequirePermission('settings', 'view')
  settings() {
    return this.sales.settings();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.sales.updateSettings(auth, parseBody(salesSettingsSchema, body));
  }
}
