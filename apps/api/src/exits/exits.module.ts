import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { ExitController } from './exits.controller';
import { ExitService } from './exits.service';
@Module({
  imports: [AccessModule, AuthModule],
  controllers: [ExitController],
  providers: [ExitService],
})
export class ExitModule {}
