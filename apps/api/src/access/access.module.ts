import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccessController } from './access.controller';
import { ProjectAccessService } from './project-access.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

/** Roles, permissions and project assignment (Phase 3). */
@Module({
  imports: [AuthModule],
  controllers: [AccessController, RolesController],
  providers: [ProjectAccessService, RolesService],
  exports: [ProjectAccessService, RolesService],
})
export class AccessModule {}
