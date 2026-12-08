import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { EstimatesModule } from '../estimates/estimates.module';
import { SettingsModule } from '../settings/settings.module';
import { IndentsController, PurchaseSettingsController } from './indents.controller';
import { IndentsService } from './indents.service';
import { MaterialsController } from './materials.controller';
import { PurchaseSettingsService } from './purchase-settings.service';

/** Purchase (Phase 10: indents and the material list). IndentsService is exported for the RFQ and PO phases. */
@Module({
  imports: [AuthModule, AccessModule, SettingsModule, EstimatesModule],
  controllers: [IndentsController, PurchaseSettingsController, MaterialsController],
  providers: [IndentsService, PurchaseSettingsService],
  exports: [IndentsService],
})
export class PurchaseModule {}
