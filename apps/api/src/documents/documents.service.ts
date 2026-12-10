import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AddVersionQuery,
  ALLOWED_FILE_TYPES,
  hasGrant,
  cleanFileName,
  DOCUMENT_ERROR_CODES,
  type DocumentDetail,
  type DocumentQuery,
  type DocumentSummary,
  type DocumentVersion,
  fileExtension,
  fileProblem,
  formatFileSize,
  titleFromFileName,
  type UpdateDocumentRequest,
  type UploadDocumentQuery,
} from '@erp/shared';
import { ProjectAccessService } from '../access/project-access.service';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { apiError } from '../common/api-error';
import { isKnown, type Tx, UUID } from '../common/db';
import {
  type Document as DocumentRow,
  type DocumentVersion as VersionRow,
  type Prisma,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentSettingsService } from './document-settings.service';
import { folderNotFound, FoldersService } from './folders.service';
import { DOCUMENT_STORAGE, type DocumentStorage, newStorageKey } from './storage';
import { FileScanner } from './file-scanner';

type Row = DocumentRow & { versions: VersionRow[] };

export function documentNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    DOCUMENT_ERROR_CODES.notFound,
    'There is no such document.',
  );
}

function toVersion(v: VersionRow): DocumentVersion {
  return {
    versionNo: v.versionNo,
    fileName: v.fileName,
    contentType: v.contentType,
    sizeBytes: v.sizeBytes,
    sha256: v.sha256,
    note: v.note,
    uploadedByName: v.uploadedByName,
    uploadedAt: v.uploadedAt.toISOString(),
  };
}

function toSummary(r: Row): DocumentSummary {
  const current = r.versions.find((v) => v.versionNo === r.versionCount) ?? r.versions[0];
  if (!current) throw new Error(`Document ${r.id} has no versions`);
  return {
    id: r.id,
    projectId: r.projectId,
    intakeId: r.intakeId,
    folderId: r.folderId,
    title: r.title,
    current: toVersion(current),
    versionCount: r.versionCount,
    deletedAt: r.deletedAt?.toISOString() ?? null,
    deletedByName: r.deletedByName,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const CURRENT_ONLY = { versions: { orderBy: { versionNo: 'desc' }, take: 1 } } as const;

/** A file as the upload route received it. */
export interface IncomingFile {
  data: Buffer;
}

/**
 * Project documents and intake papers (Phase 7): upload, new versions, rename and move, delete
 * (marks only) and restore, download. Bytes go to the storage first; if the database save then
 * fails, the stored bytes are removed again (best effort).
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly folders: FoldersService,
    private readonly settings: DocumentSettingsService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    private readonly scanner: FileScanner,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The document if this user may see it (project assignment), else 404. */
  private async visible(db: Tx | PrismaService, auth: Authenticated, id: string): Promise<Row> {
    if (!UUID.test(id)) throw documentNotFound();
    const row = await db.document.findUnique({
      where: { id },
      include: { versions: { orderBy: { versionNo: 'desc' } } },
    });
    if (!row) throw documentNotFound();
    if (row.projectId && !(await this.access.canSee(auth, row.projectId))) {
      throw documentNotFound();
    }
    return row;
  }

  /**
   * Locks the file for a change. An intake paper also holds its intake still (as uploads do),
   * and once the intake is a project its papers are found only in the project's folders.
   */
  private async lockDoc(tx: Tx, auth: Authenticated, id: string): Promise<Row> {
    const seen = await this.visible(tx, auth, id);
    // The intake before the file: the same order as converting an intake, which moves papers.
    if (seen.intakeId) {
      const [intake] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM project_intakes WHERE id = ${seen.intakeId}::uuid FOR SHARE`;
      if (!intake || intake.status === 'CONVERTED') throw documentNotFound();
    }
    await tx.$queryRaw`SELECT id FROM documents WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await this.visible(tx, auth, id);
    if (row.intakeId !== seen.intakeId) throw documentNotFound();
    return row;
  }

  private assertFresh(row: DocumentRow, expectedUpdatedAt: string): void {
    if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw apiError(
        HttpStatus.CONFLICT,
        DOCUMENT_ERROR_CODES.stale,
        'Someone else changed this document after you opened it. Reload and try again.',
      );
    }
  }

  private assertLive(row: DocumentRow): void {
    if (row.deletedAt) {
      throw apiError(
        HttpStatus.CONFLICT,
        DOCUMENT_ERROR_CODES.deleted,
        'This document was deleted. Restore it first.',
      );
    }
  }

  /** Checks the file and works out its stored name, type and fingerprint. */
  private async inspect(fileName: string, file: IncomingFile) {
    const name = cleanFileName(fileName);
    const max = await this.settings.maxFileBytes();
    const problem = fileProblem(name, file.data.length, max, file.data.subarray(0, 16));
    if (problem) {
      const tooBig = file.data.length > max;
      throw apiError(
        tooBig ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST,
        tooBig ? DOCUMENT_ERROR_CODES.fileTooBig : DOCUMENT_ERROR_CODES.fileRefused,
        problem,
      );
    }
    const ext = fileExtension(name) as keyof typeof ALLOWED_FILE_TYPES;
    return {
      fileName: name,
      contentType: ALLOWED_FILE_TYPES[ext].contentType,
      sizeBytes: file.data.length,
      sha256: createHash('sha256').update(file.data).digest('hex'),
    };
  }

  /** Stores the bytes, runs the save, and removes the bytes again if the save fails. */
  private async withStoredFile<T>(
    file: IncomingFile,
    save: (key: string) => Promise<T>,
  ): Promise<T> {
    const key = newStorageKey(this.clock.now());
    try {
      await this.scanner.scan(file.data);
      await this.storage.put(key, file.data);
    } catch (e) {
      this.logger.error(`Could not store a document: ${(e as Error).message}`);
      throw apiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        DOCUMENT_ERROR_CODES.storageFailed,
        'The file could not be stored just now. Try again in a moment.',
      );
    }
    try {
      return await save(key);
    } catch (e) {
      await this.storage.remove(key).catch(() => undefined);
      throw e;
    }
  }

  /** Other live files with exactly the same contents in the same project or intake. */
  private async sameContent(
    db: Tx | PrismaService,
    row: { id: string; projectId: string | null; intakeId: string | null },
    sha256: string,
  ): Promise<{ id: string; title: string }[]> {
    const others = await db.document.findMany({
      where: {
        id: { not: row.id },
        deletedAt: null,
        ...(row.projectId ? { projectId: row.projectId } : { intakeId: row.intakeId }),
        versions: { some: { sha256 } },
      },
      select: { id: true, title: true },
      take: 5,
    });
    return others;
  }

  /** Where a new file goes, checked: a folder in a visible project, or an open intake. */
  private async target(
    tx: Tx,
    auth: Authenticated,
    q: UploadDocumentQuery,
  ): Promise<{
    projectId: string | null;
    folderId: string | null;
    intakeId: string | null;
    label: string;
  }> {
    if (q.intakeId) {
      // Lock first: a conversion running at the same time waits, or this sees it finished.
      await tx.$queryRaw`SELECT id FROM project_intakes WHERE id = ${q.intakeId}::uuid FOR SHARE`;
      const intake = await tx.projectIntake.findUnique({ where: { id: q.intakeId } });
      if (!intake) {
        throw apiError(HttpStatus.NOT_FOUND, 'INTAKE_NOT_FOUND', 'There is no such intake.');
      }
      if (intake.status === 'CONVERTED') {
        throw apiError(
          HttpStatus.CONFLICT,
          'INTAKE_LOCKED',
          'This intake is already a project: add papers to the project’s folders instead.',
        );
      }
      return {
        projectId: null,
        folderId: null,
        intakeId: intake.id,
        label: `intake ${intake.number}`,
      };
    }
    const project = await this.access.assertVisible(auth, q.projectId!);
    const folder = await this.folders.folderOf(tx, auth, q.folderId!);
    if (folder.projectId !== project.id) throw folderNotFound();
    return {
      projectId: project.id,
      folderId: folder.id,
      intakeId: null,
      label: `project ${project.code}`,
    };
  }

  /** The most an upload may be: the company setting, never above the server ceiling. */
  maxFileBytes(): Promise<number> {
    return this.settings.maxFileBytes();
  }

  /**
   * `receive` reads the bytes; it is called only once the target is known to exist and be
   * visible, so nothing is read or stored for a request that would be refused anyway.
   */
  async upload(
    auth: Authenticated,
    q: UploadDocumentQuery,
    receive: () => Promise<IncomingFile>,
  ): Promise<DocumentSummary> {
    await this.prisma.$transaction((tx) => this.target(tx, auth, q));
    const file = await receive();
    const info = await this.inspect(q.fileName, file);
    return this.withStoredFile(file, async (key) => {
      try {
        return await this.saveUpload(auth, q, info, key);
      } catch (e) {
        // The folder was deleted while the file was on its way.
        if (isKnown(e, 'P2003')) throw folderNotFound();
        throw e;
      }
    });
  }

  private saveUpload(
    auth: Authenticated,
    q: UploadDocumentQuery,
    info: Awaited<ReturnType<DocumentsService['inspect']>>,
    key: string,
  ): Promise<DocumentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const where = await this.target(tx, auth, q);
      const title = (q.title?.trim() || titleFromFileName(info.fileName)).slice(0, 160);
      const row = await tx.document.create({
        data: {
          projectId: where.projectId,
          folderId: where.folderId,
          intakeId: where.intakeId,
          title,
          versionCount: 1,
          createdById: auth.user.id,
          versions: {
            create: {
              versionNo: 1,
              ...info,
              storageKey: key,
              note: q.note || null,
              uploadedById: auth.user.id,
              uploadedByName: auth.user.displayName,
            },
          },
        },
        include: CURRENT_ONLY,
      });
      await this.audit.record(
        {
          event: 'document.uploaded',
          area: 'documents',
          summary: `Uploaded ${info.fileName} (${formatFileSize(info.sizeBytes)}) to ${where.label}`,
          entityType: 'document',
          entityId: row.id,
          entityLabel: title,
          ...(where.projectId ? { projectId: where.projectId } : {}),
          details: {
            fileName: info.fileName,
            sizeBytes: info.sizeBytes,
            sha256: info.sha256,
            folderId: where.folderId,
            intakeId: where.intakeId,
          },
        },
        tx,
      );
      return { ...toSummary(row), sameContentAs: await this.sameContent(tx, row, info.sha256) };
    });
  }

  async addVersion(
    auth: Authenticated,
    id: string,
    q: AddVersionQuery,
    receive: () => Promise<IncomingFile>,
  ): Promise<DocumentSummary> {
    // Cheap checks first (visible, not deleted, not stale); repeated under the lock below.
    await this.prisma.$transaction(async (tx) => {
      const row = await this.visible(tx, auth, id);
      this.assertLive(row);
      this.assertFresh(row, q.expectedUpdatedAt);
    });
    const file = await receive();
    const info = await this.inspect(q.fileName, file);
    return this.withStoredFile(file, (key) =>
      this.prisma.$transaction(async (tx) => {
        const row = await this.lockDoc(tx, auth, id);
        this.assertLive(row);
        this.assertFresh(row, q.expectedUpdatedAt);
        if (row.intakeId) {
          const intake = await tx.projectIntake.findUniqueOrThrow({ where: { id: row.intakeId } });
          if (intake.status === 'CONVERTED') throw documentNotFound();
        }
        const versionNo = row.versionCount + 1;
        await tx.documentVersion.create({
          data: {
            documentId: id,
            versionNo,
            ...info,
            storageKey: key,
            note: q.note || null,
            uploadedById: auth.user.id,
            uploadedByName: auth.user.displayName,
          },
        });
        const saved = await tx.document.update({
          where: { id },
          data: { versionCount: versionNo },
          include: CURRENT_ONLY,
        });
        await this.audit.record(
          {
            event: 'document.version_added',
            area: 'documents',
            summary: `Added version ${versionNo} of ${row.title}: ${info.fileName} (${formatFileSize(info.sizeBytes)})`,
            entityType: 'document',
            entityId: id,
            entityLabel: row.title,
            ...(row.projectId ? { projectId: row.projectId } : {}),
            details: {
              versionNo,
              fileName: info.fileName,
              sizeBytes: info.sizeBytes,
              sha256: info.sha256,
            },
          },
          tx,
        );
        return {
          ...toSummary(saved),
          sameContentAs: await this.sameContent(tx, saved, info.sha256),
        };
      }),
    );
  }

  async list(auth: Authenticated, q: DocumentQuery): Promise<DocumentSummary[]> {
    if (q.deleted === 'true' && !hasGrant(auth.role.grants, 'documents', 'delete')) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Only someone who may delete files can see deleted files.',
      );
    }
    const where: Prisma.DocumentWhereInput = {
      deletedAt: q.deleted === 'true' ? { not: null } : null,
    };
    if (q.projectId) {
      await this.access.assertVisible(auth, q.projectId);
      where.projectId = q.projectId;
      if (q.folderId) where.folderId = q.folderId;
    } else {
      const intake = await this.prisma.projectIntake.findUnique({ where: { id: q.intakeId! } });
      if (!intake) {
        throw apiError(HttpStatus.NOT_FOUND, 'INTAKE_NOT_FOUND', 'There is no such intake.');
      }
      where.intakeId = q.intakeId;
    }
    if (q.q) {
      where.OR = [
        { title: { contains: q.q, mode: 'insensitive' } },
        { versions: { some: { fileName: { contains: q.q, mode: 'insensitive' } } } },
      ];
    }
    const rows = await this.prisma.document.findMany({
      where,
      include: CURRENT_ONLY,
      orderBy: [{ title: 'asc' }, { createdAt: 'asc' }],
      take: 2000,
    });
    return rows.map(toSummary);
  }

  async get(auth: Authenticated, id: string): Promise<DocumentDetail> {
    const row = await this.visible(this.prisma, auth, id);
    return { ...toSummary(row), versions: row.versions.map(toVersion) };
  }

  /** The bytes of one version (the newest by default). A deleted document must be restored first. */
  async download(
    auth: Authenticated,
    id: string,
    versionNo?: number,
  ): Promise<{ data: Buffer; fileName: string; contentType: string }> {
    const row = await this.visible(this.prisma, auth, id);
    this.assertLive(row);
    const version = row.versions.find((v) => v.versionNo === (versionNo ?? row.versionCount));
    if (!version) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        DOCUMENT_ERROR_CODES.notFound,
        'There is no such version.',
      );
    }
    let data: Buffer;
    try {
      data = await this.storage.get(version.storageKey);
    } catch (e) {
      this.logger.error(
        `Stored file missing for document ${id} v${version.versionNo}: ${(e as Error).message}`,
      );
      throw apiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        DOCUMENT_ERROR_CODES.storageFailed,
        'The file could not be read from storage. Tell the Admin.',
      );
    }
    return { data, fileName: version.fileName, contentType: version.contentType };
  }

  async update(
    auth: Authenticated,
    id: string,
    req: UpdateDocumentRequest,
  ): Promise<DocumentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDoc(tx, auth, id);
      this.assertLive(row);
      this.assertFresh(row, req.expectedUpdatedAt);
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      let folderId = row.folderId;
      if (req.folderId !== undefined && req.folderId !== row.folderId) {
        if (!row.projectId) {
          throw apiError(
            HttpStatus.CONFLICT,
            DOCUMENT_ERROR_CODES.folderMoveRefused,
            'Intake papers move into the project’s folders when the intake becomes a project.',
          );
        }
        // Holds the folder tree still, so the folder cannot be deleted while the file moves in.
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${row.projectId}::uuid FOR SHARE`;
        const folder = await this.folders.folderOf(tx, auth, req.folderId);
        if (folder.projectId !== row.projectId) throw folderNotFound();
        const from = row.folderId
          ? (await tx.documentFolder.findUnique({ where: { id: row.folderId } }))?.name
          : null;
        changes.push({ field: 'folder', from, to: folder.name });
        folderId = folder.id;
      }
      const title = req.title ?? row.title;
      if (title !== row.title) changes.push({ field: 'title', from: row.title, to: title });
      if (changes.length === 0) return toSummary(row);
      const saved = await tx.document.update({
        where: { id },
        data: { title, folderId },
        include: CURRENT_ONLY,
      });
      await this.audit.record(
        {
          event: 'document.updated',
          area: 'documents',
          summary: `Changed document ${row.title}: ${changes.map((c) => c.field).join(', ')}`,
          entityType: 'document',
          entityId: id,
          entityLabel: title,
          ...(row.projectId ? { projectId: row.projectId } : {}),
          changes,
        },
        tx,
      );
      return toSummary(saved);
    });
  }

  /** Marks the document deleted; its versions stay and it can be restored. */
  async remove(auth: Authenticated, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockDoc(tx, auth, id);
      if (row.deletedAt) return;
      await tx.document.update({
        where: { id },
        data: {
          deletedAt: this.clock.now(),
          deletedById: auth.user.id,
          deletedByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'document.deleted',
          area: 'documents',
          summary: `Deleted document ${row.title}`,
          entityType: 'document',
          entityId: id,
          entityLabel: row.title,
          ...(row.projectId ? { projectId: row.projectId } : {}),
          details: { versions: row.versionCount },
        },
        tx,
      );
    });
  }

  async restore(auth: Authenticated, id: string): Promise<DocumentSummary> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockDoc(tx, auth, id);
      if (!row.deletedAt) return toSummary(row);
      const saved = await tx.document.update({
        where: { id },
        data: { deletedAt: null, deletedById: null, deletedByName: null },
        include: CURRENT_ONLY,
      });
      await this.audit.record(
        {
          event: 'document.restored',
          area: 'documents',
          summary: `Restored document ${row.title}`,
          entityType: 'document',
          entityId: id,
          entityLabel: row.title,
          ...(row.projectId ? { projectId: row.projectId } : {}),
        },
        tx,
      );
      return toSummary(saved);
    });
  }
}
