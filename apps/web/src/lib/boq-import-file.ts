import { boqImportTemplateCsvRows, boqRowsFromSheet, toCsv } from '@erp/shared';
import { parseCsv } from './csv-parse';
import { ImportFileError } from './party-import-file';

/** Plenty for 5000 lines; stops a wrong file from being read into memory. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface BoqSheet {
  name: string;
  cells: unknown[][];
}

/**
 * Every sheet of the file as rows of cells. An Excel file is read with read-excel-file (loaded
 * only now, to keep it out of the main bundle); a CSV file is one sheet.
 */
export async function readBoqFile(file: File): Promise<BoqSheet[]> {
  if (file.size > MAX_FILE_BYTES) {
    throw new ImportFileError('The file is too big. Split it into smaller files.');
  }
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.xlsx')) {
      const { default: readXlsx } = await import('read-excel-file/browser');
      const sheets = await readXlsx(file);
      return sheets.map((s) => ({ name: s.sheet, cells: s.data as unknown[][] }));
    }
    if (name.endsWith('.csv')) return [{ name: 'CSV', cells: parseCsv(await file.text()) }];
  } catch {
    throw new ImportFileError(
      'Could not read this file. Check that it is a normal Excel (.xlsx) or CSV file and try again.',
    );
  }
  throw new ImportFileError('Choose an Excel (.xlsx) or CSV (.csv) file.');
}

/** The first sheet whose header row is found, else the first sheet. */
export function firstBoqSheet(sheets: readonly BoqSheet[]): number {
  const found = sheets.findIndex((s) => boqRowsFromSheet(s.cells).headerLine !== null);
  return found < 0 ? 0 : found;
}

/** The template as CSV text (with a byte-order mark so Excel reads it as UTF-8). */
export function boqImportTemplateCsv(): string {
  const [header = [], ...rows] = boqImportTemplateCsvRows();
  return `\uFEFF${toCsv(header, rows)}`;
}
