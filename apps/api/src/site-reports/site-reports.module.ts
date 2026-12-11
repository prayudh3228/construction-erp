import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SiteReportsController } from './site-reports.controller';
import { SiteReportsService } from './site-reports.service';
@Module({
  imports: [AccessModule, AuthModule],
  controllers: [SiteReportsController],
  providers: [SiteReportsService],
})
export class SiteReportsModule {}
