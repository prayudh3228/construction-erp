import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { HireController } from './hire.controller';
import { HireService } from './hire.service';
import { HireSettingsController } from './hire-settings.controller';
import { HireSettingsService } from './hire-settings.service';

@Module({
  imports: [AuthModule, AccessModule, SettingsModule],
  controllers: [HireController, HireSettingsController],
  providers: [HireService, HireSettingsService],
})
export class HireModule {}
