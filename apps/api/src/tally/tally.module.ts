import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { TallyController } from './tally.controller';
import { TallyService } from './tally.service';

@Module({
  imports: [AuthModule, AccessModule],
  controllers: [TallyController],
  providers: [TallyService],
})
export class TallyModule {}
