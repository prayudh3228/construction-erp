import {
  type PartyImportRequest,
  PARTY_IMPORT_COLUMNS,
  PARTY_IMPORT_MAX_ROWS,
  PARTY_IMPORT_REQUIRED,
  partyImportRowsFromSheet,
  partyImportTemplateCsvRows,
  toCsv,
} from '@erp/shared';
import { parseCsv } from './csv-parse';

/** A file the person chose that cannot be used; the message says what to do. */
export class ImportFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportFileError';
  }
}

/** Plenty for 500 rows; stops a wrong file (a video, a database) from being read into memory. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * The file's first sheet as rows of cells, header first. Excel files are read with
 * read-excel-file, loaded only now so it stays out of the main bundle.
 */
export async function readSheetFromFile(file: File): Promise<unknown[][]> {
  if (file.size > MAX_FILE_BYTES) {
    throw new ImportFileError('The file is too big. Split it into smaller files.');
  }
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.xlsx')) {
      const { readSheet } = await import('read-excel-file/browser');
      return (await readSheet(file)) as unknown[][];
    }
    if (name.endsWith('.csv')) return parseCsv(await file.text());
  } catch {
    throw new ImportFileError(
      'Could not read this file. Check that it is a normal Excel (.xlsx) or CSV file and try again.',
    );
  }
  throw new ImportFileError('Choose an Excel (.xlsx) or CSV (.csv) file.');
}

export type PreparedImport =
  { ok: true; rows: PartyImportRequest['rows'] } | { ok: false; problems: string[] };

/** Rows for the API, or the reasons the file cannot be sent (missing columns, size). */
export function prepareImport(sheet: readonly (readonly unknown[])[]): PreparedImport {
  const { header, rows } = partyImportRowsFromSheet(sheet);
  const problems: string[] = [];
  for (const key of PARTY_IMPORT_REQUIRED) {
    if (!header.includes(key)) {
      const label = PARTY_IMPORT_COLUMNS.find((c) => c.key === key)?.header ?? key;
      problems.push(`The first row needs a "${label}" column.`);
    }
  }
  if (problems.length === 0 && rows.length === 0) problems.push('The file has no rows to import.');
  if (rows.length > PARTY_IMPORT_MAX_ROWS) {
    problems.push(`Import at most ${PARTY_IMPORT_MAX_ROWS} rows at a time; split the file.`);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, rows };
}

/** The template as CSV text (with a byte-order mark so Excel reads it as UTF-8). */
export function partyImportTemplateCsv(): string {
  const [header = [], ...rows] = partyImportTemplateCsvRows();
  return `\uFEFF${toCsv(header, rows)}`;
}
