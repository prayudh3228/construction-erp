import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { EstimatesModule } from '../estimates/estimates.module';
import { SettingsModule } from '../settings/settings.module';
import { IndentsController, PurchaseSettingsController } from './indents.controller';
import { IndentsService } from './indents.service';
import { GstRatesService } from './gst-rates.service';
import { MaterialsController } from './materials.controller';
import { GstRatesController, PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';
import { PurchaseSettingsService } from './purchase-settings.service';
import { RfqsController } from './rfqs.controller';
import { RfqsService } from './rfqs.service';

/**
 * Purchase (Phase 10: indents and the material list; Phase 11: RFQs, quotes and awards; Phase
 * 12: purchase orders and the dated GST rate list). IndentsService, RfqsService and
 * PurchaseOrdersService are exported for later phases.
 */
@Module({
  imports: [AuthModule, AccessModule, SettingsModule, EstimatesModule],
  controllers: [
    IndentsController,
    PurchaseSettingsController,
    MaterialsController,
    RfqsController,
    PurchaseOrdersController,
    GstRatesController,
  ],
  providers: [
    IndentsService,
    PurchaseSettingsService,
    RfqsService,
    PurchaseOrdersService,
    GstRatesService,
  ],
  exports: [IndentsService, RfqsService, PurchaseOrdersService, GstRatesService],
})
export class PurchaseModule {}
