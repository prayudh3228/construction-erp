import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { BudgetService } from './budget.service';
import { BudgetController, EstimatesController } from './estimates.controller';
import { EstimatesService } from './estimates.service';

/** Estimates and the budget baseline (Phase 8). BudgetService is exported for later phases. */
@Module({
  imports: [AuthModule, AccessModule, SettingsModule],
  controllers: [EstimatesController, BudgetController],
  providers: [EstimatesService, BudgetService],
  exports: [BudgetService],
})
export class EstimatesModule {}
