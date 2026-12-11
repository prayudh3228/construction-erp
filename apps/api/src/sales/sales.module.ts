import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { SalesController, SalesSettingsController } from './sales.controller';
import { SalesService } from './sales.service';

@Module({
  imports: [AccessModule, AuthModule, SettingsModule],
  controllers: [SalesController, SalesSettingsController],
  providers: [SalesService],
})
export class SalesModule {}
