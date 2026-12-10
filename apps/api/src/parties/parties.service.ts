import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CreatePartyRequest,
  describeDuplicate,
  type MergePartyRequest,
  type PartyCheckRequest,
  type PartyDetail,
  type PartyDuplicate,
  PARTY_ERROR_CODES,
  type PartyOption,
  partyProblems,
  phoneKey,
  type UpdatePartyRequest,
  withGstinDefaults,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { constraintText, isKnown, stripUndefined, type Tx, UUID } from '../common/db';
import { type Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  type DescribedGroup,
  findDuplicates,
  loadGroups,
  matchKeysOf,
  PARTY_INCLUDE,
  type PartyRow,
  toPartyDetail,
} from './party-records';

type Db = Tx | PrismaService;

/** Fields compared for the audit log's before/after list. */
const AUDITED_FIELDS = [
  'tallyName',
  'legalName',
  'groupPath',
  'isCreditor',
  'isDebtor',
  'constitution',
  'gstRegistration',
  'gstin',
  'pan',
  'stateCode',
  'address',
  'city',
  'pinCode',
  'contactPerson',
  'phone',
  'email',
  'creditPeriodDays',
  'tdsCategory',
  'notes',
  'active',
  'inactiveReason',
] as const satisfies readonly (keyof PartyDetail)[];

/** Fields that duplicate checks look at; an edit re-checks only when one of them changes. */
const IDENTITY_FIELDS = ['tallyName', 'legalName', 'gstin', 'pan', 'phone', 'email'] as const;

/** Share-lock a group, so switching it off or deleting it waits for this save (and vice versa). */
export async function lockGroup(tx: Tx, groupId: string): Promise<void> {
  if (!UUID.test(groupId)) return;
  await tx.$queryRaw`SELECT id FROM party_groups WHERE id = ${groupId}::uuid FOR SHARE`;
}

export function partyNotFound() {
  return apiError(HttpStatus.NOT_FOUND, PARTY_ERROR_CODES.notFound, 'There is no such party.');
}

function validationFailed(details: string[]) {
  return apiError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Some fields are missing or invalid.',
    details,
  );
}

/** Hard duplicates refuse; soft ones refuse unless the user accepted them. */
export function assertNoDuplicates(found: PartyDuplicate[], accepted: boolean): void {
  const tally = found.find((d) => d.blocking && d.reasons.includes('tally_name'));
  if (tally) {
    throw apiError(
      HttpStatus.CONFLICT,
      PARTY_ERROR_CODES.tallyNameTaken,
      `There is already a party called ${tally.tallyName}. Tally ledger names must be unique.`,
    );
  }
  const gstin = found.find((d) => d.blocking && d.reasons.includes('gstin'));
  if (gstin) {
    throw apiError(
      HttpStatus.CONFLICT,
      PARTY_ERROR_CODES.gstinTaken,
      `${gstin.tallyName} already has this GSTIN. Use that party, or merge the two.`,
    );
  }
  if (found.length && !accepted) {
    throw apiError(
      HttpStatus.CONFLICT,
      PARTY_ERROR_CODES.possibleDuplicate,
      'This looks like a party that is already in the list. Check them, then save again if it is a different party.',
      found.map(describeDuplicate),
    );
  }
}

/** A unique index refused the row (two people saving the same party at once). */
export function uniqueClash(e: unknown): never {
  const text = constraintText(e);
  if (text.includes('gstin')) {
    throw apiError(
      HttpStatus.CONFLICT,
      PARTY_ERROR_CODES.gstinTaken,
      'Another party already has this GSTIN.',
    );
  }
  throw apiError(
    HttpStatus.CONFLICT,
    PARTY_ERROR_CODES.tallyNameTaken,
    'Another party already has this Tally ledger name.',
  );
}

/** The group a party goes into: it must exist, be switched on and fit the party's roles. */
export function checkGroup(
  groups: readonly DescribedGroup[],
  groupId: string,
  roles: { isCreditor: boolean; isDebtor: boolean },
  unchanged = false,
): DescribedGroup {
  const group = groups.find((g) => g.id === groupId);
  if (!group) {
    throw apiError(HttpStatus.CONFLICT, PARTY_ERROR_CODES.badGroup, 'There is no such group.');
  }
  if (!group.active && !unchanged) {
    throw apiError(
      HttpStatus.CONFLICT,
      PARTY_ERROR_CODES.badGroup,
      `The group ${group.path} is switched off. Choose another group.`,
    );
  }
  const fits = group.nature === 'creditor' ? roles.isCreditor : roles.isDebtor;
  if (!fits) {
    throw apiError(
      HttpStatus.CONFLICT,
      PARTY_ERROR_CODES.badGroup,
      group.nature === 'creditor'
        ? `A party under ${group.path} must be a creditor. Tick creditor or choose a Sundry Debtors group.`
        : `A party under ${group.path} must be a debtor. Tick debtor or choose a Sundry Creditors group.`,
    );
  }
  return group;
}

export async function checkTdsCategory(
  db: Db,
  key: string | null | undefined,
  unchanged = false,
): Promise<void> {
  if (!key) return;
  const found = await db.tdsCategory.findUnique({ where: { key } });
  if (!found || (!found.active && !unchanged)) {
    throw validationFailed(['tdsCategory: Choose a TDS category from the list.']);
  }
}

/** Database columns for a party's fields (only those given). */
export function partyData(
  f: Partial<CreatePartyRequest>,
): Omit<Prisma.PartyUncheckedUpdateInput, 'id'> {
  return {
    tallyName: f.tallyName,
    legalName: f.legalName,
    groupId: f.groupId,
    isCreditor: f.isCreditor,
    isDebtor: f.isDebtor,
    constitution: f.constitution,
    gstRegistration: f.gstRegistration,
    gstin: f.gstin,
    pan: f.pan,
    stateCode: f.stateCode,
    address: f.address,
    city: f.city,
    pinCode: f.pinCode,
    contactPerson: f.contactPerson,
    phone: f.phone,
    phoneKey: f.phone === undefined ? undefined : phoneKey(f.phone),
    email: f.email,
    creditPeriodDays: f.creditPeriodDays,
    tdsCategoryKey: f.tdsCategory,
    notes: f.notes,
  };
}

/**
 * The party master (Phase 6). Parties are company-wide master data: anyone with view on the
 * module sees all of them. Bank accounts are a separate, sensitive module (BankAccountsService).
 */
@Injectable()
export class PartiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(): Promise<PartyDetail[]> {
    const [rows, groups] = await Promise.all([
      this.prisma.party.findMany({ include: PARTY_INCLUDE, orderBy: { tallyName: 'asc' } }),
      loadGroups(this.prisma),
    ]);
    return rows.map((r) => toPartyDetail(r, groups));
  }

  async get(id: string): Promise<PartyDetail> {
    const [row, groups] = await Promise.all([this.find(this.prisma, id), loadGroups(this.prisma)]);
    return toPartyDetail(row, groups);
  }

  /** Active, not merged parties with a role, for pickers (project client and later phases). */
  async options(role: 'creditor' | 'debtor'): Promise<PartyOption[]> {
    const rows = await this.prisma.party.findMany({
      where: {
        active: true,
        mergedIntoId: null,
        ...(role === 'debtor' ? { isDebtor: true } : { isCreditor: true }),
      },
      select: { id: true, tallyName: true, legalName: true, city: true, gstin: true },
      orderBy: { tallyName: 'asc' },
    });
    return rows;
  }

  private async find(db: Db, id: string, lock = false): Promise<PartyRow> {
    if (!UUID.test(id)) throw partyNotFound();
    if (lock) {
      const locked = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM parties WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked.length) throw partyNotFound();
    }
    const row = await db.party.findUnique({ where: { id }, include: PARTY_INCLUDE });
    if (!row) throw partyNotFound();
    return row;
  }

  private assertFresh(row: PartyRow, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        PARTY_ERROR_CODES.stale,
        'Someone else changed this party after you opened it. Reload to see their change, then try again.',
      );
    }
  }

  check(req: PartyCheckRequest): Promise<PartyDuplicate[]> {
    return findDuplicates(this.prisma, req, req.id);
  }

  async create(auth: Authenticated, input: CreatePartyRequest): Promise<PartyDetail> {
    const req = withGstinDefaults(input);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockGroup(tx, req.groupId);
        const groups = await loadGroups(tx);
        const group = checkGroup(groups, req.groupId, req);
        await checkTdsCategory(tx, req.tdsCategory);
        assertNoDuplicates(await findDuplicates(tx, req), req.acceptDuplicates ?? false);
        const { acceptDuplicates: _a, ...fields } = req;
        const row = await tx.party.create({
          data: {
            ...(partyData(fields) as Prisma.PartyUncheckedCreateInput),
            matchKeys: matchKeysOf(req.tallyName, req.legalName),
            createdById: auth.user.id,
          },
          include: PARTY_INCLUDE,
        });
        const detail = toPartyDetail(row, groups);
        await this.audit.record(
          {
            event: 'party.created',
            area: 'parties',
            summary: `Added party ${row.tallyName} under ${group.path}`,
            entityType: 'party',
            entityId: row.id,
            entityLabel: row.tallyName,
            details: {
              ...Object.fromEntries(AUDITED_FIELDS.map((f) => [f, detail[f]])),
              acceptedDuplicates: req.acceptDuplicates ?? false,
            },
          },
          tx,
        );
        return detail;
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) uniqueClash(e);
      if (isKnown(e, 'P2003')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.badGroup,
          'The group or TDS category was just changed by someone else. Reload and try again.',
        );
      }
      throw e;
    }
  }

  async update(auth: Authenticated, id: string, req: UpdatePartyRequest): Promise<PartyDetail> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await this.find(tx, id, true);
        this.assertFresh(row, req.expectedUpdatedAt);
        if (row.mergedIntoId) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.merged,
            `This party was merged into ${row.mergedInto?.tallyName ?? 'another party'} and cannot be changed.`,
          );
        }
        const groups = await loadGroups(tx);
        const before = toPartyDetail(row, groups);
        const { expectedUpdatedAt: _e, acceptDuplicates, active, inactiveReason, ...sent } = req;
        const fields = stripUndefined(sent);
        // The GSTIN fills an empty PAN and state, as on create.
        // A new GSTIN brings its own PAN and state unless they were sent too.
        const newGstin = fields.gstin !== undefined && fields.gstin !== before.gstin;
        const merged = withGstinDefaults({
          ...before,
          ...(newGstin && fields.gstin ? { pan: null, stateCode: null } : {}),
          ...fields,
        });
        if (merged.pan !== before.pan) fields.pan = merged.pan;
        if (merged.stateCode !== before.stateCode) fields.stateCode = merged.stateCode;
        if (merged.groupId !== before.groupId || (active === true && !before.active)) {
          await lockGroup(tx, merged.groupId);
        }
        const problems = partyProblems(merged);
        if (problems.length) throw validationFailed(problems.map((p) => `${p.path}: ${p.message}`));
        // Switching a party back on needs its group switched on too.
        checkGroup(
          groups,
          merged.groupId,
          merged,
          merged.groupId === before.groupId && !(active === true && !before.active),
        );
        await checkTdsCategory(tx, merged.tdsCategory, merged.tdsCategory === before.tdsCategory);
        if (IDENTITY_FIELDS.some((f) => fields[f] !== undefined && fields[f] !== before[f])) {
          // Only the changed fields can raise new soft matches; hard ones always count.
          const found = await findDuplicates(tx, merged, id);
          const changed = new Set(
            IDENTITY_FIELDS.filter((f) => fields[f] !== undefined && fields[f] !== before[f]),
          );
          const relevant = found.filter(
            (d) =>
              d.blocking ||
              d.reasons.some(
                (r) =>
                  (r === 'name' && (changed.has('tallyName') || changed.has('legalName'))) ||
                  (r !== 'name' &&
                    r !== 'tally_name' &&
                    changed.has(r as (typeof IDENTITY_FIELDS)[number])),
              ),
          );
          assertNoDuplicates(relevant, acceptDuplicates ?? false);
        }

        const nextActive = active ?? before.active;
        const nextReason = nextActive
          ? null
          : inactiveReason !== undefined
            ? inactiveReason
            : before.inactiveReason;
        const after: PartyDetail = {
          ...merged,
          active: nextActive,
          inactiveReason: nextReason,
          groupPath: groups.find((g) => g.id === merged.groupId)?.path ?? '',
        };
        const changes = diffFields(before, after, AUDITED_FIELDS);
        if (changes.length === 0) return before;
        const saved = await tx.party.update({
          where: { id },
          data: {
            ...partyData(fields),
            ...(fields.tallyName !== undefined || fields.legalName !== undefined
              ? { matchKeys: matchKeysOf(after.tallyName, after.legalName) }
              : {}),
            active: nextActive,
            inactiveReason: nextReason,
          },
          include: PARTY_INCLUDE,
        });
        const onOff = active !== undefined && active !== before.active;
        await this.audit.record(
          {
            event: 'party.updated',
            area: 'parties',
            summary: onOff
              ? `${active ? 'Switched on' : 'Switched off'} party ${saved.tallyName}`
              : `Changed party ${saved.tallyName}: ${changes.map((c) => c.field).join(', ')}`,
            entityType: 'party',
            entityId: id,
            entityLabel: saved.tallyName,
            changes,
            details: { acceptedDuplicates: acceptDuplicates ?? false, by: auth.user.username },
          },
          tx,
        );
        return toPartyDetail(saved, groups);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) uniqueClash(e);
      if (isKnown(e, 'P2003')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.badGroup,
          'The group or TDS category was just changed by someone else. Reload and try again.',
        );
      }
      throw e;
    }
  }

  /**
   * Only a party nothing points at: no project names it as client, nothing was merged into it,
   * and it has no bank accounts on record. Otherwise switch it off. Later phases' records point
   * at parties with RESTRICT, so the database refuses then too.
   */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await this.find(tx, id, true);
        const refused = (why: string) =>
          apiError(HttpStatus.CONFLICT, PARTY_ERROR_CODES.deleteRefused, why);
        if ((row._count?.clientProjects ?? 0) > 0) {
          throw refused(
            'A project names this party as its client, so it stays. Switch it off instead.',
          );
        }
        if ((row._count?.bankAccounts ?? 0) > 0) {
          throw refused(
            'This party has bank accounts on record, so it stays. Switch it off instead.',
          );
        }
        if (await tx.party.count({ where: { mergedIntoId: id } })) {
          throw refused('Other parties were merged into this one, so it stays.');
        }
        await tx.party.delete({ where: { id } });
        await this.audit.record(
          {
            event: 'party.deleted',
            area: 'parties',
            summary: `Deleted party ${row.tallyName}`,
            entityType: 'party',
            entityId: id,
            entityLabel: row.tallyName,
            details: { legalName: row.legalName, gstin: row.gstin, pan: row.pan },
          },
          tx,
        );
      });
    } catch (e) {
      if (isKnown(e, 'P2003') || isKnown(e, 'P2014')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.deleteRefused,
          'Records already point at this party, so it stays. Switch it off instead.',
        );
      }
      throw e;
    }
  }

  /**
   * Fold a duplicate (this party) into the one that stays. Everything that pointed at the
   * duplicate now points at the kept party; the duplicate is switched off for good and keeps a
   * pointer to the kept party, so its names still turn up in duplicate checks. The kept party
   * gains the duplicate's roles. Bank accounts stay with the duplicate (A92).
   */
  async merge(auth: Authenticated, id: string, req: MergePartyRequest): Promise<PartyDetail> {
    if (id === req.intoId) {
      throw apiError(
        HttpStatus.CONFLICT,
        PARTY_ERROR_CODES.mergeRefused,
        'Choose a different party to keep.',
      );
    }
    if (!UUID.test(id)) throw partyNotFound();
    return this.prisma.$transaction(async (tx) => {
      // Lock both rows in id order, so two merges of the same pair cannot deadlock.
      const ids = [id, req.intoId].sort();
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM parties WHERE id IN (${ids[0]}::uuid, ${ids[1]}::uuid) ORDER BY id FOR UPDATE`;
      if (!locked.some((l) => l.id === id)) throw partyNotFound();
      const source = await this.find(tx, id);
      this.assertFresh(source, req.expectedUpdatedAt);
      if (!locked.some((l) => l.id === req.intoId)) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.mergeRefused,
          'The party to keep is no longer there.',
        );
      }
      const target = await this.find(tx, req.intoId);
      const refuse = (why: string) =>
        apiError(HttpStatus.CONFLICT, PARTY_ERROR_CODES.mergeRefused, why);
      if (source.mergedIntoId) throw refuse('This party was already merged into another one.');
      if (target.mergedIntoId) {
        throw refuse(
          `${target.tallyName} was itself merged away. Merge into the party it went to.`,
        );
      }
      if (!target.active) throw refuse(`${target.tallyName} is switched off. Switch it on first.`);

      // Everything that points at a party moves to the kept one. Later phases add their tables.
      const projects = await tx.project.findMany({
        where: { clientPartyId: id },
        select: { id: true, code: true, name: true },
      });
      if (projects.length) {
        await tx.project.updateMany({
          where: { id: { in: projects.map((p) => p.id) } },
          data: { clientPartyId: req.intoId },
        });
      }
      for (const p of projects) {
        await this.audit.record(
          {
            event: 'project.updated',
            area: 'projects',
            summary: `Changed project ${p.code}: client ${source.tallyName} merged into ${target.tallyName}`,
            entityType: 'project',
            entityId: p.id,
            entityLabel: `${p.code} ${p.name}`,
            projectId: p.id,
            changes: [{ field: 'clientPartyName', from: source.tallyName, to: target.tallyName }],
            details: { partyMerge: true },
          },
          tx,
        );
      }
      // Project intakes (Phase 7) move too; converted ones stay correct as history of the client.
      const intakes = await tx.projectIntake.findMany({
        where: { clientPartyId: id },
        select: { id: true, number: true, title: true },
      });
      if (intakes.length) {
        await tx.projectIntake.updateMany({
          where: { clientPartyId: id },
          data: { clientPartyId: req.intoId },
        });
      }
      for (const i of intakes) {
        await this.audit.record(
          {
            event: 'intake.updated',
            area: 'documents',
            summary: `Changed intake ${i.number}: client ${source.tallyName} merged into ${target.tallyName}`,
            entityType: 'intake',
            entityId: i.id,
            entityLabel: `${i.number} ${i.title}`,
            changes: [{ field: 'clientPartyName', from: source.tallyName, to: target.tallyName }],
            details: { partyMerge: true },
          },
          tx,
        );
      }
      // RFQ invitations (Phase 11) move too, quotes and awards with them (they hang off the
      // invitation). One RFQ cannot invite both parties, so that refuses the merge.
      const invited = await tx.rfqVendor.findMany({
        where: { partyId: id },
        select: { id: true, rfqId: true, rfq: { select: { number: true } } },
      });
      if (invited.length) {
        const both = await tx.rfqVendor.findFirst({
          where: { partyId: req.intoId, rfqId: { in: invited.map((v) => v.rfqId) } },
          select: { rfq: { select: { number: true } } },
        });
        if (both) {
          throw refuse(
            `Both parties are invited to ${both.rfq.number ?? 'a draft RFQ'}. Take one of them off it first.`,
          );
        }
        await tx.rfqVendor.updateMany({ where: { partyId: id }, data: { partyId: req.intoId } });
        // Open RFQs changed, so anyone holding an older copy gets a stale-write conflict.
        await tx.rfq.updateMany({
          where: { id: { in: invited.map((v) => v.rfqId) }, status: { in: ['DRAFT', 'SENT'] } },
          data: { updatedAt: new Date() },
        });
        for (const v of invited) {
          await this.audit.record(
            {
              event: 'rfq.updated',
              area: 'rfqs',
              summary: `Changed ${v.rfq.number ?? 'a draft RFQ'}: vendor ${source.tallyName} merged into ${target.tallyName}`,
              entityType: 'rfq',
              entityId: v.rfqId,
              entityLabel: v.rfq.number ?? 'Draft RFQ',
              changes: [{ field: 'vendor', from: source.tallyName, to: target.tallyName }],
              details: { partyMerge: true },
            },
            tx,
          );
        }
      }
      // Purchase orders (Phase 12) move too, whatever their stage: the database allows a merge
      // to change only the vendor of a submitted or closed order (erp.party_merge).
      const orders = await tx.purchaseOrder.findMany({
        where: { vendorId: id },
        select: { id: true, number: true, revision: true, projectId: true },
      });
      if (orders.length) {
        await tx.$queryRaw`SELECT set_config('erp.party_merge', 'on', true)`;
        await tx.purchaseOrder.updateMany({
          where: { vendorId: id },
          data: { vendorId: req.intoId },
        });
        await tx.$queryRaw`SELECT set_config('erp.party_merge', 'off', true)`;
      }
      for (const o of orders) {
        const label =
          o.number === null
            ? 'a draft purchase order'
            : o.revision > 0
              ? `${o.number} Rev ${o.revision}`
              : o.number;
        await this.audit.record(
          {
            event: 'po.updated',
            area: 'purchase_orders',
            summary: `Changed ${label}: vendor ${source.tallyName} merged into ${target.tallyName}`,
            entityType: 'purchase_order',
            entityId: o.id,
            entityLabel: label,
            projectId: o.projectId,
            changes: [{ field: 'vendorName', from: source.tallyName, to: target.tallyName }],
            details: { partyMerge: true },
          },
          tx,
        );
      }
      // The duplicate's bank accounts are switched off, so nobody pays to them by mistake; they
      // stay on record for history (A92).
      const banks = await tx.partyBankAccount.updateMany({
        where: { partyId: id, active: true },
        data: { active: false, primary: false },
      });

      const groups = await loadGroups(tx);
      const targetBefore = toPartyDetail(target, groups);
      const isCreditor = target.isCreditor || source.isCreditor;
      const isDebtor = target.isDebtor || source.isDebtor;
      const savedTarget =
        isCreditor !== target.isCreditor || isDebtor !== target.isDebtor
          ? await tx.party.update({
              where: { id: req.intoId },
              data: { isCreditor, isDebtor },
              include: PARTY_INCLUDE,
            })
          : target;
      const now = this.clock.now();
      const savedSource = await tx.party.update({
        where: { id },
        data: {
          active: false,
          mergedIntoId: req.intoId,
          mergedAt: now,
          inactiveReason: `Merged into ${target.tallyName}: ${req.reason}`,
        },
        include: PARTY_INCLUDE,
      });
      await this.audit.record(
        {
          event: 'party.merged',
          area: 'parties',
          summary: `Merged party ${source.tallyName} into ${target.tallyName} (${req.reason})`,
          entityType: 'party',
          entityId: id,
          entityLabel: source.tallyName,
          changes: diffFields(targetBefore, toPartyDetail(savedTarget, groups), [
            'isCreditor',
            'isDebtor',
          ]),
          details: {
            keptPartyId: req.intoId,
            keptParty: target.tallyName,
            reason: req.reason,
            projectsMoved: projects.map((p) => p.code),
            intakesMoved: intakes.map((i) => i.number),
            bankAccountsSwitchedOff: banks.count,
            by: auth.user.username,
          },
        },
        tx,
      );
      return toPartyDetail(savedSource, groups);
    });
  }

  async recordExport(rows: number): Promise<void> {
    await this.audit.record({
      event: 'party.exported',
      area: 'parties',
      summary: `Exported ${rows} parties`,
      details: { rows },
    });
  }
}
