import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { HrController, HrSettingsController } from './hr.controller';
import { HrService } from './hr.service';

@Module({
  imports: [AccessModule, AuthModule],
  controllers: [HrController, HrSettingsController],
  providers: [HrService],
})
export class HrModule {}
