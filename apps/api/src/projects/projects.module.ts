import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { PartiesModule } from '../parties/parties.module';
import { CostCodesService } from './cost-codes.service';
import { CostCodesController, ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/** Project master, blocks and cost codes (Phase 5). */
@Module({
  imports: [AuthModule, AccessModule, PartiesModule],
  controllers: [ProjectsController, CostCodesController],
  providers: [ProjectsService, CostCodesService],
  exports: [ProjectsService, CostCodesService],
})
export class ProjectsModule {}
