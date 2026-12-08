import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { ScheduleController, ScheduleSettingsController } from './schedule.controller';
import { ScheduleService, ScheduleSettingsService } from './schedule.service';

/** Schedule and completion tracking (Phase 9). */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [ScheduleController, ScheduleSettingsController],
  providers: [ScheduleService, ScheduleSettingsService],
  exports: [ScheduleService],
})
export class ScheduleModule {}
