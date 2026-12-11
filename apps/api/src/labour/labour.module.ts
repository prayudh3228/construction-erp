import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { LabourController } from './labour.controller';
import { LabourService } from './labour.service';
@Module({
  imports: [AccessModule, AuthModule, SettingsModule],
  controllers: [LabourController],
  providers: [LabourService],
})
export class LabourModule {}
