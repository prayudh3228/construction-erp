import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { PartiesModule } from '../parties/parties.module';
import { CostCodesService } from './cost-codes.service';
import { CostCodesController, ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { AuditModule } from '../audit/audit.module';
import { ProjectClosureController, ProjectClosureSettingsController } from './closure.controller';
import { ProjectClosureService } from './closure.service';

/** Project master, blocks and cost codes (Phase 5). */
@Module({
  imports: [AuthModule, AccessModule, PartiesModule, AuditModule],
  controllers: [
    ProjectsController,
    CostCodesController,
    ProjectClosureController,
    ProjectClosureSettingsController,
  ],
  providers: [ProjectsService, CostCodesService, ProjectClosureService],
  exports: [ProjectsService, CostCodesService],
})
export class ProjectsModule {}
