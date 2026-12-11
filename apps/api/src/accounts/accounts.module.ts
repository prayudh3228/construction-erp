import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { PurchaseModule } from '../purchase/purchase.module';
import { BillsController, PaymentsController } from './bills.controller';
import { BillsService, PaymentsService } from './bills.service';
import { AccountsSettingsController } from './accounts-settings.controller';
import { AccountsSettingsService } from './accounts-settings.service';
import { TdsSettingsController } from './tds-settings.controller';
import { TdsSettingsService } from './tds-settings.service';
import { TdsRegisterController } from './tds-register.controller';
import { TdsRegisterService } from './tds-register.service';
import { GstRegisterController } from './gst-register.controller';
import { GstRegisterService } from './gst-register.service';

@Module({
  imports: [AuthModule, AccessModule, SettingsModule, PurchaseModule],
  controllers: [
    BillsController,
    PaymentsController,
    AccountsSettingsController,
    TdsSettingsController,
    TdsRegisterController,
    GstRegisterController,
  ],
  providers: [
    BillsService,
    PaymentsService,
    AccountsSettingsService,
    TdsSettingsService,
    TdsRegisterService,
    GstRegisterService,
  ],
  exports: [BillsService],
})
export class AccountsModule {}
