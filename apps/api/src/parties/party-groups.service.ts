import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreatePartyGroupRequest,
  PARTY_ERROR_CODES,
  PARTY_GROUP_MAX_DEPTH,
  type PartyGroup,
  type UpdatePartyGroupRequest,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { isKnown, stripUndefined, UUID } from '../common/db';
import { PrismaService } from '../prisma/prisma.service';
import { loadGroups } from './party-records';

function groupNotFound() {
  return apiError(HttpStatus.NOT_FOUND, PARTY_ERROR_CODES.groupNotFound, 'There is no such group.');
}

function nameTaken(name: string) {
  return apiError(
    HttpStatus.CONFLICT,
    PARTY_ERROR_CODES.groupNameTaken,
    `There is already a group called ${name}.`,
  );
}

/**
 * Tally-style party groups (Phase 6). The two primary groups come with the database and cannot
 * be renamed, switched off or removed; others nest under them up to four levels and never move
 * (delete and add again while empty).
 */
@Injectable()
export class PartyGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<PartyGroup[]> {
    return loadGroups(this.prisma);
  }

  async create(req: CreatePartyGroupRequest): Promise<PartyGroup> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM party_groups WHERE id = ${req.parentId}::uuid FOR SHARE`;
        const groups = await loadGroups(tx);
        const parent = groups.find((g) => g.id === req.parentId);
        if (!parent) throw groupNotFound();
        if (!parent.active) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.groupLocked,
            `${parent.path} is switched off. Switch it on first.`,
          );
        }
        if (parent.depth >= PARTY_GROUP_MAX_DEPTH) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.groupLocked,
            `Groups go at most ${PARTY_GROUP_MAX_DEPTH} levels deep.`,
          );
        }
        if (groups.some((g) => g.name.toLowerCase() === req.name.toLowerCase())) {
          throw nameTaken(req.name);
        }
        const row = await tx.partyGroup.create({
          data: { name: req.name, parentId: req.parentId },
        });
        const path = `${parent.path} / ${row.name}`;
        await this.audit.record(
          {
            event: 'partygroup.created',
            area: 'parties',
            summary: `Added party group ${path}`,
            entityType: 'party_group',
            entityId: row.id,
            entityLabel: path,
          },
          tx,
        );
        return {
          id: row.id,
          name: row.name,
          nature: parent.nature,
          parentId: parent.id,
          path,
          depth: parent.depth + 1,
          system: false,
          active: true,
          partyCount: 0,
        };
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) throw nameTaken(req.name);
      throw e;
    }
  }

  async update(id: string, req: UpdatePartyGroupRequest): Promise<PartyGroup> {
    if (!UUID.test(id)) throw groupNotFound();
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM party_groups WHERE id = ${id}::uuid FOR UPDATE`;
        const groups = await loadGroups(tx);
        const before = groups.find((g) => g.id === id);
        if (!before) throw groupNotFound();
        const after = { ...before, ...stripUndefined(req) };
        const changes = diffFields(before, after, ['name', 'active']);
        if (changes.length === 0) return before;
        if (before.system) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.groupLocked,
            `${before.name} is a Tally primary group; it cannot be renamed or switched off.`,
          );
        }
        if (
          req.name !== undefined &&
          groups.some((g) => g.id !== id && g.name.toLowerCase() === req.name!.toLowerCase())
        ) {
          throw nameTaken(req.name);
        }
        if (req.active === false && before.active) {
          const inUse =
            (await tx.party.count({ where: { groupId: id, active: true } })) +
            groups.filter((g) => g.parentId === id && g.active).length;
          if (inUse > 0) {
            throw apiError(
              HttpStatus.CONFLICT,
              PARTY_ERROR_CODES.groupInUse,
              'Active parties or groups sit under this group. Move or switch them off first.',
            );
          }
        }
        if (req.active === true && !before.active) {
          const parent = groups.find((g) => g.id === before.parentId);
          if (parent && !parent.active) {
            throw apiError(
              HttpStatus.CONFLICT,
              PARTY_ERROR_CODES.groupLocked,
              `${parent.path} is switched off. Switch it on first.`,
            );
          }
        }
        await tx.partyGroup.update({ where: { id }, data: { name: req.name, active: req.active } });
        const fresh = (await loadGroups(tx)).find((g) => g.id === id)!;
        await this.audit.record(
          {
            event: 'partygroup.updated',
            area: 'parties',
            summary: `Changed party group ${fresh.path}`,
            entityType: 'party_group',
            entityId: id,
            entityLabel: fresh.path,
            changes,
          },
          tx,
        );
        return fresh;
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) throw nameTaken(req.name ?? '');
      throw e;
    }
  }

  async remove(id: string): Promise<void> {
    if (!UUID.test(id)) throw groupNotFound();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM party_groups WHERE id = ${id}::uuid FOR UPDATE`;
        const groups = await loadGroups(tx);
        const group = groups.find((g) => g.id === id);
        if (!group) throw groupNotFound();
        if (group.system) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.groupLocked,
            `${group.name} is a Tally primary group; it cannot be removed.`,
          );
        }
        if (group.partyCount > 0 || groups.some((g) => g.parentId === id)) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.groupInUse,
            'Parties or groups sit under this group. Switch it off instead.',
          );
        }
        await tx.partyGroup.delete({ where: { id } });
        await this.audit.record(
          {
            event: 'partygroup.deleted',
            area: 'parties',
            summary: `Deleted party group ${group.path}`,
            entityType: 'party_group',
            entityId: id,
            entityLabel: group.path,
          },
          tx,
        );
      });
    } catch (e) {
      if (isKnown(e, 'P2003') || isKnown(e, 'P2014')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.groupInUse,
          'Parties or groups sit under this group. Switch it off instead.',
        );
      }
      throw e;
    }
  }
}
