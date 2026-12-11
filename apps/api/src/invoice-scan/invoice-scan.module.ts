import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AccountsModule } from '../accounts/accounts.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { DocumentsModule } from '../documents/documents.module';
import { InvoiceScanController, InvoiceScanSettingsController } from './invoice-scan.controller';
import { InvoiceScanService } from './invoice-scan.service';

@Module({
  imports: [AccessModule, AccountsModule, AuthModule, SettingsModule, DocumentsModule],
  controllers: [InvoiceScanController, InvoiceScanSettingsController],
  providers: [InvoiceScanService],
})
export class InvoiceScanModule {}
