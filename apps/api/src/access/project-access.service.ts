import { HttpStatus, Injectable } from '@nestjs/common';
import { ACCESS_ERROR_CODES, type ProjectSummary } from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { apiError } from '../common/api-error';
import { type Prisma, type Project } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toProjectSummary(p: Project): ProjectSummary {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    type: p.type === 'DEVELOPMENT' ? 'development' : 'contract',
    status: p.status.toLowerCase() as ProjectSummary['status'],
    city: p.city,
    estimatedStart: p.estimatedStart?.toISOString().slice(0, 10) ?? null,
    estimatedCompletion: p.estimatedCompletion?.toISOString().slice(0, 10) ?? null,
  };
}

/**
 * Project assignment, enforced by the API. Roles with "all projects" (Admin, Director) see every
 * project; everyone else sees only the projects assigned to them. Later phases filter every
 * project-owned record with `projectWhere` / `recordWhere` and check single records with
 * `assertVisible`, so a project outside someone's assignment simply does not exist for them.
 */
@Injectable()
export class ProjectAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Prisma filter for the projects table. */
  projectWhere(auth: Authenticated): Prisma.ProjectWhereInput {
    if (auth.role.allProjects) return {};
    return { assignments: { some: { userId: auth.user.id } } };
  }

  /**
   * Prisma-style filter for records that carry a nullable project_id. Company-wide records
   * (no project) are visible to anyone with view on the module.
   */
  recordWhere(auth: Authenticated): {
    OR?: ({ projectId: null } | { project: Prisma.ProjectWhereInput })[];
  } {
    if (auth.role.allProjects) return {};
    return { OR: [{ projectId: null }, { project: this.projectWhere(auth) }] };
  }

  async list(auth: Authenticated): Promise<ProjectSummary[]> {
    const rows = await this.prisma.project.findMany({
      where: this.projectWhere(auth),
      orderBy: { code: 'asc' },
    });
    return rows.map(toProjectSummary);
  }

  async canSee(auth: Authenticated, projectId: string): Promise<boolean> {
    if (!UUID.test(projectId)) return false;
    const found = await this.prisma.project.findFirst({
      where: { id: projectId, ...this.projectWhere(auth) },
      select: { id: true },
    });
    return found !== null;
  }

  /**
   * One project the user may see, or 404 PROJECT_NOT_FOUND: the same answer as for a project
   * that does not exist, so assignments do not reveal which projects exist.
   */
  async assertVisible(auth: Authenticated, projectId: string): Promise<ProjectSummary> {
    const found = UUID.test(projectId)
      ? await this.prisma.project.findFirst({
          where: { id: projectId, ...this.projectWhere(auth) },
        })
      : null;
    if (!found) throw projectNotFound();
    return toProjectSummary(found);
  }
}

export function projectNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    ACCESS_ERROR_CODES.projectNotFound,
    'There is no such project.',
  );
}
