import { Module } from '@nestjs/common';
import { AccessModule } from './access/access.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { ConfigModule } from './config/config.module';
import { DocumentsModule } from './documents/documents.module';
import { EstimatesModule } from './estimates/estimates.module';
import { ScheduleModule } from './schedule/schedule.module';
import { PurchaseModule } from './purchase/purchase.module';
import { HealthModule } from './health/health.module';
import { PartiesModule } from './parties/parties.module';
import { ProjectsModule } from './projects/projects.module';
import { PrismaModule } from './prisma/prisma.module';
import { SettingsModule } from './settings/settings.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AuditModule,
    AuthModule,
    AccessModule,
    UsersModule,
    SettingsModule,
    ProjectsModule,
    PartiesModule,
    DocumentsModule,
    EstimatesModule,
    ScheduleModule,
    PurchaseModule,
    HealthModule,
  ],
})
export class AppModule {}
