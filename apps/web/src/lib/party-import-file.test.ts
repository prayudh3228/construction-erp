import { describe, expect, it } from 'vitest';
import {
  ImportFileError,
  partyImportTemplateCsv,
  prepareImport,
  readSheetFromFile,
} from './party-import-file';
import { parseCsv } from './csv-parse';

const csvFile = (text: string, name = 'parties.csv') =>
  new File([text], name, { type: 'text/csv' });

describe('prepareImport', () => {
  it('turns a sheet into numbered rows and accepts alternative headings', () => {
    const result = prepareImport([
      ['Ledger Name', 'GST name', 'Under'],
      ['A', 'A Ltd', 'Sundry Creditors'],
      [],
      ['B', 'B Ltd', 'Sundry Debtors'],
    ]);
    expect(result).toEqual({
      ok: true,
      rows: [
        { line: 2, values: { tallyName: 'A', legalName: 'A Ltd', group: 'Sundry Creditors' } },
        { line: 4, values: { tallyName: 'B', legalName: 'B Ltd', group: 'Sundry Debtors' } },
      ],
    });
  });

  it('names each missing required column', () => {
    const result = prepareImport([['Tally ledger name'], ['A']]);
    expect(result).toEqual({
      ok: false,
      problems: [
        'The first row needs a "Legal name" column.',
        'The first row needs a "Group" column.',
      ],
    });
  });

  it('refuses a file with no rows and one with too many', () => {
    expect(prepareImport([['Tally ledger name', 'Legal name', 'Group']])).toEqual({
      ok: false,
      problems: ['The file has no rows to import.'],
    });
    const many = Array.from({ length: 501 }, (_, i) => [`P${i}`, `P${i} Ltd`, 'Sundry Creditors']);
    const result = prepareImport([['Tally ledger name', 'Legal name', 'Group'], ...many]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]).toMatch(/at most 500 rows/);
  });
});

describe('readSheetFromFile', () => {
  it('reads a CSV file, including a byte-order mark', async () => {
    const sheet = await readSheetFromFile(csvFile('\uFEFFTally ledger name,Group\r\nX,"Y, Z"\r\n'));
    expect(sheet).toEqual([
      ['Tally ledger name', 'Group'],
      ['X', 'Y, Z'],
    ]);
  });

  it('refuses other file types and unreadable Excel files with a plain message', async () => {
    await expect(readSheetFromFile(csvFile('x', 'parties.pdf'))).rejects.toThrow(ImportFileError);
    await expect(readSheetFromFile(csvFile('not a zip', 'parties.xlsx'))).rejects.toThrow(
      /Could not read this file/,
    );
  });
});

describe('template', () => {
  it('has the header row and one example row, readable by the CSV reader', () => {
    const rows = parseCsv(partyImportTemplateCsv());
    expect(rows).toHaveLength(2);
    expect(rows[0]![0]).toBe('Tally ledger name');
    expect(rows[1]![0]).toBe('Demo Steel Traders');
    expect(rows[1]!.length).toBe(rows[0]!.length);
  });
});
