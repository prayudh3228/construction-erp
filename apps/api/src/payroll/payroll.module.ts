import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { PayrollController, PayrollSettingsController } from './payroll.controller';
import { PayrollService } from './payroll.service';

@Module({
  imports: [AccessModule, AuthModule],
  controllers: [PayrollController, PayrollSettingsController],
  providers: [PayrollService],
})
export class PayrollModule {}
