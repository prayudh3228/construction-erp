import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { SiteFundsController } from './site-funds.controller';
import { SiteFundsService } from './site-funds.service';

@Module({
  imports: [AuthModule, AccessModule, SettingsModule],
  controllers: [SiteFundsController],
  providers: [SiteFundsService],
})
export class SiteFundsModule {}
