import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BankAccountsService } from './bank-accounts.service';
import {
  PartiesController,
  PartyGroupsController,
  TdsCategoriesController,
} from './parties.controller';
import { PartiesService } from './parties.service';
import { PartyGroupsService } from './party-groups.service';
import { PartyImportService } from './party-import.service';

/** Party master, party groups and bank accounts (Phase 6). */
@Module({
  imports: [AuthModule],
  controllers: [PartiesController, PartyGroupsController, TdsCategoriesController],
  providers: [PartiesService, PartyGroupsService, BankAccountsService, PartyImportService],
  exports: [PartiesService],
})
export class PartiesModule {}
