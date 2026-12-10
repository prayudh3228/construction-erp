import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { EstimatesModule } from '../estimates/estimates.module';
import { SettingsModule } from '../settings/settings.module';
import { IndentsController, PurchaseSettingsController } from './indents.controller';
import { IndentsService } from './indents.service';
import { MaterialsController } from './materials.controller';
import { PurchaseSettingsService } from './purchase-settings.service';
import { RfqsController } from './rfqs.controller';
import { RfqsService } from './rfqs.service';

/**
 * Purchase (Phase 10: indents and the material list; Phase 11: RFQs, quotes and awards).
 * IndentsService and RfqsService are exported for the PO phase.
 */
@Module({
  imports: [AuthModule, AccessModule, SettingsModule, EstimatesModule],
  controllers: [IndentsController, PurchaseSettingsController, MaterialsController, RfqsController],
  providers: [IndentsService, PurchaseSettingsService, RfqsService],
  exports: [IndentsService, RfqsService],
})
export class PurchaseModule {}
