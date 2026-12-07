import {
  ALLOWED_EXTENSIONS,
  DEFAULT_MAX_FILE_MB,
  DEFAULT_PROJECT_FOLDERS,
  DOCUMENT_ERROR_CODES,
  FOLDER_MAX_DEPTH,
  BOQ_ERROR_CODES,
  type BoqCheckedRow,
  type BoqDetail,
  type BoqImportRequest,
  type BoqImportResult,
  type BoqItemView,
  type BoqSummary,
  type CreateFolderRequest,
  type DocumentDetail,
  type DocumentFolder,
  type DocumentLimits,
  type DocumentSettings,
  type DocumentSettingsView,
  type DocumentSummary,
  type DocumentVersion,
  type Paise,
  type UpdateBoqItemRequest,
  type UpdateBoqRequest,
  type UpdateDocumentRequest,
  type UpdateFolderRequest,
  ALLOWED_FILE_TYPES,
  boqLineAmount,
  checkBoqRows,
  cleanFileName,
  fileExtension,
  fileProblem,
  fromPaiseString,
  headingLevel,
  parseQuantity,
  parseRupees,
  sum,
  titleFromFileName,
  toPaiseString,
} from '@erp/shared';
import { DEMO_BOQ_LINES } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import {
  type BoqClient,
  type DocumentsClient,
  type UploadTarget,
  setBoqClient,
  setDocumentsClient,
} from '@/data/documents';
import { P_ACTIVE, fakeProjectMaster } from './fake-project-master';

const err = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-11-05T10:00:00.000Z') + ++tick * 1000).toISOString();

/** A small, stable hash of some bytes (enough to tell whether two files are the same). */
function hashBytes(bytes: Uint8Array): string {
  let h = 2166136261;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0;
  return `${bytes.length}-${h.toString(16)}`;
}

const readBytes = async (file: File): Promise<Uint8Array> =>
  new Uint8Array(await file.arrayBuffer());

const USER_NAME = 'Test User';

// ---------------------------------------------------------------------------------------------
// Documents

interface FolderRow {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
}

interface DocRow {
  id: string;
  projectId: string | null;
  intakeId: string | null;
  folderId: string | null;
  title: string;
  versions: DocumentVersion[];
  deletedAt: string | null;
  deletedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export class FakeDocuments implements DocumentsClient {
  folders: FolderRow[] = [];
  docs: DocRow[] = [];
  maxFileMb: number = DEFAULT_MAX_FILE_MB;
  defaultFolders: string[] = [...DEFAULT_PROJECT_FOLDERS];
  private seeded = new Set<string>();
  private seq = 0;

  private id(prefix: string) {
    return `${prefix}-${++this.seq}`;
  }

  private seed(projectId: string) {
    if (this.seeded.has(projectId)) return;
    this.seeded.add(projectId);
    for (const name of this.defaultFolders) {
      this.folders.push({ id: this.id('fld'), projectId, parentId: null, name });
    }
  }

  folderByName(projectId: string, name: string): FolderRow {
    this.seed(projectId);
    const f = this.folders.find((x) => x.projectId === projectId && x.name === name);
    if (!f) throw new Error(`No folder ${name}`);
    return f;
  }

  private folder(id: string): FolderRow {
    const f = this.folders.find((x) => x.id === id);
    if (!f) throw err(404, DOCUMENT_ERROR_CODES.folderNotFound, 'That folder was not found.');
    return f;
  }
  private doc(id: string): DocRow {
    const d = this.docs.find((x) => x.id === id);
    if (!d) throw err(404, DOCUMENT_ERROR_CODES.notFound, 'That file was not found.');
    return d;
  }

  private depthOf(id: string | null): number {
    let depth = 0;
    let cur = id;
    while (cur) {
      depth += 1;
      cur = this.folder(cur).parentId;
    }
    return depth;
  }
  private subtreeHeight(id: string): number {
    const kids = this.folders.filter((f) => f.parentId === id);
    return 1 + Math.max(0, ...kids.map((k) => this.subtreeHeight(k.id)));
  }
  private isInside(id: string, ancestorId: string): boolean {
    let cur: string | null = id;
    while (cur) {
      if (cur === ancestorId) return true;
      cur = this.folder(cur).parentId;
    }
    return false;
  }
  private nameTaken(projectId: string, parentId: string | null, name: string, exceptId?: string) {
    return this.folders.some(
      (f) =>
        f.projectId === projectId &&
        f.parentId === parentId &&
        f.id !== exceptId &&
        f.name.toLowerCase() === name.toLowerCase(),
    );
  }

  private summary(d: DocRow): DocumentSummary {
    const current = d.versions[d.versions.length - 1]!;
    const same = d.deletedAt
      ? []
      : this.docs
          .filter(
            (o) =>
              o.id !== d.id &&
              !o.deletedAt &&
              o.projectId === d.projectId &&
              o.intakeId === d.intakeId &&
              o.versions[o.versions.length - 1]!.sha256 === current.sha256,
          )
          .map((o) => ({ id: o.id, title: o.title }));
    return {
      id: d.id,
      projectId: d.projectId,
      intakeId: d.intakeId,
      folderId: d.folderId,
      title: d.title,
      current: { ...current },
      versionCount: d.versions.length,
      deletedAt: d.deletedAt,
      deletedByName: d.deletedByName,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      ...(same.length ? { sameContentAs: same } : {}),
    };
  }

  private async checkFile(file: File): Promise<Uint8Array> {
    const bytes = await readBytes(file);
    const max = this.maxFileMb * 1024 * 1024;
    const problem = fileProblem(file.name, file.size, max, bytes.slice(0, 16));
    if (problem) {
      throw err(
        400,
        file.size > max ? DOCUMENT_ERROR_CODES.fileTooBig : DOCUMENT_ERROR_CODES.fileRefused,
        problem,
      );
    }
    return bytes;
  }

  private version(file: File, bytes: Uint8Array, versionNo: number, note?: string) {
    const ext = fileExtension(file.name) as keyof typeof ALLOWED_FILE_TYPES;
    return {
      versionNo,
      fileName: cleanFileName(file.name),
      contentType: ALLOWED_FILE_TYPES[ext]?.contentType ?? 'application/octet-stream',
      sizeBytes: file.size,
      sha256: hashBytes(bytes),
      note: note ?? null,
      uploadedByName: USER_NAME,
      uploadedAt: nextStamp(),
    } satisfies DocumentVersion;
  }

  /** Tests make a file look changed by someone else. */
  touch(id: string) {
    this.doc(id).updatedAt = nextStamp();
  }

  limits = vi.fn(async (): Promise<DocumentLimits> => ({
    maxFileBytes: this.maxFileMb * 1024 * 1024,
    extensions: [...ALLOWED_EXTENSIONS],
  }));

  listFolders = vi.fn(async (projectId: string): Promise<DocumentFolder[]> => {
    this.seed(projectId);
    return this.folders
      .filter((f) => f.projectId === projectId)
      .map((f) => ({
        ...f,
        documentCount: this.docs.filter((d) => d.folderId === f.id && !d.deletedAt).length,
      }));
  });

  createFolder = vi.fn(async (input: CreateFolderRequest): Promise<DocumentFolder> => {
    this.seed(input.projectId);
    const parentId = input.parentId ?? null;
    if (parentId) this.folder(parentId);
    if (this.depthOf(parentId) >= FOLDER_MAX_DEPTH) {
      throw err(
        409,
        DOCUMENT_ERROR_CODES.folderTooDeep,
        `Folders can go at most ${FOLDER_MAX_DEPTH} levels deep.`,
      );
    }
    if (this.nameTaken(input.projectId, parentId, input.name)) {
      throw err(
        409,
        DOCUMENT_ERROR_CODES.folderNameTaken,
        `There is already a folder called "${input.name}" here.`,
      );
    }
    const row = { id: this.id('fld'), projectId: input.projectId, parentId, name: input.name };
    this.folders.push(row);
    return { ...row, documentCount: 0 };
  });

  updateFolder = vi.fn(async (id: string, input: UpdateFolderRequest): Promise<DocumentFolder> => {
    const f = this.folder(id);
    const name = input.name ?? f.name;
    const parentId = input.parentId === undefined ? f.parentId : input.parentId;
    if (parentId) {
      this.folder(parentId);
      if (this.isInside(parentId, f.id)) {
        throw err(
          409,
          DOCUMENT_ERROR_CODES.folderMoveRefused,
          'A folder cannot be moved into itself or a folder inside it.',
        );
      }
    }
    if (this.depthOf(parentId) + this.subtreeHeight(f.id) > FOLDER_MAX_DEPTH) {
      throw err(
        409,
        DOCUMENT_ERROR_CODES.folderTooDeep,
        `Folders can go at most ${FOLDER_MAX_DEPTH} levels deep.`,
      );
    }
    if (this.nameTaken(f.projectId, parentId, name, f.id)) {
      throw err(
        409,
        DOCUMENT_ERROR_CODES.folderNameTaken,
        `There is already a folder called "${name}" here.`,
      );
    }
    f.name = name;
    f.parentId = parentId;
    return {
      ...f,
      documentCount: this.docs.filter((d) => d.folderId === f.id && !d.deletedAt).length,
    };
  });

  removeFolder = vi.fn(async (id: string) => {
    const f = this.folder(id);
    if (this.folders.some((x) => x.parentId === id) || this.docs.some((d) => d.folderId === id)) {
      throw err(
        409,
        DOCUMENT_ERROR_CODES.folderNotEmpty,
        'This folder is not empty. Move or delete what is inside it first.',
      );
    }
    this.folders = this.folders.filter((x) => x.id !== f.id);
  });

  list = vi.fn(
    async (params: {
      projectId?: string;
      folderId?: string;
      intakeId?: string;
      q?: string;
      deleted?: boolean;
    }): Promise<DocumentSummary[]> => {
      let rows = this.docs.filter((d) =>
        params.intakeId ? d.intakeId === params.intakeId : d.projectId === params.projectId,
      );
      rows = rows.filter((d) => Boolean(d.deletedAt) === Boolean(params.deleted));
      if (params.q) {
        const words = params.q.toLowerCase().split(/\s+/).filter(Boolean);
        rows = rows.filter((d) => {
          const hay = `${d.title} ${d.versions[d.versions.length - 1]!.fileName}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        });
      } else if (params.folderId) {
        rows = rows.filter((d) => d.folderId === params.folderId);
      }
      return rows.map((d) => this.summary(d));
    },
  );

  get = vi.fn(async (id: string): Promise<DocumentDetail> => {
    const d = this.doc(id);
    return { ...this.summary(d), versions: d.versions.map((v) => ({ ...v })) };
  });

  upload = vi.fn(
    async (
      target: UploadTarget,
      file: File,
      options: { title?: string; note?: string } = {},
    ): Promise<DocumentSummary> => {
      const bytes = await this.checkFile(file);
      const stamp = nextStamp();
      const fileName = cleanFileName(file.name);
      const row: DocRow = {
        id: this.id('doc'),
        projectId: 'projectId' in target ? target.projectId : null,
        intakeId: 'intakeId' in target ? target.intakeId : null,
        folderId: 'folderId' in target ? target.folderId : null,
        title: options.title?.trim() || titleFromFileName(fileName),
        versions: [this.version(file, bytes, 1, options.note)],
        deletedAt: null,
        deletedByName: null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      if (row.folderId) this.folder(row.folderId);
      this.docs.push(row);
      return this.summary(row);
    },
  );

  addVersion = vi.fn(
    async (
      id: string,
      file: File,
      expectedUpdatedAt: string,
      note?: string,
    ): Promise<DocumentSummary> => {
      const d = this.doc(id);
      if (d.deletedAt) {
        throw err(409, DOCUMENT_ERROR_CODES.deleted, 'This file is deleted. Restore it first.');
      }
      if (d.updatedAt !== expectedUpdatedAt) {
        throw err(
          409,
          DOCUMENT_ERROR_CODES.stale,
          'This file was changed by someone else after you opened it.',
        );
      }
      const bytes = await this.checkFile(file);
      d.versions.push(this.version(file, bytes, d.versions.length + 1, note));
      d.updatedAt = nextStamp();
      return this.summary(d);
    },
  );

  update = vi.fn(async (id: string, input: UpdateDocumentRequest): Promise<DocumentSummary> => {
    const d = this.doc(id);
    if (d.updatedAt !== input.expectedUpdatedAt) {
      throw err(
        409,
        DOCUMENT_ERROR_CODES.stale,
        'This file was changed by someone else after you opened it.',
      );
    }
    if (input.folderId) {
      const f = this.folder(input.folderId);
      if (f.projectId !== d.projectId) {
        throw err(409, DOCUMENT_ERROR_CODES.folderNotFound, 'Choose a folder of the same project.');
      }
      d.folderId = f.id;
    }
    if (input.title) d.title = input.title;
    d.updatedAt = nextStamp();
    return this.summary(d);
  });

  remove = vi.fn(async (id: string) => {
    const d = this.doc(id);
    d.deletedAt = nextStamp();
    d.deletedByName = USER_NAME;
  });

  restore = vi.fn(async (id: string): Promise<DocumentSummary> => {
    const d = this.doc(id);
    d.deletedAt = null;
    d.deletedByName = null;
    d.updatedAt = nextStamp();
    return this.summary(d);
  });

  download = vi.fn(async (_id: string, _fileName: string, _version?: number) => {});

  private settingsView(): DocumentSettingsView {
    return {
      defaultFolders: [...this.defaultFolders],
      maxFileMb: this.maxFileMb,
      updatedAt: null,
      updatedByName: null,
      serverMaxFileMb: 100,
    };
  }
  getSettings = vi.fn(async () => this.settingsView());
  saveSettings = vi.fn(async (input: DocumentSettings) => {
    this.defaultFolders = [...input.defaultFolders];
    this.maxFileMb = input.maxFileMb;
    return this.settingsView();
  });
}

// ---------------------------------------------------------------------------------------------
// BOQ

interface BoqRow {
  summary: BoqSummary;
  items: BoqItemView[];
}

const toPaise = (text: string): Paise => fromPaiseString(text);

function demoItems(): BoqItemView[] {
  return DEMO_BOQ_LINES.map((l, i) => {
    const isItem = Boolean(l.unit && l.quantity);
    if (!isItem) {
      return {
        id: `item-${i + 1}`,
        position: i + 1,
        kind: 'heading',
        level: headingLevel(l.itemRef),
        itemRef: l.itemRef,
        description: l.description,
        unit: null,
        quantity: null,
        rate: null,
        amount: null,
        costCodeId: null,
        costCode: null,
      } satisfies BoqItemView;
    }
    const q = parseQuantity(l.quantity!);
    if (typeof q === 'string') throw new Error(q);
    const r = l.rate ? parseRupees(l.rate, 'Rate') : null;
    if (typeof r === 'string') throw new Error(r);
    return {
      id: `item-${i + 1}`,
      position: i + 1,
      kind: 'item',
      level: null,
      itemRef: l.itemRef,
      description: l.description,
      unit: l.unit!,
      quantity: q.text,
      rate: r ? toPaiseString(r.paise) : null,
      amount: r ? toPaiseString(boqLineAmount(q.text, r.paise)) : null,
      costCodeId: l.costCode ? `std-${l.costCode}` : null,
      costCode: l.costCode ?? null,
    } satisfies BoqItemView;
  });
}

export class FakeBoq implements BoqClient {
  boqs: BoqRow[] = [];
  private seq = 0;

  constructor() {
    for (const projectId of [P_ACTIVE, 'PRJ-001']) {
      const items = demoItems();
      this.boqs.push({
        summary: {
          id: `boq-${++this.seq}`,
          projectId,
          revision: 0,
          title: 'Tender BOQ (demo)',
          status: 'approved',
          sourceFileName: 'demo-boq.xlsx',
          note: null,
          itemCount: 0,
          headingCount: 0,
          createdByName: 'Planning User',
          createdAt: '2026-10-01T09:00:00.000Z',
          approvedByName: 'Demo Director',
          approvedAt: '2026-10-05T09:00:00.000Z',
          updatedAt: '2026-10-05T09:00:00.000Z',
        },
        items,
      });
      this.recount(this.boqs[this.boqs.length - 1]!);
    }
  }

  private recount(row: BoqRow) {
    row.summary.itemCount = row.items.filter((i) => i.kind === 'item').length;
    row.summary.headingCount = row.items.filter((i) => i.kind === 'heading').length;
  }
  private find(id: string): BoqRow {
    const row = this.boqs.find((b) => b.summary.id === id);
    if (!row) throw err(404, BOQ_ERROR_CODES.notFound, 'That BOQ was not found.');
    return row;
  }
  private draftOf(projectId: string): BoqRow | undefined {
    return this.boqs.find((b) => b.summary.projectId === projectId && b.summary.status === 'draft');
  }
  private needDraft(row: BoqRow) {
    if (row.summary.status !== 'draft') {
      throw err(
        409,
        BOQ_ERROR_CODES.locked,
        'Only a draft revision can be changed. Start a new revision first.',
      );
    }
  }
  private fresh(row: BoqRow, expected: string) {
    if (row.summary.updatedAt !== expected) {
      throw err(
        409,
        BOQ_ERROR_CODES.stale,
        'This BOQ was changed by someone else after you opened it.',
      );
    }
  }
  private touchRow(row: BoqRow) {
    row.summary.updatedAt = nextStamp();
    this.recount(row);
  }

  /** Tests make a BOQ look changed by someone else. */
  touch(id: string) {
    this.touchRow(this.find(id));
  }

  list = vi.fn(async (projectId: string): Promise<BoqSummary[]> =>
    this.boqs
      .filter((b) => b.summary.projectId === projectId)
      .map((b) => ({ ...b.summary }))
      .sort((a, b) => b.revision - a.revision),
  );

  get = vi.fn(async (id: string, rates?: boolean): Promise<BoqDetail> => {
    const row = this.find(id);
    const amounts = row.items.flatMap((i) => (i.amount ? [toPaise(i.amount)] : []));
    return {
      ...row.summary,
      items: row.items.map((i) => ({
        ...i,
        rate: rates ? i.rate : null,
        amount: rates ? i.amount : null,
      })),
      ratesShown: Boolean(rates),
      total: rates ? toPaiseString(sum(amounts)) : null,
    };
  });

  importRows = vi.fn(async (input: BoqImportRequest): Promise<BoqImportResult> => {
    const usable = new Map(
      (await fakeProjectMaster.listCostCodes(input.projectId)).map((c) => [c.code, c.usable]),
    );
    const checked: BoqCheckedRow[] = checkBoqRows(input.rows, {
      allowRates: true,
      costCode: (code) => {
        const u = usable.get(code);
        return u === undefined ? undefined : u ? 'usable' : 'not_usable';
      },
    });
    const count = (s: BoqCheckedRow['status']) => checked.filter((r) => r.status === s).length;
    const amounts = checked.flatMap((r) => (r.amount ? [toPaise(r.amount)] : []));
    const result: BoqImportResult = {
      dryRun: input.dryRun,
      rows: checked,
      items: count('item'),
      headings: count('heading'),
      skipped: count('skipped'),
      errors: count('error'),
      warnings: checked.reduce((n, r) => n + r.warnings.length, 0),
      total: amounts.length ? toPaiseString(sum(amounts)) : null,
      boq: null,
    };
    if (input.dryRun) return result;
    if (result.errors > 0) {
      throw err(409, BOQ_ERROR_CODES.importRefused, 'The file has errors. Fix them and try again.');
    }

    const lines: BoqItemView[] = checked
      .filter((r) => r.status === 'item' || r.status === 'heading')
      .map((r, i) => ({
        id: this.id('item'),
        position: i + 1,
        kind: r.status === 'heading' ? ('heading' as const) : ('item' as const),
        level: r.level,
        itemRef: r.itemRef,
        description: r.description,
        unit: r.unit,
        quantity: r.quantity,
        rate: r.rate,
        amount: r.amount,
        costCodeId: null,
        costCode: r.costCode,
      }));

    let row: BoqRow;
    if (input.boqId) {
      row = this.find(input.boqId);
      this.needDraft(row);
      if (input.expectedUpdatedAt) this.fresh(row, input.expectedUpdatedAt);
      row.items = lines;
      if (input.sourceFileName) row.summary.sourceFileName = input.sourceFileName;
      this.touchRow(row);
    } else {
      if (this.draftOf(input.projectId)) {
        throw err(
          409,
          BOQ_ERROR_CODES.importRefused,
          'This project already has a draft revision. Replace its lines or delete it first.',
        );
      }
      const revision =
        Math.max(
          -1,
          ...this.boqs
            .filter((b) => b.summary.projectId === input.projectId)
            .map((b) => b.summary.revision),
        ) + 1;
      const stamp = nextStamp();
      row = {
        summary: {
          id: `boq-${++this.seq}`,
          projectId: input.projectId,
          revision,
          title: input.title ?? `BOQ revision R${revision}`,
          status: 'draft',
          sourceFileName: input.sourceFileName ?? null,
          note: null,
          itemCount: 0,
          headingCount: 0,
          createdByName: USER_NAME,
          createdAt: stamp,
          approvedByName: null,
          approvedAt: null,
          updatedAt: stamp,
        },
        items: lines,
      };
      this.recount(row);
      this.boqs.push(row);
    }
    return { ...result, boq: { ...row.summary } };
  });

  private id(prefix: string) {
    return `${prefix}-${++this.seq}`;
  }

  revise = vi.fn(async (id: string, title?: string): Promise<BoqSummary> => {
    const src = this.find(id);
    if (src.summary.status === 'draft') {
      throw err(409, BOQ_ERROR_CODES.locked, 'A draft is already open for changes.');
    }
    if (this.draftOf(src.summary.projectId)) {
      throw err(409, BOQ_ERROR_CODES.locked, 'This project already has a draft revision.');
    }
    const revision =
      Math.max(
        ...this.boqs
          .filter((b) => b.summary.projectId === src.summary.projectId)
          .map((b) => b.summary.revision),
      ) + 1;
    const stamp = nextStamp();
    const row: BoqRow = {
      summary: {
        ...src.summary,
        id: `boq-${++this.seq}`,
        revision,
        title: title ?? `BOQ revision R${revision}`,
        status: 'draft',
        createdByName: USER_NAME,
        createdAt: stamp,
        approvedByName: null,
        approvedAt: null,
        updatedAt: stamp,
      },
      items: src.items.map((i) => ({ ...i, id: this.id('item') })),
    };
    this.boqs.push(row);
    return { ...row.summary };
  });

  update = vi.fn(async (id: string, input: UpdateBoqRequest): Promise<BoqSummary> => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    if (input.title) row.summary.title = input.title;
    if (input.note !== undefined) row.summary.note = input.note;
    this.touchRow(row);
    return { ...row.summary };
  });

  updateItem = vi.fn(async (id: string, itemId: string, input: UpdateBoqItemRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const item = row.items.find((i) => i.id === itemId);
    if (!item) throw err(404, BOQ_ERROR_CODES.itemNotFound, 'That line was not found.');
    if (input.itemRef !== undefined) item.itemRef = input.itemRef;
    if (input.description !== undefined) item.description = input.description;
    if (item.kind === 'heading') {
      if (input.level !== undefined) item.level = input.level;
    } else {
      if (input.unit !== undefined) item.unit = input.unit;
      if (input.quantity !== undefined) {
        const q = parseQuantity(input.quantity);
        if (typeof q === 'string') throw err(400, 'VALIDATION', q);
        item.quantity = q.text;
      }
      if (input.rate !== undefined) item.rate = input.rate;
      if (input.costCodeId !== undefined) {
        item.costCodeId = input.costCodeId;
        item.costCode =
          input.costCodeId === null
            ? null
            : ((await fakeProjectMaster.listCostCodes(row.summary.projectId)).find(
                (c) => c.id === input.costCodeId,
              )?.code ?? null);
      }
      item.amount =
        item.rate !== null && item.quantity !== null
          ? toPaiseString(boqLineAmount(item.quantity, toPaise(item.rate)))
          : null;
    }
    this.touchRow(row);
    return { item: { ...item }, boqUpdatedAt: row.summary.updatedAt };
  });

  approve = vi.fn(async (id: string, expectedUpdatedAt: string): Promise<BoqSummary> => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, expectedUpdatedAt);
    for (const other of this.boqs) {
      if (
        other.summary.projectId === row.summary.projectId &&
        other.summary.status === 'approved'
      ) {
        other.summary.status = 'superseded';
        other.summary.updatedAt = nextStamp();
      }
    }
    row.summary.status = 'approved';
    row.summary.approvedByName = USER_NAME;
    row.summary.approvedAt = nextStamp();
    this.touchRow(row);
    return { ...row.summary };
  });

  remove = vi.fn(async (id: string) => {
    const row = this.find(id);
    this.needDraft(row);
    this.boqs = this.boqs.filter((b) => b !== row);
  });

  exportCsv = vi.fn(async (_id: string, _rates?: boolean) => {});
}

export let fakeDocuments = new FakeDocuments();
export let fakeBoq = new FakeBoq();

export function resetFakeDocuments(): void {
  fakeDocuments = new FakeDocuments();
  fakeBoq = new FakeBoq();
  setDocumentsClient(fakeDocuments);
  setBoqClient(fakeBoq);
}
