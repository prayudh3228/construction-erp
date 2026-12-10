import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';
import { StockMovementsService } from './stock-movements.service';

@Module({
  imports: [AuthModule, AccessModule, SettingsModule],
  controllers: [StockController],
  providers: [StockService, StockMovementsService],
})
export class StockModule {}
