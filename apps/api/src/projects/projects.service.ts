import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ChangeProjectStatusRequest,
  type CreateBlockRequest,
  type CreateProjectRequest,
  type IsoDate,
  PROJECT_ERROR_CODES,
  PROJECT_STATUS_LABELS,
  type ProjectBlock,
  type ProjectDetail,
  type ProjectStatus,
  statusChangeProblem,
  toIsoDateInIndia,
  type UpdateBlockRequest,
  type UpdateProjectRequest,
} from '@erp/shared';
import { projectNotFound, ProjectAccessService } from '../access/project-access.service';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, stripUndefined, type Tx, UUID } from '../common/db';
import { type Project, type ProjectBlock as BlockRow } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { createDefaultFolders } from '../documents/document-settings.service';
import { COST_CODE_LOCK } from './cost-codes.service';

type ProjectRow = Project & {
  _count?: { blocks: number; costCodes: number };
  clientParty?: { tallyName: string } | null;
};

/** A calendar date column as an ISO date. */
export function isoOf(date: Date | null): IsoDate | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** An ISO date for a calendar date column. */
export function dateOf(iso: IsoDate | null | undefined): Date | null | undefined {
  if (iso === undefined) return undefined;
  return iso === null ? null : new Date(`${iso}T00:00:00.000Z`);
}

const STATUS_TO_DB = {
  planned: 'PLANNED',
  active: 'ACTIVE',
  on_hold: 'ON_HOLD',
  completed: 'COMPLETED',
} as const;

export function toProjectDetail(p: ProjectRow): ProjectDetail {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    type: p.type === 'DEVELOPMENT' ? 'development' : 'contract',
    status: p.status.toLowerCase() as ProjectStatus,
    city: p.city,
    stateCode: p.stateCode,
    siteAddress: p.siteAddress,
    clientName: p.clientName,
    clientPartyId: p.clientPartyId,
    clientPartyName: p.clientParty?.tallyName ?? null,
    description: p.description,
    estimatedStart: isoOf(p.estimatedStart),
    estimatedCompletion: isoOf(p.estimatedCompletion),
    actualStart: isoOf(p.actualStart),
    actualCompletion: isoOf(p.actualCompletion),
    statusNote: p.statusNote,
    statusChangedAt: p.statusChangedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    blockCount: p._count?.blocks ?? 0,
    costCodeCount: p._count?.costCodes ?? 0,
  };
}

function toBlock(b: BlockRow): ProjectBlock {
  return {
    id: b.id,
    projectId: b.projectId,
    code: b.code,
    name: b.name,
    kind: b.kind as ProjectBlock['kind'],
    sortOrder: b.sortOrder,
    active: b.active,
  };
}

/** Fields compared for the audit log's before/after list. */
const AUDITED_FIELDS = [
  'name',
  'type',
  'city',
  'stateCode',
  'siteAddress',
  'clientName',
  'clientPartyName',
  'description',
  'estimatedStart',
  'estimatedCompletion',
] as const satisfies readonly (keyof ProjectDetail)[];

const COUNTS = {
  _count: { select: { blocks: true, costCodes: true } },
  clientParty: { select: { tallyName: true } },
} as const;

function blockNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    PROJECT_ERROR_CODES.blockNotFound,
    'There is no such block.',
  );
}

/**
 * The project master (Phase 5). Every read and change goes through project assignment: a project
 * outside someone's assignment answers 404, exactly like one that does not exist. Every change is
 * recorded in the audit log inside its own transaction.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  async list(auth: Authenticated): Promise<ProjectDetail[]> {
    const rows = await this.prisma.project.findMany({
      where: this.access.projectWhere(auth),
      include: COUNTS,
      orderBy: { code: 'asc' },
    });
    return rows.map(toProjectDetail);
  }

  async get(auth: Authenticated, id: string): Promise<ProjectDetail> {
    return toProjectDetail(await this.visible(this.prisma, auth, id));
  }

  /** The project if this user may see it, else 404. With `lock`, the row stays locked (tx). */
  private async visible(
    db: Tx | PrismaService,
    auth: Authenticated,
    id: string,
    lock = false,
  ): Promise<ProjectRow> {
    if (!UUID.test(id)) throw projectNotFound();
    // Check visibility before locking, so nobody can hold a lock on a project hidden from them.
    if (lock) {
      const seen = await db.project.findFirst({
        where: { id, ...this.access.projectWhere(auth) },
        select: { id: true },
      });
      if (!seen) throw projectNotFound();
      await db.$queryRaw`SELECT id FROM projects WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const found = await db.project.findFirst({
      where: { id, ...this.access.projectWhere(auth) },
      include: COUNTS,
    });
    if (!found) throw projectNotFound();
    return found;
  }

  private assertFresh(row: Project, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        PROJECT_ERROR_CODES.stale,
        'Someone else changed this project after you opened it. Reload to see their change, then try again.',
      );
    }
  }

  async create(auth: Authenticated, req: CreateProjectRequest): Promise<ProjectDetail> {
    try {
      return await this.prisma.$transaction((tx) => this.createWithin(tx, auth, req));
    } catch (e) {
      if (isKnown(e, 'P2002')) throw codeTaken(req.code);
      throw e;
    }
  }

  /**
   * Creates a project inside the caller's transaction: the project master's New project, and an
   * intake becoming a project (Phase 7). The new project gets the company's default folders.
   */
  async createWithin(
    tx: Tx,
    auth: Authenticated,
    req: CreateProjectRequest,
    details: Record<string, unknown> = {},
  ): Promise<ProjectDetail> {
    const taken = await tx.project.findUnique({ where: { code: req.code } });
    if (taken) throw codeTaken(req.code);
    if (req.clientPartyId) await assertUsableClient(tx, req.clientPartyId);
    const row = await tx.project.create({
      data: {
        code: req.code,
        name: req.name,
        type: req.type === 'development' ? 'DEVELOPMENT' : 'CONTRACT',
        city: req.city,
        stateCode: req.stateCode ?? null,
        siteAddress: req.siteAddress ?? null,
        clientName: req.clientName ?? null,
        clientPartyId: req.clientPartyId ?? null,
        description: req.description ?? null,
        estimatedStart: dateOf(req.estimatedStart) ?? null,
        estimatedCompletion: dateOf(req.estimatedCompletion) ?? null,
        createdById: auth.user.id,
      },
      include: COUNTS,
    });
    // Someone limited to their own projects must be able to see the project they created.
    if (!auth.role.allProjects) {
      await tx.projectAssignment.create({
        data: { userId: auth.user.id, projectId: row.id, assignedById: auth.user.id },
      });
    }
    const detail = toProjectDetail(row);
    await this.audit.record(
      {
        event: 'project.created',
        area: 'projects',
        summary: `Created project ${row.code} (${row.name})`,
        entityType: 'project',
        entityId: row.id,
        entityLabel: `${row.code} ${row.name}`,
        projectId: row.id,
        details: {
          ...Object.fromEntries(AUDITED_FIELDS.map((f) => [f, detail[f]])),
          code: row.code,
          assignedToCreator: !auth.role.allProjects,
          ...details,
        },
      },
      tx,
    );
    await createDefaultFolders(tx, row.id);
    return detail;
  }

  async update(auth: Authenticated, id: string, req: UpdateProjectRequest): Promise<ProjectDetail> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.visible(tx, auth, id, true);
      this.assertFresh(row, req.expectedUpdatedAt);
      const before = toProjectDetail(row);
      const { expectedUpdatedAt: _e, ...fields } = req;
      if (fields.type !== undefined && fields.type !== before.type && before.status !== 'planned') {
        throw apiError(
          HttpStatus.CONFLICT,
          PROJECT_ERROR_CODES.typeLocked,
          'The type (contract or development) can only be changed while the project is planned.',
        );
      }
      const start =
        fields.estimatedStart !== undefined ? fields.estimatedStart : before.estimatedStart;
      const end =
        fields.estimatedCompletion !== undefined
          ? fields.estimatedCompletion
          : before.estimatedCompletion;
      if (start && end && end < start) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are missing or invalid.',
          ['estimatedCompletion: The completion date is before the start date.'],
        );
      }
      if (before.status !== 'planned' && (start === null || end === null)) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are missing or invalid.',
          ['estimatedStart: A started project keeps its estimated start and completion dates.'],
        );
      }
      let clientPartyName = before.clientPartyName;
      if (fields.clientPartyId !== undefined && fields.clientPartyId !== before.clientPartyId) {
        clientPartyName = fields.clientPartyId
          ? await assertUsableClient(tx, fields.clientPartyId)
          : null;
      }
      const after: ProjectDetail = { ...before, ...stripUndefined(fields), clientPartyName };
      const changes = diffFields(before, after, AUDITED_FIELDS);
      if (changes.length === 0) return before;
      const saved = await tx.project.update({
        where: { id },
        data: {
          name: fields.name,
          type:
            fields.type === undefined
              ? undefined
              : fields.type === 'development'
                ? 'DEVELOPMENT'
                : 'CONTRACT',
          city: fields.city,
          stateCode: fields.stateCode,
          siteAddress: fields.siteAddress,
          clientName: fields.clientName,
          clientPartyId: fields.clientPartyId,
          description: fields.description,
          estimatedStart: dateOf(fields.estimatedStart),
          estimatedCompletion: dateOf(fields.estimatedCompletion),
        },
        include: COUNTS,
      });
      await this.audit.record(
        {
          event: 'project.updated',
          area: 'projects',
          summary: `Changed project ${row.code}: ${changes.map((c) => c.field).join(', ')}`,
          entityType: 'project',
          entityId: id,
          entityLabel: `${saved.code} ${saved.name}`,
          projectId: id,
          changes,
        },
        tx,
      );
      return toProjectDetail(saved);
    });
  }

  async changeStatus(
    auth: Authenticated,
    id: string,
    req: ChangeProjectStatusRequest,
  ): Promise<ProjectDetail> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.visible(tx, auth, id, true);
      this.assertFresh(row, req.expectedUpdatedAt);
      const before = toProjectDetail(row);
      const today = this.today();
      const date = req.date ?? today;
      const problem = statusChangeProblem(
        before,
        { status: req.status, date, reason: req.reason },
        today,
      );
      if (problem) {
        throw apiError(HttpStatus.CONFLICT, PROJECT_ERROR_CODES.statusChangeRefused, problem);
      }
      // Phase 32: completion also needs an approved closeout (checked after the basic rules).
      if (req.status === 'completed') {
        const closeout = await tx.projectClosure.findUnique({ where: { projectId: id } });
        if (closeout?.status !== 'APPROVED') {
          throw apiError(
            HttpStatus.CONFLICT,
            'PROJECT_CLOSURE_REQUIRED',
            'An approved project closeout checklist is required before completion.',
          );
        }
      }
      const from = before.status;
      const to = req.status;
      let actualStart = before.actualStart;
      let actualCompletion = before.actualCompletion;
      if (to === 'active' && !actualStart) actualStart = date;
      if (to === 'completed') actualCompletion = date;
      if (from === 'completed' && to === 'active') actualCompletion = null;
      const saved = await tx.project.update({
        where: { id },
        data: {
          status: STATUS_TO_DB[to],
          statusNote: req.reason ?? null,
          statusChangedAt: this.clock.now(),
          actualStart: dateOf(actualStart),
          actualCompletion: dateOf(actualCompletion),
        },
        include: COUNTS,
      });
      const after = toProjectDetail(saved);
      await this.audit.record(
        {
          event: 'project.status_changed',
          area: 'projects',
          summary: `Project ${row.code}: ${PROJECT_STATUS_LABELS[from]} to ${PROJECT_STATUS_LABELS[to]}${req.reason ? ` (${req.reason})` : ''}`,
          entityType: 'project',
          entityId: id,
          entityLabel: `${row.code} ${row.name}`,
          projectId: id,
          changes: diffFields(before, after, [
            'status',
            'actualStart',
            'actualCompletion',
            'statusNote',
          ]),
          details: { date },
        },
        tx,
      );
      return after;
    });
  }

  /**
   * Only a planned project nothing has been recorded against: its blocks and own cost codes go
   * with it. Later phases' records point at it with RESTRICT, so the database refuses then.
   */
  async remove(auth: Authenticated, id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        // Cost-code changes queue behind this lock; take it so none lands mid-delete.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COST_CODE_LOCK})`;
        const row = await this.visible(tx, auth, id, true);
        if (row.status !== 'PLANNED') {
          throw deleteRefused('Only a planned project can be deleted. Put it on hold instead.');
        }
        const counters = await tx.numberCounter.count({ where: { scopeKey: id } });
        if (counters > 0) {
          throw deleteRefused('Document numbers have been issued for this project, so it stays.');
        }
        // Children before headings (the tree uses RESTRICT).
        const codes = await tx.costCode.findMany({
          where: { projectId: id },
          select: { id: true, code: true },
        });
        for (const c of codes.sort((a, b) => b.code.split('.').length - a.code.split('.').length)) {
          await tx.costCode.delete({ where: { id: c.id } });
        }
        await tx.projectBlock.deleteMany({ where: { projectId: id } });
        // Empty folders go with the project (subfolders first); files keep it (RESTRICT).
        const folders = await tx.documentFolder.findMany({
          where: { projectId: id },
          select: { id: true, parentId: true },
        });
        for (const f of orderLeavesFirst(folders)) {
          await tx.documentFolder.delete({ where: { id: f.id } });
        }
        await tx.project.delete({ where: { id } });
        await this.audit.record(
          {
            event: 'project.deleted',
            area: 'projects',
            summary: `Deleted project ${row.code} (${row.name})`,
            entityType: 'project',
            entityId: id,
            entityLabel: `${row.code} ${row.name}`,
            projectId: id,
            details: { costCodes: codes.length, blocks: row._count?.blocks ?? 0 },
          },
          tx,
        );
      });
    } catch (e) {
      if (isKnown(e, 'P2003') || isKnown(e, 'P2014')) {
        throw deleteRefused('Records already point at this project, so it stays.');
      }
      throw e;
    }
  }

  /** Recorded in the audit log by the caller once the file is built. */
  async recordExport(rows: number): Promise<void> {
    await this.audit.record({
      event: 'project.exported',
      area: 'projects',
      summary: `Exported ${rows} projects`,
      details: { rows },
    });
  }

  // ------------------------------------------------------------------------------------------
  // Blocks

  async blocks(auth: Authenticated, projectId: string): Promise<ProjectBlock[]> {
    await this.visible(this.prisma, auth, projectId);
    const rows = await this.prisma.projectBlock.findMany({
      where: { projectId },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    return rows.map(toBlock);
  }

  async createBlock(
    auth: Authenticated,
    projectId: string,
    req: CreateBlockRequest,
  ): Promise<ProjectBlock> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const project = await this.visible(tx, auth, projectId, true);
        const taken = await tx.projectBlock.findUnique({
          where: { projectId_code: { projectId, code: req.code } },
        });
        if (taken) throw blockCodeTaken(req.code);
        const sortOrder =
          req.sortOrder ??
          ((await tx.projectBlock.aggregate({ where: { projectId }, _max: { sortOrder: true } }))
            ._max.sortOrder ?? -1) + 1;
        const row = await tx.projectBlock.create({
          data: { projectId, code: req.code, name: req.name, kind: req.kind, sortOrder },
        });
        await this.audit.record(
          {
            event: 'project.block_created',
            area: 'projects',
            summary: `Added block ${row.code} (${row.name}) to project ${project.code}`,
            entityType: 'project_block',
            entityId: row.id,
            entityLabel: `${project.code} / ${row.code} ${row.name}`,
            projectId,
            details: { code: row.code, name: row.name, kind: row.kind, sortOrder },
          },
          tx,
        );
        return toBlock(row);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) throw blockCodeTaken(req.code);
      throw e;
    }
  }

  async updateBlock(
    auth: Authenticated,
    projectId: string,
    blockId: string,
    req: UpdateBlockRequest,
  ): Promise<ProjectBlock> {
    return this.prisma.$transaction(async (tx) => {
      const project = await this.visible(tx, auth, projectId, true);
      const row = await this.blockOf(tx, projectId, blockId);
      const before = toBlock(row);
      const after: ProjectBlock = { ...before, ...stripUndefined(req) };
      const changes = diffFields(before, after, ['name', 'kind', 'sortOrder', 'active']);
      if (changes.length === 0) return before;
      const saved = await tx.projectBlock.update({
        where: { id: blockId },
        data: { name: req.name, kind: req.kind, sortOrder: req.sortOrder, active: req.active },
      });
      await this.audit.record(
        {
          event: 'project.block_updated',
          area: 'projects',
          summary: `Changed block ${row.code} of project ${project.code}`,
          entityType: 'project_block',
          entityId: blockId,
          entityLabel: `${project.code} / ${saved.code} ${saved.name}`,
          projectId,
          changes,
        },
        tx,
      );
      return toBlock(saved);
    });
  }

  async deleteBlock(auth: Authenticated, projectId: string, blockId: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const project = await this.visible(tx, auth, projectId, true);
        const row = await this.blockOf(tx, projectId, blockId);
        await tx.projectBlock.delete({ where: { id: blockId } });
        await this.audit.record(
          {
            event: 'project.block_deleted',
            area: 'projects',
            summary: `Deleted block ${row.code} (${row.name}) of project ${project.code}`,
            entityType: 'project_block',
            entityId: blockId,
            entityLabel: `${project.code} / ${row.code} ${row.name}`,
            projectId,
          },
          tx,
        );
      });
    } catch (e) {
      if (isKnown(e, 'P2003') || isKnown(e, 'P2014')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PROJECT_ERROR_CODES.blockInUse,
          'Records already point at this block. Switch it off instead.',
        );
      }
      throw e;
    }
  }

  private async blockOf(tx: Tx, projectId: string, blockId: string): Promise<BlockRow> {
    if (!UUID.test(blockId)) throw blockNotFound();
    const row = await tx.projectBlock.findFirst({ where: { id: blockId, projectId } });
    if (!row) throw blockNotFound();
    return row;
  }
}

/** A project's client must be an active debtor party that was not merged away. */
async function assertUsableClient(tx: Tx, partyId: string): Promise<string> {
  // A share lock: a merge or switch-off of this party waits for the project save, and the other
  // way round, so no project can end up pointing at a party merged away meanwhile.
  await tx.$queryRaw`SELECT id FROM parties WHERE id = ${partyId}::uuid FOR SHARE`;
  const party = await tx.party.findUnique({ where: { id: partyId } });
  if (!party || !party.active || party.mergedIntoId || !party.isDebtor) {
    throw apiError(
      HttpStatus.CONFLICT,
      PROJECT_ERROR_CODES.clientNotUsable,
      'Choose an active party marked as a debtor as the client.',
    );
  }
  return party.tallyName;
}

function codeTaken(code: string) {
  return apiError(
    HttpStatus.CONFLICT,
    PROJECT_ERROR_CODES.codeTaken,
    `There is already a project with code ${code}. Codes must be unique.`,
  );
}

function blockCodeTaken(code: string) {
  return apiError(
    HttpStatus.CONFLICT,
    PROJECT_ERROR_CODES.blockCodeTaken,
    `This project already has a block ${code}.`,
  );
}

function deleteRefused(message: string) {
  return apiError(HttpStatus.CONFLICT, PROJECT_ERROR_CODES.deleteRefused, message);
}

/** Folders ordered so every folder comes before its parent (safe delete order). */
function orderLeavesFirst<T extends { id: string; parentId: string | null }>(rows: T[]): T[] {
  const depth = (r: T): number => {
    let d = 0;
    let at = r.parentId;
    while (at && d < 50) {
      d += 1;
      at = rows.find((x) => x.id === at)?.parentId ?? null;
    }
    return d;
  };
  return [...rows].sort((a, b) => depth(b) - depth(a));
}
