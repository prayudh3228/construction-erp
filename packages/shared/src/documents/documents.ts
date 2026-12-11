import { z } from 'zod';

/**
 * Project documents (Phase 7): each project has a folder tree (made from the company's default
 * folder list when the project is created) holding uploaded files. A file can get new versions;
 * old versions stay and can still be downloaded. Deleting a file moves it to the project's
 * deleted list, from where it can be restored. An intake holds its papers in a flat list until
 * it becomes a project.
 *
 * Files are kept behind a storage interface on the server (local disk now, S3-compatible later).
 */

export const DOCUMENT_ERROR_CODES = {
  notFound: 'DOCUMENT_NOT_FOUND',
  folderNotFound: 'FOLDER_NOT_FOUND',
  folderNameTaken: 'FOLDER_NAME_TAKEN',
  folderNotEmpty: 'FOLDER_NOT_EMPTY',
  folderTooDeep: 'FOLDER_TOO_DEEP',
  folderMoveRefused: 'FOLDER_MOVE_REFUSED',
  fileRefused: 'FILE_REFUSED',
  fileTooBig: 'FILE_TOO_BIG',
  stale: 'DOCUMENT_CHANGED_SINCE_READ',
  deleted: 'DOCUMENT_DELETED',
  storageFailed: 'DOCUMENT_STORAGE_FAILED',
} as const;

/** Folders nest at most this deep (a top folder is level 1). */
export const FOLDER_MAX_DEPTH = 3;
export const FOLDER_NAME_MAX = 60;
export const DOCUMENT_TITLE_MAX = 160;
export const FILE_NAME_MAX = 180;

/**
 * Starting default folder list (a company setting from then on): the folders every new project
 * gets. Verify with the company before go-live.
 */
export const DEFAULT_PROJECT_FOLDERS = [
  'Tender and intake',
  'Contract and agreements',
  'Drawings',
  'BOQ and estimates',
  'Approvals and permits',
  'Correspondence',
  'Site photos',
] as const;

/** Where an intake's papers go when it becomes a project (made if missing). */
export const INTAKE_FOLDER_NAME = 'Tender and intake';

/** Limits on the default upload size setting (MB). The server also has a hard ceiling. */
export const FILE_SIZE_MB_MIN = 1;
export const FILE_SIZE_MB_MAX = 100;
export const DEFAULT_MAX_FILE_MB = 25;

/**
 * File kinds the document store accepts, by extension, with the content type it is served as.
 * Programs and scripts are never accepted. `magic` lists the starting bytes a real file of that
 * kind has (hex), so a renamed program is refused; kinds without a fixed signature are not
 * sniffed.
 */
export const ALLOWED_FILE_TYPES = {
  pdf: { label: 'PDF', contentType: 'application/pdf', magic: ['25504446'] },
  jpg: { label: 'JPEG image', contentType: 'image/jpeg', magic: ['ffd8ff'] },
  jpeg: { label: 'JPEG image', contentType: 'image/jpeg', magic: ['ffd8ff'] },
  png: { label: 'PNG image', contentType: 'image/png', magic: ['89504e47'] },
  webp: { label: 'WebP image', contentType: 'image/webp', magic: ['52494646'] },
  heic: { label: 'HEIC photo', contentType: 'image/heic', magic: [] },
  tif: { label: 'TIFF image', contentType: 'image/tiff', magic: ['49492a00', '4d4d002a'] },
  tiff: { label: 'TIFF image', contentType: 'image/tiff', magic: ['49492a00', '4d4d002a'] },
  dwg: { label: 'AutoCAD drawing', contentType: 'application/acad', magic: ['4143'] },
  dxf: { label: 'DXF drawing', contentType: 'image/vnd.dxf', magic: [] },
  doc: {
    label: 'Word document (old)',
    contentType: 'application/msword',
    magic: ['d0cf11e0a1b11ae1'],
  },
  docx: {
    label: 'Word document',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: ['504b0304'],
  },
  xls: {
    label: 'Excel workbook (old)',
    contentType: 'application/vnd.ms-excel',
    magic: ['d0cf11e0a1b11ae1'],
  },
  xlsx: {
    label: 'Excel workbook',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    magic: ['504b0304'],
  },
  ppt: {
    label: 'PowerPoint (old)',
    contentType: 'application/vnd.ms-powerpoint',
    magic: ['d0cf11e0a1b11ae1'],
  },
  pptx: {
    label: 'PowerPoint',
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    magic: ['504b0304'],
  },
  csv: { label: 'CSV', contentType: 'text/csv', magic: [] },
  txt: { label: 'Text', contentType: 'text/plain', magic: [] },
  zip: { label: 'ZIP archive', contentType: 'application/zip', magic: ['504b0304'] },
} as const satisfies Record<
  string,
  { label: string; contentType: string; magic: readonly string[] }
>;

export type AllowedExtension = keyof typeof ALLOWED_FILE_TYPES;
export const ALLOWED_EXTENSIONS = Object.keys(ALLOWED_FILE_TYPES) as AllowedExtension[];

/** For a file input's `accept`. */
export const ALLOWED_FILE_ACCEPT = ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',');

/** The file's extension in lower case ('' if none). */
export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot <= 0 || dot === fileName.length - 1 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/**
 * A file name safe to store and show: no folders, no control characters, no characters Windows
 * refuses, trimmed, at most FILE_NAME_MAX characters (keeping the extension). Empty if nothing
 * usable is left.
 */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  let name = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  name = name.replace(/^\.+/, '').trim();
  if (name.length > FILE_NAME_MAX) {
    const ext = fileExtension(name);
    const keep = ext ? FILE_NAME_MAX - ext.length - 1 : FILE_NAME_MAX;
    name = ext ? `${name.slice(0, keep).trimEnd()}.${ext}` : name.slice(0, keep).trimEnd();
  }
  return name;
}

/** The title a file gets when none is typed: its name without the extension. */
export function titleFromFileName(fileName: string): string {
  const ext = fileExtension(fileName);
  const title = ext ? fileName.slice(0, -(ext.length + 1)) : fileName;
  return (title.trim() || fileName).slice(0, DOCUMENT_TITLE_MAX);
}

function startsWithHex(bytes: Uint8Array, hex: string): boolean {
  if (bytes.length < hex.length / 2) return false;
  for (let i = 0; i < hex.length / 2; i += 1) {
    if (bytes[i] !== parseInt(hex.slice(i * 2, i * 2 + 2), 16)) return false;
  }
  return true;
}

/** Executables and scripts, whatever they are called (MZ, ELF, Mach-O, shebang). */
const PROGRAM_SIGNATURES = ['4d5a', '7f454c46', 'feedface', 'feedfacf', 'cafebabe', '2321'];

/**
 * Why a file cannot be stored, or null when it can. Checks the name, the extension, the size
 * against the limit, and the first bytes against the kind the extension claims.
 */
export function fileProblem(
  fileName: string,
  size: number,
  maxBytes: number,
  head: Uint8Array,
): string | null {
  if (!fileName) return 'The file needs a name.';
  const ext = fileExtension(fileName);
  const kind = (ALLOWED_FILE_TYPES as Record<string, { magic: readonly string[] }>)[ext];
  if (!kind) {
    return `Files of type ".${ext || '?'}" are not accepted. Use PDF, images, drawings (DWG, DXF), Office files, CSV, text or ZIP.`;
  }
  if (size === 0) return 'The file is empty.';
  if (size > maxBytes) {
    return `The file is ${formatFileSize(size)}; the limit is ${formatFileSize(maxBytes)}.`;
  }
  if (PROGRAM_SIGNATURES.some((sig) => startsWithHex(head, sig)) && !kind.magic.length) {
    return 'This file looks like a program or script, which cannot be stored.';
  }
  if (kind.magic.length > 0 && !kind.magic.some((sig) => startsWithHex(head, sig))) {
    return `This file is not a real .${ext} file (its contents do not match its name).`;
  }
  return null;
}

/** "2.4 MB", "830 KB", "512 bytes". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

// ---------------------------------------------------------------------------------------------
// Folders

const folderNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the folder name.')
  .max(FOLDER_NAME_MAX, `Use ${FOLDER_NAME_MAX} characters or fewer.`)
  .refine((v) => !/[\\/]/.test(v), 'A folder name cannot contain / or \\.');

export const createFolderRequestSchema = z.object({
  projectId: z.uuid('Choose a project.'),
  parentId: z.uuid().nullable().optional(),
  name: folderNameSchema,
});
export type CreateFolderRequest = z.output<typeof createFolderRequestSchema>;

export const updateFolderRequestSchema = z.object({
  name: folderNameSchema.optional(),
  /** Move under another folder of the same project, or to the top (null). */
  parentId: z.uuid().nullable().optional(),
});
export type UpdateFolderRequest = z.output<typeof updateFolderRequestSchema>;

export const folderQuerySchema = z.object({ projectId: z.uuid('Choose a project.') });

export const documentFolderSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  /** Files directly in the folder (not deleted). */
  documentCount: z.number().int(),
});
export type DocumentFolder = z.infer<typeof documentFolderSchema>;

export interface FolderNode extends DocumentFolder {
  depth: number;
  path: string;
  children: FolderNode[];
}

/** Folders as a tree, sorted by name at each level, with depth and "A / B" paths. */
export function folderTree(folders: readonly DocumentFolder[]): FolderNode[] {
  const byParent = new Map<string | null, DocumentFolder[]>();
  for (const f of folders) {
    const list = byParent.get(f.parentId) ?? [];
    list.push(f);
    byParent.set(f.parentId, list);
  }
  const build = (parentId: string | null, depth: number, prefix: string): FolderNode[] =>
    (byParent.get(parentId) ?? [])
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
      .map((f) => {
        const path = prefix ? `${prefix} / ${f.name}` : f.name;
        return { ...f, depth, path, children: depth < 10 ? build(f.id, depth + 1, path) : [] };
      });
  return build(null, 1, '');
}

/** The tree flattened in display order (for pickers). */
export function flattenFolders(nodes: readonly FolderNode[]): FolderNode[] {
  return nodes.flatMap((n) => [n, ...flattenFolders(n.children)]);
}

// ---------------------------------------------------------------------------------------------
// Files

/** Where a new file goes: a folder of a project, or an intake. Sent as query parameters. */
/** Phone photo upload (Q15): the server picks the project's photo folder. */
export const sitePhotoQuerySchema = z.object({
  projectId: z.uuid(),
  fileName: z.string().min(1, 'The file needs a name.').max(400),
  title: z.string().trim().max(DOCUMENT_TITLE_MAX).optional(),
  note: z.string().trim().max(300).optional(),
});
export type SitePhotoQuery = z.infer<typeof sitePhotoQuerySchema>;

export const uploadDocumentQuerySchema = z
  .object({
    projectId: z.uuid().optional(),
    folderId: z.uuid().optional(),
    intakeId: z.uuid().optional(),
    fileName: z.string().min(1, 'The file needs a name.').max(400),
    title: z.string().trim().max(DOCUMENT_TITLE_MAX).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => (v.intakeId ? !v.projectId && !v.folderId : !!v.projectId && !!v.folderId), {
    path: ['folderId'],
    message: 'Choose a project folder, or an intake.',
  });
export type UploadDocumentQuery = z.output<typeof uploadDocumentQuerySchema>;

export const addVersionQuerySchema = z.object({
  fileName: z.string().min(1, 'The file needs a name.').max(400),
  note: z.string().trim().max(300).optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type AddVersionQuery = z.output<typeof addVersionQuerySchema>;

export const updateDocumentRequestSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Enter a title.')
    .max(DOCUMENT_TITLE_MAX, `Use ${DOCUMENT_TITLE_MAX} characters or fewer.`)
    .optional(),
  folderId: z.uuid().optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateDocumentRequest = z.output<typeof updateDocumentRequestSchema>;

export const documentQuerySchema = z
  .object({
    projectId: z.uuid().optional(),
    folderId: z.uuid().optional(),
    intakeId: z.uuid().optional(),
    /** Words in the title or file name, across the whole project. */
    q: z.string().trim().max(100).optional(),
    /** "true": the deleted list instead. */
    deleted: z.enum(['true', 'false']).optional(),
  })
  .refine((v) => !!v.projectId !== !!v.intakeId, {
    path: ['projectId'],
    message: 'Choose a project or an intake.',
  });
export type DocumentQuery = z.output<typeof documentQuerySchema>;

export const downloadQuerySchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
});

export const documentVersionSchema = z.object({
  versionNo: z.number().int(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  note: z.string().nullable(),
  uploadedByName: z.string().nullable(),
  uploadedAt: z.string(),
});
export type DocumentVersion = z.infer<typeof documentVersionSchema>;

export const documentSummarySchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  intakeId: z.string().nullable(),
  folderId: z.string().nullable(),
  title: z.string(),
  current: documentVersionSchema,
  versionCount: z.number().int(),
  deletedAt: z.string().nullable(),
  deletedByName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Another live file in the same project or intake has exactly the same contents. */
  sameContentAs: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const documentDetailSchema = documentSummarySchema.extend({
  versions: z.array(documentVersionSchema),
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

/** What the upload screens need to know before sending a file. */
export const documentLimitsSchema = z.object({
  maxFileBytes: z.number().int(),
  extensions: z.array(z.string()),
});
export type DocumentLimits = z.infer<typeof documentLimitsSchema>;

// ---------------------------------------------------------------------------------------------
// Settings (Admin > Settings > Documents)

export const documentSettingsSchema = z.object({
  defaultFolders: z
    .array(folderNameSchema)
    .max(30, 'Use at most 30 default folders.')
    .refine(
      (list) => new Set(list.map((n) => n.toLowerCase())).size === list.length,
      'Each default folder needs its own name.',
    ),
  maxFileMb: z
    .number()
    .int('Use a whole number of MB.')
    .min(FILE_SIZE_MB_MIN, `Allow at least ${FILE_SIZE_MB_MIN} MB.`)
    .max(FILE_SIZE_MB_MAX, `Allow at most ${FILE_SIZE_MB_MAX} MB.`),
});
export type DocumentSettings = z.infer<typeof documentSettingsSchema>;

export const documentSettingsViewSchema = documentSettingsSchema.extend({
  updatedAt: z.string().nullable(),
  updatedByName: z.string().nullable(),
  /** The server's hard ceiling (MB); the setting cannot go above it. */
  serverMaxFileMb: z.number().int(),
});
export type DocumentSettingsView = z.infer<typeof documentSettingsViewSchema>;
