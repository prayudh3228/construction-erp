import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ApprovalRulesController } from './approval-rules.controller';
import { ApprovalRulesService } from './approval-rules.service';
import { BrandingController } from './branding.controller';
import { CompanySettingsService } from './company-settings.service';
import { NumberingController } from './numbering.controller';
import { NumberingService } from './numbering.service';
import { SettingsController } from './settings.controller';

/**
 * Company settings (Phase 4): profile, branding, session timeouts, numbering series and approval
 * limits. NumberingService and ApprovalRulesService are exported for the document phases.
 */
@Module({
  imports: [AuthModule],
  controllers: [
    SettingsController,
    BrandingController,
    NumberingController,
    ApprovalRulesController,
  ],
  providers: [CompanySettingsService, NumberingService, ApprovalRulesService],
  exports: [NumberingService, ApprovalRulesService],
})
export class SettingsModule {}
