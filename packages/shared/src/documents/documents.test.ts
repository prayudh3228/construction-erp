import { describe, expect, it } from 'vitest';
import { type Paise } from '../money/money.js';
import {
  boqCellText,
  boqHeaderProblems,
  boqLineAmount,
  boqNumberText,
  boqRowsFromSheet,
  boqTotals,
  checkBoqRows,
  headingLevel,
  mapBoqHeader,
  normalizeUnit,
  parseQuantity,
  parseRupees,
  type BoqImportRow,
} from './boq.js';
import {
  cleanFileName,
  documentSettingsSchema,
  fileExtension,
  fileProblem,
  folderTree,
  flattenFolders,
  formatFileSize,
  titleFromFileName,
  uploadDocumentQuerySchema,
} from './documents.js';
import {
  createIntakeRequestSchema,
  intakeDecisionProblem,
  intakeEditable,
  updateIntakeRequestSchema,
} from './intake.js';

const p = (n: number | bigint) => BigInt(n) as Paise;

describe('BOQ amounts (quantity x rate, half up to the paisa)', () => {
  it('multiplies exactly and rounds once', () => {
    // 250.000 cum x ₹320.00 = ₹80,000.00 = 80,00,000 paise
    expect(boqLineAmount('250.000', p(32000))).toBe(8_000_000n);
    // 120.500 x ₹145.00 = ₹17,472.50
    expect(boqLineAmount('120.500', p(14500))).toBe(1_747_250n);
    // 0.333 x ₹10.01 = ₹3.33333 -> 333.333 paise -> 333 paise (₹3.33)
    expect(boqLineAmount('0.333', p(1001))).toBe(333n);
    // 1.005 x ₹1.00 = 100.5 paise -> half up -> 101 paise
    expect(boqLineAmount('1.005', p(100))).toBe(101n);
    // 2.125 x ₹0.02 = 4.25 paise -> 4 paise
    expect(boqLineAmount('2.125', p(2))).toBe(4n);
    expect(boqLineAmount('0.000', p(12345))).toBe(0n);
  });
});

describe('BOQ quantities and rupee cells', () => {
  it('reads quantities to three decimals, rounding half up and saying so', () => {
    expect(parseQuantity('12.5')).toEqual({ units: 12_500n, text: '12.500', rounded: false });
    expect(parseQuantity('1,250')).toEqual({ units: 1_250_000n, text: '1250.000', rounded: false });
    expect(parseQuantity('0.0005')).toEqual({ units: 1n, text: '0.001', rounded: true });
    expect(parseQuantity('0.0004')).toEqual({ units: 0n, text: '0.000', rounded: true });
    expect(parseQuantity('3.1000')).toEqual({ units: 3_100n, text: '3.100', rounded: false });
    expect(parseQuantity('-2')).toBe('Quantity cannot be negative.');
    expect(parseQuantity('LS')).toBe('Quantity "LS" is not a number.');
    expect(parseQuantity('1000000000')).toBe('Quantity is too large.');
  });

  it('reads rupees with symbols and Indian grouping into paise', () => {
    expect(parseRupees('₹ 1,23,456.50', 'Rate')).toEqual({ paise: 12_345_650n, rounded: false });
    expect(parseRupees('Rs. 45', 'Rate')).toEqual({ paise: 4_500n, rounded: false });
    // 10.005 -> half up -> ₹10.01
    expect(parseRupees('10.005', 'Rate')).toEqual({ paise: 1_001n, rounded: true });
    expect(parseRupees('10.500', 'Rate')).toEqual({ paise: 1_050n, rounded: false });
    expect(parseRupees('-5', 'Rate')).toBe('Rate cannot be negative.');
    expect(parseRupees('abc', 'Amount')).toBe('Amount "abc" is not an amount.');
  });

  it('turns spreadsheet numbers into plain text without float noise', () => {
    expect(boqNumberText(0.1 + 0.2)).toBe('0.3');
    expect(boqNumberText(12.300000000000001)).toBe('12.3');
    expect(boqNumberText(250)).toBe('250');
    expect(boqNumberText(1e-7)).toBe('0.0000001');
    expect(boqNumberText(1234567890123)).toBe('1234567890123');
    expect(boqCellText('  Cement   bags ')).toBe('Cement bags');
    expect(boqCellText("'=SUM(A1)")).toBe('=SUM(A1)');
    expect(boqCellText(null)).toBe('');
  });

  it('normalises common units and keeps others as typed', () => {
    expect(normalizeUnit('Cu.M.')).toBe('cum');
    expect(normalizeUnit('Sq. Mt')).toBe('sqm');
    expect(normalizeUnit('Nos.')).toBe('nos');
    expect(normalizeUnit('RMT')).toBe('rmt');
    expect(normalizeUnit('Lump Sum')).toBe('LS');
    expect(normalizeUnit('M.T.')).toBe('MT');
    expect(normalizeUnit('Point')).toBe('Point');
  });

  it('gives headings a level from their item number', () => {
    expect(headingLevel(null)).toBe(1);
    expect(headingLevel('2')).toBe(1);
    expect(headingLevel('2.1')).toBe(2);
    expect(headingLevel('2.1.3.4')).toBe(3);
  });
});

describe('BOQ sheet reading', () => {
  it('finds the header row under a title block and maps common headings', () => {
    const sheet = [
      ['Bill of quantities: Demo tower'],
      [],
      ['Sl. No.', 'Description of item', 'Qty.', 'U.O.M', 'Rate (Rs.)', 'Amount (₹)', 'Remarks'],
      ['1', 'Earthwork', null, null, null, null, null],
      ['1.1', 'Excavation', 250, 'cum', 320, 80000, 'x'],
      [null, null, null, null, null, null, null],
      ['', 'Total', null, null, null, 80000, null],
    ];
    const read = boqRowsFromSheet(sheet);
    expect(read.headerLine).toBe(3);
    expect(read.header).toEqual([
      'itemRef',
      'description',
      'quantity',
      'unit',
      'rate',
      'amount',
      null,
    ]);
    expect(read.rows.map((r) => r.line)).toEqual([4, 5, 7]);
    expect(read.rows[1]!.values).toEqual({
      itemRef: '1.1',
      description: 'Excavation',
      quantity: '250',
      unit: 'cum',
      rate: '320',
      amount: '80000',
    });
    expect(boqHeaderProblems(read.header)).toEqual([]);
  });

  it('reports a sheet without a usable header', () => {
    expect(boqRowsFromSheet([['a', 'b'], ['c']]).headerLine).toBeNull();
    expect(boqHeaderProblems(mapBoqHeader(['Description', 'Qty']))).toEqual([
      'The sheet needs a "Unit" column in its header row.',
    ]);
    // A second column with the same meaning is ignored.
    expect(mapBoqHeader(['Rate', 'Unit rate'])).toEqual(['rate', null]);
  });
});

describe('checking BOQ rows', () => {
  const rows = (list: BoqImportRow[]) => list.map((values, i) => ({ line: i + 2, values }));
  const codes = (code: string) =>
    code === '01.01' ? ('usable' as const) : code === '01' ? ('not_usable' as const) : undefined;

  it('sorts lines into headings, items and skipped totals, with amounts', () => {
    const out = checkBoqRows(
      rows([
        { itemRef: '1', description: 'Earthwork' },
        {
          itemRef: '1.1',
          description: 'Excavation',
          unit: 'Cu.M',
          quantity: '250',
          rate: '320',
          amount: '80000',
          costCode: '01.01',
        },
        { itemRef: '1.2', description: 'Backfill', unit: 'cum', quantity: '120.5', rate: '145' },
        { description: 'Sub-total', amount: '97472.50' },
        { itemRef: '9' },
      ]),
      { allowRates: true, costCode: codes },
    );
    expect(out.map((r) => r.status)).toEqual(['heading', 'item', 'item', 'skipped', 'skipped']);
    expect(out[0]).toMatchObject({ level: 1, description: 'Earthwork', costCode: null });
    expect(out[1]).toMatchObject({
      unit: 'cum',
      quantity: '250.000',
      rate: '32000',
      amount: '8000000',
      costCode: '01.01',
      errors: [],
      warnings: [],
    });
    // 120.5 x 145 = 17,472.50
    expect(out[2]).toMatchObject({ amount: '1747250', warnings: [] });
  });

  it('flags missing fields, bad numbers and unknown or heading cost codes', () => {
    const out = checkBoqRows(
      rows([
        { description: 'No unit', quantity: '5' },
        { description: 'Bad qty', unit: 'nos', quantity: 'five' },
        { unit: 'nos', quantity: '1' },
        { description: 'Heading code', unit: 'nos', quantity: '1', costCode: '01' },
        { description: 'Unknown code', unit: 'nos', quantity: '1', costCode: '99.9' },
      ]),
      { allowRates: true, costCode: codes },
    );
    expect(out.every((r) => r.status === 'error')).toBe(true);
    expect(out[0]!.errors).toEqual(['Unit is missing.']);
    expect(out[1]!.errors).toEqual(['Quantity "five" is not a number.']);
    expect(out[2]!.errors).toEqual(['Description is missing.']);
    expect(out[3]!.errors[0]).toMatch(/heading or switched off/);
    expect(out[4]!.errors).toEqual(['There is no cost code 99.9 in this project.']);
  });

  it('refuses rates and amounts without tender pricing access', () => {
    const out = checkBoqRows(
      rows([
        { description: 'Item', unit: 'nos', quantity: '1', rate: '10' },
        { description: 'Item 2', unit: 'nos', quantity: '1' },
      ]),
      { allowRates: false },
    );
    expect(out[0]!.status).toBe('error');
    expect(out[0]!.errors[0]).toMatch(/tender pricing/);
    expect(out[0]!.rate).toBeNull();
    expect(out[1]!.status).toBe('item');
  });

  it('warns about amounts that differ from quantity x rate, rounding and repeated numbers', () => {
    const out = checkBoqRows(
      rows([
        // 10 x 12.345 -> rate ₹12.35 (rounded) -> ₹123.50; file says ₹200 -> warning
        {
          itemRef: 'A1',
          description: 'X',
          unit: 'nos',
          quantity: '10',
          rate: '12.345',
          amount: '200',
        },
        // within ₹1: no warning (file 123.10 vs 123.50 is ₹0.40)
        {
          itemRef: 'A1',
          description: 'Y',
          unit: 'nos',
          quantity: '10',
          rate: '12.35',
          amount: '123.10',
        },
        { description: 'Z', unit: 'nos', quantity: '1.23456', amount: '50' },
      ]),
      { allowRates: true },
    );
    expect(out[0]!.amount).toBe('12350');
    expect(out[0]!.warnings).toEqual([
      'Rate rounded to the paisa.',
      'Amount in the file (₹200.00) differs from quantity x rate (₹123.50); quantity x rate is used.',
    ]);
    expect(out[1]!.warnings).toEqual(['Item no A1 is also on line 2.']);
    expect(out[2]!.warnings).toEqual([
      'Quantity rounded to three decimals (1.235).',
      'Amount without a rate is ignored: enter the rate.',
    ]);
    expect(out[2]!.amount).toBeNull();
  });
});

describe('BOQ totals', () => {
  it('adds items into each heading up to the next heading of the same or higher level', () => {
    const lines = [
      { kind: 'heading' as const, level: 1, amount: null }, // 0: section 1
      { kind: 'heading' as const, level: 2, amount: null }, // 1: 1.1
      { kind: 'item' as const, level: null, amount: p(100) },
      { kind: 'item' as const, level: null, amount: p(250) },
      { kind: 'heading' as const, level: 2, amount: null }, // 4: 1.2
      { kind: 'item' as const, level: null, amount: p(50) },
      { kind: 'item' as const, level: null, amount: null }, // no rate
      { kind: 'heading' as const, level: 1, amount: null }, // 7: section 2
      { kind: 'item' as const, level: null, amount: p(1000) },
    ];
    const { total, headings } = boqTotals(lines);
    expect(total).toBe(1400n); // 100 + 250 + 50 + 1000
    expect(headings).toEqual([400n, 350n, null, null, 50n, null, null, 1000n, null]);
  });

  it('counts items before any heading in the grand total only', () => {
    const { total, headings } = boqTotals([
      { kind: 'item', level: null, amount: p(7) },
      { kind: 'heading', level: 1, amount: null },
    ]);
    expect(total).toBe(7n);
    expect(headings).toEqual([null, 0n]);
  });
});

describe('document files', () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
  const MB = 1024 * 1024;

  it('accepts allowed kinds whose contents match, refuses the rest', () => {
    expect(fileProblem('drawing.pdf', 1000, 25 * MB, pdf)).toBeNull();
    expect(fileProblem('notes.txt', 10, 25 * MB, new Uint8Array([0x68, 0x69]))).toBeNull();
    expect(fileProblem('virus.exe', 10, 25 * MB, exe)).toMatch(/not accepted/);
    expect(fileProblem('page.html', 10, 25 * MB, pdf)).toMatch(/not accepted/);
    expect(fileProblem('fake.pdf', 10, 25 * MB, exe)).toMatch(/not a real \.pdf/);
    expect(fileProblem('script.txt', 10, 25 * MB, new Uint8Array([0x23, 0x21, 0x2f]))).toMatch(
      /program or script/,
    );
    expect(fileProblem('empty.pdf', 0, 25 * MB, pdf)).toBe('The file is empty.');
    expect(fileProblem('big.pdf', 26 * MB, 25 * MB, pdf)).toBe(
      'The file is 26 MB; the limit is 25 MB.',
    );
    expect(fileProblem('noext', 10, 25 * MB, pdf)).toMatch(/"\.\?"/);
  });

  it('cleans file names and makes titles', () => {
    expect(cleanFileName('C:\\Users\\x\\Site plan: rev<2>.pdf')).toBe('Site plan rev2.pdf');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('...hidden.pdf')).toBe('hidden.pdf');
    expect(cleanFileName(`${'a'.repeat(300)}.pdf`)).toHaveLength(180);
    expect(cleanFileName(`${'a'.repeat(300)}.pdf`).endsWith('.pdf')).toBe(true);
    expect(fileExtension('A.Final.DWG')).toBe('dwg');
    expect(fileExtension('.env')).toBe('');
    expect(titleFromFileName('Site plan rev2.pdf')).toBe('Site plan rev2');
    expect(formatFileSize(512)).toBe('512 bytes');
    expect(formatFileSize(2.5 * MB)).toBe('2.5 MB');
  });

  it('builds a folder tree sorted by name with paths', () => {
    const tree = folderTree([
      { id: 'b', projectId: 'p', parentId: null, name: 'Drawings', documentCount: 0 },
      { id: 'a', projectId: 'p', parentId: null, name: 'Contract', documentCount: 2 },
      { id: 'c', projectId: 'p', parentId: 'b', name: 'Structural', documentCount: 1 },
    ]);
    expect(flattenFolders(tree).map((f) => [f.path, f.depth])).toEqual([
      ['Contract', 1],
      ['Drawings', 1],
      ['Drawings / Structural', 2],
    ]);
  });

  it('needs a project folder or an intake for an upload, not both', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(uploadDocumentQuerySchema.safeParse({ fileName: 'a.pdf' }).success).toBe(false);
    expect(
      uploadDocumentQuerySchema.safeParse({ fileName: 'a.pdf', projectId: id, folderId: id })
        .success,
    ).toBe(true);
    expect(uploadDocumentQuerySchema.safeParse({ fileName: 'a.pdf', intakeId: id }).success).toBe(
      true,
    );
    expect(
      uploadDocumentQuerySchema.safeParse({ fileName: 'a.pdf', intakeId: id, projectId: id })
        .success,
    ).toBe(false);
  });

  it('checks the document settings', () => {
    expect(
      documentSettingsSchema.safeParse({ defaultFolders: ['A', 'a'], maxFileMb: 10 }).success,
    ).toBe(false);
    expect(
      documentSettingsSchema.safeParse({ defaultFolders: ['A/B'], maxFileMb: 10 }).success,
    ).toBe(false);
    expect(documentSettingsSchema.safeParse({ defaultFolders: [], maxFileMb: 0 }).success).toBe(
      false,
    );
    expect(documentSettingsSchema.safeParse({ defaultFolders: ['A'], maxFileMb: 25 }).success).toBe(
      true,
    );
  });
});

describe('project intake', () => {
  const base = {
    title: 'Demo warehouse',
    type: 'contract',
    source: 'tender',
    receivedOn: '2026-12-01',
    city: 'Pune',
  };

  it('allows decisions only from the right status, with a reason where needed', () => {
    expect(intakeDecisionProblem('open', 'approve', null)).toBeNull();
    expect(intakeDecisionProblem('open', 'decline', ' ')).toBe('Write down the reason.');
    expect(intakeDecisionProblem('open', 'decline', 'Too far')).toBeNull();
    expect(intakeDecisionProblem('approved', 'approve', null)).toMatch(/cannot be approved/);
    expect(intakeDecisionProblem('declined', 'reopen', 'Client came back')).toBeNull();
    expect(intakeDecisionProblem('open', 'reopen', 'x')).toMatch(/cannot be reopened/);
    expect(intakeDecisionProblem('converted', 'reopen', 'x')).toMatch(/already a project/);
    expect(intakeEditable('open')).toBe(true);
    expect(intakeEditable('approved')).toBe(false);
  });

  it('checks dates and amounts', () => {
    expect(createIntakeRequestSchema.safeParse(base).success).toBe(true);
    expect(
      createIntakeRequestSchema.safeParse({ ...base, dueOn: '2026-11-30' }).error?.issues[0]
        ?.message,
    ).toBe('The due date is before the day it was received.');
    expect(createIntakeRequestSchema.safeParse({ ...base, estimatedValue: '12.5' }).success).toBe(
      false,
    );
    expect(
      createIntakeRequestSchema.safeParse({ ...base, estimatedValue: '125000000' }).success,
    ).toBe(true);
    expect(
      updateIntakeRequestSchema.safeParse({ expectedUpdatedAt: '2026-12-01T00:00:00.000Z' })
        .success,
    ).toBe(true);
  });
});
