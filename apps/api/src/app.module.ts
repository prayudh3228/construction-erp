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
import { StockModule } from './stock/stock.module';
import { HireModule } from './hire/hire.module';
import { AccountsModule } from './accounts/accounts.module';
import { JournalsModule } from './journals/journals.module';
import { InvoiceScanModule } from './invoice-scan/invoice-scan.module';
import { SiteFundsModule } from './site-funds/site-funds.module';
import { TallyModule } from './tally/tally.module';
import { HrModule } from './hr/hr.module';
import { PayrollModule } from './payroll/payroll.module';
import { LabourModule } from './labour/labour.module';
import { ExitModule } from './exits/exits.module';
import { SiteReportsModule } from './site-reports/site-reports.module';
import { SalesModule } from './sales/sales.module';
import { ComplianceModule } from './compliance/compliance.module';
import { ReportsModule } from './reports/reports.module';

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
    StockModule,
    HireModule,
    AccountsModule,
    JournalsModule,
    InvoiceScanModule,
    SiteFundsModule,
    TallyModule,
    HrModule,
    PayrollModule,
    LabourModule,
    ExitModule,
    SiteReportsModule,
    SalesModule,
    ComplianceModule,
    ReportsModule,
    HealthModule,
  ],
})
export class AppModule {}
