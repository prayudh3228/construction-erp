import { HttpStatus, Injectable } from '@nestjs/common';
import {
  COST_CODE_ERROR_CODES,
  type CostCodeQuery,
  type CostCodeView,
  costCodeParentCode,
  type CreateCostCodeRequest,
  describeCostCodes,
  type UpdateCostCodeRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { apiError } from '../common/api-error';
import { type CostCode, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One lock for every cost-code change: the "no project code repeats a standard code" rule spans
 * rows that no single index covers, so changes queue up behind each other (they are rare).
 */
export const COST_CODE_LOCK = 0x45_52_50_05; // "ERP" + phase 5

function notFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    COST_CODE_ERROR_CODES.notFound,
    'There is no such cost code.',
  );
}

function isKnown(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

function label(c: { code: string; name: string }): string {
  return `${c.code} ${c.name}`;
}

/**
 * Cost codes (Phase 5): the company standard list and each project's own codes. Standard codes
 * are visible to anyone with view on cost codes; a project's codes only to people who can see
 * that project (404 otherwise, as for the project itself).
 */
@Injectable()
export class CostCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /** The standard list, plus (with projectId) that project's own codes, in code order. */
  async list(auth: Authenticated, query: CostCodeQuery): Promise<CostCodeView[]> {
    if (query.own && !query.projectId) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are missing or invalid.',
        ['own: Choose a project.'],
      );
    }
    if (query.projectId) await this.access.assertVisible(auth, query.projectId);
    const rows = await this.prisma.costCode.findMany({
      where: query.projectId
        ? { OR: [{ projectId: null }, { projectId: query.projectId }] }
        : { projectId: null },
    });
    const described = describeCostCodes(rows).map(toView);
    return query.own ? described.filter((c) => c.projectId === query.projectId) : described;
  }

  async create(auth: Authenticated, req: CreateCostCodeRequest): Promise<CostCodeView> {
    const projectId = req.projectId ?? null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COST_CODE_LOCK})`;
        let projectCode: string | null = null;
        if (projectId) {
          projectCode = (await this.access.assertVisible(auth, projectId)).code;
        }
        // The code may not repeat a standard code, nor (for a standard code) any project's code.
        const clash = await tx.costCode.findFirst({
          where: {
            code: req.code,
            ...(projectId ? { OR: [{ projectId: null }, { projectId }] } : {}),
          },
          include: { project: { select: { code: true } } },
        });
        if (clash) {
          // Name the clashing project only if this person may see it (hidden ones look absent).
          const shown =
            clash.projectId && (await this.access.canSee(auth, clash.projectId))
              ? (clash.project?.code ?? null)
              : null;
          throw codeTaken(
            req.code,
            clash.projectId ? (shown ?? 'hidden') : null,
            projectId === null,
          );
        }

        const parentCode = costCodeParentCode(req.code);
        let parentId: string | null = null;
        if (parentCode) {
          const parent = await tx.costCode.findFirst({
            where: {
              code: parentCode,
              ...(projectId ? { OR: [{ projectId: null }, { projectId }] } : { projectId: null }),
            },
          });
          if (!parent) {
            throw apiError(
              HttpStatus.CONFLICT,
              COST_CODE_ERROR_CODES.badParent,
              projectId
                ? `Add the heading ${parentCode} first (to the standard list or to this project).`
                : `Add the heading ${parentCode} to the standard list first.`,
            );
          }
          if (!parent.active) {
            throw apiError(
              HttpStatus.CONFLICT,
              COST_CODE_ERROR_CODES.badParent,
              `The heading ${parentCode} is switched off. Switch it on first.`,
            );
          }
          parentId = parent.id;
        }
        const row = await tx.costCode.create({
          data: {
            projectId,
            code: req.code,
            name: req.name,
            description: req.description ?? null,
            unit: req.unit ?? null,
            parentId,
          },
        });
        await this.audit.record(
          {
            event: 'costcode.created',
            area: 'cost_codes',
            summary: projectCode
              ? `Added cost code ${label(row)} to project ${projectCode}`
              : `Added standard cost code ${label(row)}`,
            entityType: 'cost_code',
            entityId: row.id,
            entityLabel: label(row),
            ...(projectId ? { projectId } : {}),
            details: {
              code: row.code,
              name: row.name,
              unit: row.unit,
              description: row.description,
            },
          },
          tx,
        );
        return this.viewOf(tx, row);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) throw codeTaken(req.code, null, projectId === null);
      // The project (or heading) was deleted while this was being saved.
      if (isKnown(e, 'P2003')) throw notFound();
      throw e;
    }
  }

  async update(auth: Authenticated, id: string, req: UpdateCostCodeRequest): Promise<CostCodeView> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COST_CODE_LOCK})`;
      const row = await this.visible(tx, auth, id);
      const before = {
        name: row.name,
        description: row.description,
        unit: row.unit,
        active: row.active,
      };
      const after = {
        name: req.name ?? row.name,
        description: req.description === undefined ? row.description : req.description,
        unit: req.unit === undefined ? row.unit : req.unit,
        active: req.active ?? row.active,
      };
      const changes = diffFields(before, after, ['name', 'description', 'unit', 'active']);
      if (changes.length === 0) return this.viewOf(tx, row);
      const saved = await tx.costCode.update({ where: { id }, data: after });
      await this.audit.record(
        {
          event: 'costcode.updated',
          area: 'cost_codes',
          summary: `Changed cost code ${row.code}: ${changes.map((c) => c.field).join(', ')}`,
          entityType: 'cost_code',
          entityId: id,
          entityLabel: label(saved),
          ...(row.projectId ? { projectId: row.projectId } : {}),
          changes,
        },
        tx,
      );
      return this.viewOf(tx, saved);
    });
  }

  /** Only a code with nothing under it (in any project) and no records against it. */
  async remove(auth: Authenticated, id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COST_CODE_LOCK})`;
        const row = await this.visible(tx, auth, id);
        const children = await tx.costCode.count({ where: { parentId: id } });
        if (children > 0) {
          throw apiError(
            HttpStatus.CONFLICT,
            COST_CODE_ERROR_CODES.hasChildren,
            row.projectId === null
              ? `${row.code} is a heading with codes under it (here or in projects). Delete those first, or switch it off.`
              : `${row.code} is a heading with codes under it. Delete those first, or switch it off.`,
          );
        }
        await tx.costCode.delete({ where: { id } });
        await this.audit.record(
          {
            event: 'costcode.deleted',
            area: 'cost_codes',
            summary: `Deleted cost code ${label(row)}`,
            entityType: 'cost_code',
            entityId: id,
            entityLabel: label(row),
            ...(row.projectId ? { projectId: row.projectId } : {}),
          },
          tx,
        );
      });
    } catch (e) {
      if (isKnown(e, 'P2003') || isKnown(e, 'P2014')) {
        throw apiError(
          HttpStatus.CONFLICT,
          COST_CODE_ERROR_CODES.inUse,
          'Records already use this cost code. Switch it off instead.',
        );
      }
      throw e;
    }
  }

  async recordExport(rows: number, projectId: string | undefined): Promise<void> {
    await this.audit.record({
      event: 'costcode.exported',
      area: 'cost_codes',
      summary: `Exported ${rows} cost codes`,
      ...(projectId ? { projectId } : {}),
      details: { rows, projectId: projectId ?? null },
    });
  }

  /** A code this user may see: standard, or of a project they can see. 404 otherwise. */
  private async visible(tx: Tx, auth: Authenticated, id: string): Promise<CostCode> {
    if (!UUID.test(id)) throw notFound();
    const row = await tx.costCode.findUnique({ where: { id } });
    if (!row) throw notFound();
    if (row.projectId && !(await this.access.canSee(auth, row.projectId))) throw notFound();
    return row;
  }

  /** One code described in the context it lives in (its project's list, or the standard list). */
  private async viewOf(tx: Tx, row: CostCode): Promise<CostCodeView> {
    const context = await tx.costCode.findMany({
      where: row.projectId
        ? { OR: [{ projectId: null }, { projectId: row.projectId }] }
        : { projectId: null },
    });
    return toView(describeCostCodes(context).find((c) => c.id === row.id)!);
  }
}

function toView(
  c: CostCode & { level: number; hasChildren: boolean; usable: boolean },
): CostCodeView {
  return {
    id: c.id,
    projectId: c.projectId,
    code: c.code,
    name: c.name,
    description: c.description,
    unit: c.unit,
    active: c.active,
    parentId: c.parentId,
    level: c.level,
    hasChildren: c.hasChildren,
    usable: c.usable,
  };
}

function codeTaken(code: string, inProject: string | null, standard: boolean) {
  const where = standard
    ? inProject === 'hidden'
      ? `a project already uses ${code}`
      : inProject
        ? `project ${inProject} already uses ${code}`
        : `${code} is already a standard code`
    : `${code} is already a standard code or one of this project's codes`;
  return apiError(HttpStatus.CONFLICT, COST_CODE_ERROR_CODES.codeTaken, `Cannot add it: ${where}.`);
}
