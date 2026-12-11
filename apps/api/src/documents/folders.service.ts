import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateFolderRequest,
  DOCUMENT_ERROR_CODES,
  type DocumentFolder,
  FOLDER_MAX_DEPTH,
  type UpdateFolderRequest,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import { type DocumentFolder as FolderRow } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export function folderNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    DOCUMENT_ERROR_CODES.folderNotFound,
    'There is no such folder.',
  );
}

function nameTaken(name: string) {
  return apiError(
    HttpStatus.CONFLICT,
    DOCUMENT_ERROR_CODES.folderNameTaken,
    `There is already a folder called "${name}" here.`,
  );
}

/** Depth of a folder (top = 1) from the project's folder list. */
function depthOf(id: string | null, byId: Map<string, { parentId: string | null }>): number {
  let depth = 0;
  let at = id;
  while (at && depth < 50) {
    depth += 1;
    at = byId.get(at)?.parentId ?? null;
  }
  return depth;
}

/** Deepest level below a folder (the folder itself = 0). */
function heightOf(id: string, rows: readonly { id: string; parentId: string | null }[]): number {
  const kids = rows.filter((r) => r.parentId === id);
  return kids.length ? 1 + Math.max(...kids.map((k) => heightOf(k.id, rows))) : 0;
}

/**
 * A project's folder tree (Phase 7). Visibility follows project assignment: a project outside
 * someone's assignment answers 404, like one that does not exist.
 */
@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: Authenticated, projectId: string): Promise<DocumentFolder[]> {
    await this.access.assertVisible(auth, projectId);
    const rows = await this.prisma.documentFolder.findMany({
      where: { projectId },
      include: { _count: { select: { documents: { where: { deletedAt: null } } } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      parentId: r.parentId,
      name: r.name,
      documentCount: r._count.documents,
    }));
  }

  /** A folder in a project this user may see, else 404. Locks the project's folders (tx). */
  async folderOf(tx: Tx, auth: Authenticated, folderId: string): Promise<FolderRow> {
    if (!UUID.test(folderId)) throw folderNotFound();
    const row = await tx.documentFolder.findUnique({ where: { id: folderId } });
    if (!row || !(await this.access.canSee(auth, row.projectId))) throw folderNotFound();
    return row;
  }

  /** Serialises folder-tree changes per project, so depth and cycle checks stay true. */
  private async lockTree(tx: Tx, projectId: string): Promise<FolderRow[]> {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    return tx.documentFolder.findMany({ where: { projectId } });
  }

  /**
   * Q15 (owner, 11-12-2026): where phone photos go. The project's own photo folder when there is
   * one (a top-level folder whose name mentions photos, images or site records), else a new
   * top-level "Site Photos" folder. Callers hold site_photos create, not documents create.
   */
  async sitePhotoFolder(auth: Authenticated, projectId: string): Promise<string> {
    await this.access.assertVisible(auth, projectId);
    const rows = await this.prisma.documentFolder.findMany({
      where: { projectId },
      orderBy: { name: 'asc' },
    });
    const found = rows.find((r) => r.parentId === null && /photo|image|site record/i.test(r.name));
    if (found) return found.id;
    try {
      return (await this.create(auth, { projectId, name: 'Site Photos' })).id;
    } catch (e) {
      // Made by another upload at the same moment.
      const again = await this.prisma.documentFolder.findFirst({
        where: { projectId, parentId: null, name: { equals: 'Site Photos', mode: 'insensitive' } },
      });
      if (again) return again.id;
      throw e;
    }
  }

  async create(auth: Authenticated, req: CreateFolderRequest): Promise<DocumentFolder> {
    const project = await this.access.assertVisible(auth, req.projectId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await this.lockTree(tx, req.projectId);
        const byId = new Map(rows.map((r) => [r.id, r]));
        const parentId = req.parentId ?? null;
        if (parentId && !byId.has(parentId)) throw folderNotFound();
        if (depthOf(parentId, byId) + 1 > FOLDER_MAX_DEPTH) {
          throw apiError(
            HttpStatus.CONFLICT,
            DOCUMENT_ERROR_CODES.folderTooDeep,
            `Folders go at most ${FOLDER_MAX_DEPTH} levels deep.`,
          );
        }
        if (
          rows.some(
            (r) => r.parentId === parentId && r.name.toLowerCase() === req.name.toLowerCase(),
          )
        ) {
          throw nameTaken(req.name);
        }
        const row = await tx.documentFolder.create({
          data: { projectId: req.projectId, parentId, name: req.name },
        });
        const path = this.path(row.id, new Map([...byId, [row.id, row]]));
        await this.audit.record(
          {
            event: 'documentfolder.created',
            area: 'documents',
            summary: `Added folder ${path} to project ${project.code}`,
            entityType: 'document_folder',
            entityId: row.id,
            entityLabel: `${project.code} / ${path}`,
            projectId: req.projectId,
          },
          tx,
        );
        return { id: row.id, projectId: row.projectId, parentId, name: row.name, documentCount: 0 };
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) throw nameTaken(req.name);
      throw e;
    }
  }

  private path(id: string, byId: Map<string, { name: string; parentId: string | null }>): string {
    const parts: string[] = [];
    let at: string | null = id;
    while (at && parts.length < 50) {
      const f = byId.get(at);
      if (!f) break;
      parts.unshift(f.name);
      at = f.parentId;
    }
    return parts.join(' / ');
  }

  async update(auth: Authenticated, id: string, req: UpdateFolderRequest): Promise<DocumentFolder> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await this.folderOf(tx, auth, id);
        const rows = await this.lockTree(tx, row.projectId);
        const byId = new Map(rows.map((r) => [r.id, r]));
        const name = req.name ?? row.name;
        const parentId = req.parentId === undefined ? row.parentId : req.parentId;
        if (parentId !== row.parentId) {
          if (parentId && !byId.has(parentId)) throw folderNotFound();
          // Not under itself or one of its own subfolders.
          let at: string | null = parentId;
          while (at) {
            if (at === id) {
              throw apiError(
                HttpStatus.CONFLICT,
                DOCUMENT_ERROR_CODES.folderMoveRefused,
                'A folder cannot go inside itself or one of its own subfolders.',
              );
            }
            at = byId.get(at)?.parentId ?? null;
          }
          if (depthOf(parentId, byId) + 1 + heightOf(id, rows) > FOLDER_MAX_DEPTH) {
            throw apiError(
              HttpStatus.CONFLICT,
              DOCUMENT_ERROR_CODES.folderTooDeep,
              `Folders go at most ${FOLDER_MAX_DEPTH} levels deep.`,
            );
          }
        }
        if (
          rows.some(
            (r) =>
              r.id !== id && r.parentId === parentId && r.name.toLowerCase() === name.toLowerCase(),
          )
        ) {
          throw nameTaken(name);
        }
        const beforePath = this.path(id, byId);
        if (name === row.name && parentId === row.parentId) {
          return this.view(tx, id);
        }
        const saved = await tx.documentFolder.update({ where: { id }, data: { name, parentId } });
        byId.set(id, saved);
        const afterPath = this.path(id, byId);
        const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
        await this.audit.record(
          {
            event: 'documentfolder.updated',
            area: 'documents',
            summary: `Folder ${beforePath} of project ${project.code} is now ${afterPath}`,
            entityType: 'document_folder',
            entityId: id,
            entityLabel: `${project.code} / ${afterPath}`,
            projectId: row.projectId,
            changes: [{ field: 'path', from: beforePath, to: afterPath }],
          },
          tx,
        );
        return this.view(tx, id);
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) throw nameTaken(req.name ?? '');
      throw e;
    }
  }

  private async view(tx: Tx, id: string): Promise<DocumentFolder> {
    const r = await tx.documentFolder.findUniqueOrThrow({
      where: { id },
      include: { _count: { select: { documents: { where: { deletedAt: null } } } } },
    });
    return {
      id: r.id,
      projectId: r.projectId,
      parentId: r.parentId,
      name: r.name,
      documentCount: r._count.documents,
    };
  }

  /** Only an empty folder: no subfolders and no files, not even deleted ones. */
  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.folderOf(tx, auth, id);
      const rows = await this.lockTree(tx, row.projectId);
      const byId = new Map(rows.map((r) => [r.id, r]));
      if (rows.some((r) => r.parentId === id)) {
        throw apiError(
          HttpStatus.CONFLICT,
          DOCUMENT_ERROR_CODES.folderNotEmpty,
          'This folder has folders inside it. Move or delete them first.',
        );
      }
      const files = await tx.document.count({ where: { folderId: id } });
      if (files > 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          DOCUMENT_ERROR_CODES.folderNotEmpty,
          'This folder has files in it (deleted files count too, so they can be restored). Move them to another folder first.',
        );
      }
      const path = this.path(id, byId);
      await tx.documentFolder.delete({ where: { id } });
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
      await this.audit.record(
        {
          event: 'documentfolder.deleted',
          area: 'documents',
          summary: `Deleted folder ${path} of project ${project.code}`,
          entityType: 'document_folder',
          entityId: id,
          entityLabel: `${project.code} / ${path}`,
          projectId: row.projectId,
        },
        tx,
      );
    });
  }
}
