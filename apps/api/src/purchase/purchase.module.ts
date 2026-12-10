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

/**
 * Purchase (Phase 10: indents and the material list; Phase 12: purchase orders and the dated GST
 * rate list). IndentsService and PurchaseOrdersService are exported for later phases.
 */
@Module({
  imports: [AuthModule, AccessModule, SettingsModule, EstimatesModule],
  controllers: [
    IndentsController,
    PurchaseSettingsController,
    MaterialsController,
    PurchaseOrdersController,
    GstRatesController,
  ],
  providers: [IndentsService, PurchaseSettingsService, PurchaseOrdersService, GstRatesService],
  exports: [IndentsService, PurchaseOrdersService],
})
export class PurchaseModule {}
