import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ConvertIntakeRequest,
  type CreateIntakeRequest,
  hasGrant,
  INTAKE_DECISION_LABELS,
  INTAKE_DECISION_TO,
  INTAKE_ERROR_CODES,
  INTAKE_STATUS_LABELS,
  intakeDecisionProblem,
  type IntakeDecisionRequest,
  type IntakeDetail,
  intakeEditable,
  type IntakeStatus,
  type IsoDate,
  PROJECT_ERROR_CODES,
  toIsoDateInIndia,
  type UpdateIntakeRequest,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, stripUndefined, type Tx, UUID } from '../common/db';
import { type ProjectIntake } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { dateOf, isoOf, ProjectsService } from '../projects/projects.service';
import { NumberingService } from '../settings/numbering.service';
import { intakeFolderFor } from './document-settings.service';

type Row = ProjectIntake & {
  clientParty?: { tallyName: string } | null;
  project?: { code: string } | null;
  _count?: { documents: number };
};

const INCLUDE = {
  clientParty: { select: { tallyName: true } },
  project: { select: { code: true } },
  _count: { select: { documents: { where: { deletedAt: null } } } },
} as const;

const STATUS_TO_DB = {
  open: 'OPEN',
  approved: 'APPROVED',
  declined: 'DECLINED',
  converted: 'CONVERTED',
} as const;

export function toIntakeDetail(r: Row): IntakeDetail {
  return {
    id: r.id,
    number: r.number,
    title: r.title,
    type: r.type === 'DEVELOPMENT' ? 'development' : 'contract',
    source: r.source as IntakeDetail['source'],
    status: r.status.toLowerCase() as IntakeStatus,
    receivedOn: isoOf(r.receivedOn)!,
    dueOn: isoOf(r.dueOn),
    city: r.city,
    stateCode: r.stateCode,
    siteAddress: r.siteAddress,
    clientName: r.clientName,
    clientPartyId: r.clientPartyId,
    clientPartyName: r.clientParty?.tallyName ?? null,
    contactPerson: r.contactPerson,
    contactPhone: r.contactPhone,
    estimatedValue: r.estimatedValue?.toString() ?? null,
    estimatedStart: isoOf(r.estimatedStart),
    estimatedCompletion: isoOf(r.estimatedCompletion),
    scope: r.scope,
    decisionNote: r.decisionNote,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decidedByName: r.decidedByName,
    projectId: r.projectId,
    projectCode: r.project?.code ?? null,
    documentCount: r._count?.documents ?? 0,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const AUDITED_FIELDS = [
  'title',
  'type',
  'source',
  'receivedOn',
  'dueOn',
  'city',
  'stateCode',
  'siteAddress',
  'clientName',
  'clientPartyName',
  'contactPerson',
  'contactPhone',
  'estimatedValue',
  'estimatedStart',
  'estimatedCompletion',
  'scope',
] as const satisfies readonly (keyof IntakeDetail)[];

export function intakeNotFound() {
  return apiError(HttpStatus.NOT_FOUND, INTAKE_ERROR_CODES.notFound, 'There is no such intake.');
}

/** An intake's client must be an active debtor party that was not merged away. */
async function assertUsableClient(tx: Tx, partyId: string): Promise<string> {
  // Share lock: a merge or switch-off of the party waits for this save (and the other way round).
  await tx.$queryRaw`SELECT id FROM parties WHERE id = ${partyId}::uuid FOR SHARE`;
  const party = await tx.party.findUnique({ where: { id: partyId } });
  if (!party || !party.active || party.mergedIntoId || !party.isDebtor) {
    throw apiError(
      HttpStatus.CONFLICT,
      INTAKE_ERROR_CODES.clientNotUsable,
      'Choose an active party marked as a debtor as the client.',
    );
  }
  return party.tallyName;
}

/**
 * Project intake (Phase 7). Intakes are company-wide records (there is no project yet): anyone
 * with documents VIEW sees them. Every change is audited in its own transaction.
 */
@Injectable()
export class IntakesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly projects: ProjectsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): IsoDate {
    return toIsoDateInIndia(this.clock.now());
  }

  async list(status?: IntakeStatus): Promise<IntakeDetail[]> {
    const rows = await this.prisma.projectIntake.findMany({
      where: status ? { status: STATUS_TO_DB[status] } : {},
      include: INCLUDE,
      orderBy: [{ receivedOn: 'desc' }, { number: 'desc' }],
      take: 5000,
    });
    return rows.map(toIntakeDetail);
  }

  async get(id: string): Promise<IntakeDetail> {
    return toIntakeDetail(await this.find(this.prisma, id));
  }

  private async find(db: Tx | PrismaService, id: string, lock = false): Promise<Row> {
    if (!UUID.test(id)) throw intakeNotFound();
    if (lock) {
      await (db as Tx).$queryRaw`SELECT id FROM project_intakes WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const row = await db.projectIntake.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw intakeNotFound();
    return row;
  }

  private assertFresh(row: ProjectIntake, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        INTAKE_ERROR_CODES.stale,
        'Someone else changed this intake after you opened it. Reload to see their change, then try again.',
      );
    }
  }

  async create(auth: Authenticated, req: CreateIntakeRequest): Promise<IntakeDetail> {
    return this.prisma.$transaction(async (tx) => {
      if (req.receivedOn > this.today()) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are missing or invalid.',
          ['receivedOn: The day it was received cannot be in the future.'],
        );
      }
      const clientPartyName = req.clientPartyId
        ? await assertUsableClient(tx, req.clientPartyId)
        : null;
      const number = await this.numbering.next(tx, 'intake', { date: req.receivedOn });
      const row = await tx.projectIntake.create({
        data: {
          number,
          title: req.title,
          type: req.type === 'development' ? 'DEVELOPMENT' : 'CONTRACT',
          source: req.source,
          receivedOn: dateOf(req.receivedOn)!,
          dueOn: dateOf(req.dueOn) ?? null,
          city: req.city,
          stateCode: req.stateCode ?? null,
          siteAddress: req.siteAddress ?? null,
          clientName: req.clientName ?? null,
          clientPartyId: req.clientPartyId ?? null,
          contactPerson: req.contactPerson ?? null,
          contactPhone: req.contactPhone ?? null,
          estimatedValue: req.estimatedValue ? BigInt(req.estimatedValue) : null,
          estimatedStart: dateOf(req.estimatedStart) ?? null,
          estimatedCompletion: dateOf(req.estimatedCompletion) ?? null,
          scope: req.scope ?? null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
        include: INCLUDE,
      });
      const detail = toIntakeDetail(row);
      await this.audit.record(
        {
          event: 'intake.created',
          area: 'documents',
          summary: `Recorded intake ${number} (${row.title})`,
          entityType: 'intake',
          entityId: row.id,
          entityLabel: `${number} ${row.title}`,
          details: {
            ...Object.fromEntries(AUDITED_FIELDS.map((f) => [f, detail[f]])),
            number,
            clientPartyName,
          },
        },
        tx,
      );
      return detail;
    });
  }

  async update(auth: Authenticated, id: string, req: UpdateIntakeRequest): Promise<IntakeDetail> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, id, true);
      this.assertFresh(row, req.expectedUpdatedAt);
      const before = toIntakeDetail(row);
      if (!intakeEditable(before.status)) {
        throw apiError(
          HttpStatus.CONFLICT,
          INTAKE_ERROR_CODES.locked,
          `An intake that is ${INTAKE_STATUS_LABELS[before.status].toLowerCase()} cannot be edited. Reopen it first.`,
        );
      }
      const { expectedUpdatedAt: _e, ...fields } = req;
      const received = fields.receivedOn ?? before.receivedOn;
      const due = fields.dueOn !== undefined ? fields.dueOn : before.dueOn;
      const start =
        fields.estimatedStart !== undefined ? fields.estimatedStart : before.estimatedStart;
      const end =
        fields.estimatedCompletion !== undefined
          ? fields.estimatedCompletion
          : before.estimatedCompletion;
      const problems: string[] = [];
      if (received > this.today())
        problems.push('receivedOn: The day it was received cannot be in the future.');
      if (due && due < received)
        problems.push('dueOn: The due date is before the day it was received.');
      if (start && end && end < start) {
        problems.push('estimatedCompletion: The completion date is before the start date.');
      }
      if (problems.length) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are missing or invalid.',
          problems,
        );
      }
      let clientPartyName = before.clientPartyName;
      if (fields.clientPartyId !== undefined && fields.clientPartyId !== before.clientPartyId) {
        clientPartyName = fields.clientPartyId
          ? await assertUsableClient(tx, fields.clientPartyId)
          : null;
      }
      const after: IntakeDetail = {
        ...before,
        ...stripUndefined(fields),
        clientPartyName,
      } as IntakeDetail;
      const changes = diffFields(before, after, AUDITED_FIELDS);
      if (changes.length === 0) return before;
      const saved = await tx.projectIntake.update({
        where: { id },
        data: {
          title: fields.title,
          type:
            fields.type === undefined
              ? undefined
              : fields.type === 'development'
                ? 'DEVELOPMENT'
                : 'CONTRACT',
          source: fields.source,
          receivedOn: dateOf(fields.receivedOn) ?? undefined,
          dueOn: dateOf(fields.dueOn),
          city: fields.city,
          stateCode: fields.stateCode,
          siteAddress: fields.siteAddress,
          clientName: fields.clientName,
          clientPartyId: fields.clientPartyId,
          contactPerson: fields.contactPerson,
          contactPhone: fields.contactPhone,
          estimatedValue:
            fields.estimatedValue === undefined
              ? undefined
              : fields.estimatedValue === null
                ? null
                : BigInt(fields.estimatedValue),
          estimatedStart: dateOf(fields.estimatedStart),
          estimatedCompletion: dateOf(fields.estimatedCompletion),
          scope: fields.scope,
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          event: 'intake.updated',
          area: 'documents',
          summary: `Changed intake ${row.number}: ${changes.map((c) => c.field).join(', ')}`,
          entityType: 'intake',
          entityId: id,
          entityLabel: `${row.number} ${saved.title}`,
          changes,
        },
        tx,
      );
      return toIntakeDetail(saved);
    });
  }

  async decide(auth: Authenticated, id: string, req: IntakeDecisionRequest): Promise<IntakeDetail> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, id, true);
      this.assertFresh(row, req.expectedUpdatedAt);
      const from = toIntakeDetail(row).status;
      const problem = intakeDecisionProblem(from, req.decision, req.note);
      if (problem) throw apiError(HttpStatus.CONFLICT, INTAKE_ERROR_CODES.decisionRefused, problem);
      const to = INTAKE_DECISION_TO[req.decision];
      const reopen = req.decision === 'reopen';
      const saved = await tx.projectIntake.update({
        where: { id },
        data: {
          status: STATUS_TO_DB[to],
          decisionNote: req.note ?? null,
          decidedAt: reopen ? null : this.clock.now(),
          decidedById: reopen ? null : auth.user.id,
          decidedByName: reopen ? null : auth.user.displayName,
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          event: 'intake.decided',
          area: 'documents',
          summary: `${INTAKE_DECISION_LABELS[req.decision]} intake ${row.number}: ${INTAKE_STATUS_LABELS[from]} to ${INTAKE_STATUS_LABELS[to]}${req.note ? ` (${req.note})` : ''}`,
          entityType: 'intake',
          entityId: id,
          entityLabel: `${row.number} ${row.title}`,
          changes: [
            { field: 'status', from, to },
            ...(req.note ? [{ field: 'decisionNote', from: row.decisionNote, to: req.note }] : []),
          ],
          details: { decision: req.decision },
        },
        tx,
      );
      return toIntakeDetail(saved);
    });
  }

  /**
   * Turns an approved intake into a planned project (needs projects CREATE too). The project
   * takes the intake's details; the intake's papers move into its "Tender and intake" folder.
   */
  async convert(auth: Authenticated, id: string, req: ConvertIntakeRequest): Promise<IntakeDetail> {
    if (!hasGrant(auth.role.grants, 'projects', 'create')) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Making a project needs permission to create projects in the Project master.',
      );
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await this.find(tx, id, true);
        this.assertFresh(row, req.expectedUpdatedAt);
        const intake = toIntakeDetail(row);
        if (intake.status !== 'approved') {
          throw apiError(
            HttpStatus.CONFLICT,
            INTAKE_ERROR_CODES.convertRefused,
            intake.status === 'converted'
              ? 'This intake is already a project.'
              : 'Only an approved intake can become a project.',
          );
        }
        const project = await this.projects.createWithin(
          tx,
          auth,
          {
            code: req.code,
            name: req.name ?? intake.title,
            type: intake.type,
            city: intake.city,
            stateCode: intake.stateCode,
            siteAddress: intake.siteAddress,
            clientName: intake.clientName,
            clientPartyId: intake.clientPartyId,
            description: intake.scope ? intake.scope.slice(0, 1000) : null,
            estimatedStart: intake.estimatedStart,
            estimatedCompletion: intake.estimatedCompletion,
          },
          { fromIntake: intake.number },
        );
        const folderId = await intakeFolderFor(tx, project.id);
        const moved = await tx.document.updateMany({
          where: { intakeId: id },
          data: { intakeId: null, projectId: project.id, folderId },
        });
        const saved = await tx.projectIntake.update({
          where: { id },
          data: { status: 'CONVERTED', projectId: project.id },
          include: INCLUDE,
        });
        await this.audit.record(
          {
            event: 'intake.converted',
            area: 'documents',
            summary: `Made project ${project.code} from intake ${row.number}`,
            entityType: 'intake',
            entityId: id,
            entityLabel: `${row.number} ${row.title}`,
            projectId: project.id,
            changes: [{ field: 'status', from: 'approved', to: 'converted' }],
            details: { projectCode: project.code, documentsMoved: moved.count },
          },
          tx,
        );
        return toIntakeDetail(saved);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PROJECT_ERROR_CODES.codeTaken,
          `There is already a project with code ${req.code}. Codes must be unique.`,
        );
      }
      throw e;
    }
  }

  /** An open or declined intake without papers (deleted papers count) can be deleted. */
  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.find(tx, id, true);
      if (row.status === 'CONVERTED' || row.status === 'APPROVED') {
        throw apiError(
          HttpStatus.CONFLICT,
          INTAKE_ERROR_CODES.deleteRefused,
          row.status === 'CONVERTED'
            ? 'This intake is already a project, so it stays on record.'
            : 'An approved intake cannot be deleted. Reopen it first.',
        );
      }
      const docs = await tx.document.count({ where: { intakeId: id } });
      if (docs > 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          INTAKE_ERROR_CODES.deleteRefused,
          'This intake has papers attached (deleted ones count too). Decline it instead.',
        );
      }
      await tx.projectIntake.delete({ where: { id } });
      await this.audit.record(
        {
          event: 'intake.deleted',
          area: 'documents',
          summary: `Deleted intake ${row.number} (${row.title})`,
          entityType: 'intake',
          entityId: id,
          entityLabel: `${row.number} ${row.title}`,
        },
        tx,
      );
    });
  }

  async recordExport(rows: number): Promise<void> {
    await this.audit.record({
      event: 'intake.exported',
      area: 'documents',
      summary: `Exported ${rows} intakes`,
      details: { rows },
    });
  }
}
