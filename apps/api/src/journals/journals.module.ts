import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { JournalsController, JournalSettingsController } from './journals.controller';
import { JournalsService } from './journals.service';

@Module({
  imports: [AccessModule, AuthModule, SettingsModule],
  controllers: [JournalsController, JournalSettingsController],
  providers: [JournalsService],
})
export class JournalsModule {}
