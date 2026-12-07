import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_MAX_FILE_MB,
  DEFAULT_PROJECT_FOLDERS,
  type DocumentLimits,
  type DocumentSettings,
  type DocumentSettingsView,
  ALLOWED_EXTENSIONS,
  INTAKE_FOLDER_NAME,
} from '@erp/shared';
import { HttpStatus } from '@nestjs/common';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { apiError } from '../common/api-error';
import { type Tx } from '../common/db';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

const MB = 1024 * 1024;

/** The settings row, or the starting values when it is missing (the migration inserts it). */
async function settingsRow(db: Tx | PrismaService): Promise<DocumentSettings> {
  const row = await db.documentSettings.findUnique({ where: { id: 1 } });
  return {
    defaultFolders: row?.defaultFolders ?? [...DEFAULT_PROJECT_FOLDERS],
    maxFileMb: row?.maxFileMb ?? DEFAULT_MAX_FILE_MB,
  };
}

/**
 * Gives a new project its folders from the company's default list. Called inside the
 * transaction that creates the project (project master or intake conversion).
 */
export async function createDefaultFolders(tx: Tx, projectId: string): Promise<void> {
  const { defaultFolders } = await settingsRow(tx);
  if (defaultFolders.length === 0) return;
  await tx.documentFolder.createMany({
    data: defaultFolders.map((name) => ({ projectId, name })),
    skipDuplicates: true,
  });
}

/** The top folder an intake's papers move into (made when the default list leaves it out). */
export async function intakeFolderFor(tx: Tx, projectId: string): Promise<string> {
  const found = await tx.documentFolder.findFirst({
    where: { projectId, parentId: null, name: { equals: INTAKE_FOLDER_NAME, mode: 'insensitive' } },
    select: { id: true },
  });
  if (found) return found.id;
  const made = await tx.documentFolder.create({
    data: { projectId, name: INTAKE_FOLDER_NAME },
    select: { id: true },
  });
  return made.id;
}

/** Admin > Settings > Documents, and the upload limit everyone's screens need. */
@Injectable()
export class DocumentSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The largest file one upload may carry, in bytes (setting, capped by the server). */
  async maxFileBytes(): Promise<number> {
    const { maxFileMb } = await settingsRow(this.prisma);
    return Math.min(maxFileMb, this.env.DOCUMENT_MAX_UPLOAD_MB) * MB;
  }

  async limits(): Promise<DocumentLimits> {
    return { maxFileBytes: await this.maxFileBytes(), extensions: [...ALLOWED_EXTENSIONS] };
  }

  async view(): Promise<DocumentSettingsView> {
    const row = await this.prisma.documentSettings.findUnique({ where: { id: 1 } });
    const s = await settingsRow(this.prisma);
    return {
      ...s,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedByName ?? null,
      serverMaxFileMb: this.env.DOCUMENT_MAX_UPLOAD_MB,
    };
  }

  async update(actor: Authenticated, input: DocumentSettings): Promise<DocumentSettingsView> {
    if (input.maxFileMb > this.env.DOCUMENT_MAX_UPLOAD_MB) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are missing or invalid.',
        [`maxFileMb: This server takes at most ${this.env.DOCUMENT_MAX_UPLOAD_MB} MB per file.`],
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM document_settings WHERE id = 1 FOR UPDATE`;
      const before = await settingsRow(tx);
      const data = {
        defaultFolders: input.defaultFolders,
        maxFileMb: input.maxFileMb,
        updatedById: actor.user.id,
        updatedByName: actor.user.displayName,
      };
      await tx.documentSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...data },
        update: data,
      });
      const changes = diffFields<DocumentSettings>(before, input, ['defaultFolders', 'maxFileMb']);
      if (changes.length) {
        await this.audit.record(
          {
            event: 'settings.documents_updated',
            area: 'settings',
            entityType: 'document_settings',
            entityId: '1',
            entityLabel: 'Document settings',
            summary: `Changed the document settings: ${changes.map((c) => c.field).join(', ')}`,
            changes,
          },
          tx,
        );
      }
    });
    return this.view();
  }
}
