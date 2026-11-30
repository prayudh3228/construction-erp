import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type ProjectSummary } from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { NoPermissionRequired } from '../auth/permissions';
import { ProjectAccessService } from './project-access.service';

/**
 * The signed-in user's own projects (the project switcher on the web, the site picker on the
 * phone). Only ever the projects they may see; the project master itself is Phase 5.
 */
@ApiTags('access')
@Controller('access')
@NoPermissionRequired()
export class AccessController {
  constructor(private readonly projects: ProjectAccessService) {}

  @Get('projects')
  @ApiOperation({ summary: 'Projects the signed-in user may work on' })
  list(@CurrentAuth() auth: Authenticated): Promise<ProjectSummary[]> {
    return this.projects.list(auth);
  }

  @Get('projects/:id')
  @ApiOperation({ summary: 'One of my projects; 404 when not assigned (or not there)' })
  one(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<ProjectSummary> {
    return this.projects.assertVisible(auth, id);
  }
}
