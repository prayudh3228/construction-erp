import { z } from 'zod';
import { INDIAN_STATES } from '../settings/company.js';
import {
  CONSTITUTION_LABELS,
  CONSTITUTIONS,
  type Constitution,
  GST_REGISTRATION_LABELS,
  GST_REGISTRATIONS,
  type GstRegistration,
  nameKey,
  PARTY_IMPORT_MAX_ROWS,
} from './parties.js';

/**
 * Bulk import of parties from Excel or CSV (Phase 6). The browser reads the file and maps the
 * header row to these column keys; the API checks every row and either reports (dry run) or
 * saves all good rows in one go. The export uses the same columns, so a file exported here
 * can be edited and imported again (rows whose names already exist are reported as duplicates).
 */

export const PARTY_IMPORT_COLUMNS = [
  { key: 'tallyName', header: 'Tally ledger name', aliases: ['ledger name', 'tally name'] },
  {
    key: 'legalName',
    header: 'Legal name',
    aliases: ['gst name', 'legal/gst name', 'legal name (gst)'],
  },
  { key: 'group', header: 'Group', aliases: ['under', 'party group', 'tally group'] },
  { key: 'creditor', header: 'Creditor', aliases: ['is creditor'] },
  { key: 'debtor', header: 'Debtor', aliases: ['is debtor'] },
  { key: 'constitution', header: 'Constitution', aliases: ['type of party', 'entity type'] },
  {
    key: 'gstRegistration',
    header: 'GST registration',
    aliases: ['registration type', 'gst type'],
  },
  { key: 'gstin', header: 'GSTIN', aliases: ['gstin/uin', 'gst number', 'gst no'] },
  { key: 'pan', header: 'PAN', aliases: ['pan number', 'pan no', 'it pan'] },
  { key: 'address', header: 'Address', aliases: [] },
  { key: 'city', header: 'City', aliases: [] },
  { key: 'state', header: 'State', aliases: ['state name', 'state code'] },
  { key: 'pinCode', header: 'PIN code', aliases: ['pin', 'pincode', 'postal code'] },
  { key: 'contactPerson', header: 'Contact person', aliases: ['contact'] },
  { key: 'phone', header: 'Phone', aliases: ['mobile', 'phone number', 'mobile number'] },
  { key: 'email', header: 'Email', aliases: ['e-mail', 'email id'] },
  {
    key: 'creditPeriodDays',
    header: 'Credit period (days)',
    aliases: ['credit days', 'credit period'],
  },
  { key: 'tdsCategory', header: 'TDS category', aliases: ['tds', 'nature of payment'] },
  { key: 'notes', header: 'Notes', aliases: ['remarks'] },
  {
    key: 'bankAccountName',
    header: 'Bank account name',
    aliases: ['account holder', 'account name'],
  },
  {
    key: 'bankAccountNumber',
    header: 'Bank account number',
    aliases: ['account number', 'a/c no', 'account no'],
  },
  { key: 'bankIfsc', header: 'IFSC', aliases: ['ifsc code'] },
  { key: 'bankName', header: 'Bank name', aliases: ['bank'] },
  { key: 'bankBranch', header: 'Bank branch', aliases: ['branch'] },
] as const;

export type PartyImportColumn = (typeof PARTY_IMPORT_COLUMNS)[number]['key'];
export const PARTY_IMPORT_COLUMN_KEYS = PARTY_IMPORT_COLUMNS.map(
  (c) => c.key,
) as PartyImportColumn[];
export const PARTY_BANK_COLUMNS: readonly PartyImportColumn[] = [
  'bankAccountName',
  'bankAccountNumber',
  'bankIfsc',
  'bankName',
  'bankBranch',
];

const headerKey = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Which column key each header cell means (null for columns we do not use). Matching ignores
 * case and spacing and accepts a few common alternative headings. A key is used once: a second
 * column with the same meaning is ignored.
 */
export function mapPartyImportHeader(cells: readonly unknown[]): (PartyImportColumn | null)[] {
  const used = new Set<PartyImportColumn>();
  return cells.map((cell) => {
    const h = headerKey(String(cell ?? ''));
    if (!h) return null;
    const col = PARTY_IMPORT_COLUMNS.find(
      (c) => headerKey(c.header) === h || (c.aliases as readonly string[]).includes(h),
    );
    if (!col || used.has(col.key)) return null;
    used.add(col.key);
    return col.key;
  });
}

/** What a number too long for Excel turns into (fails every number check, with a hint). */
export const IMPORT_NUMBER_TOO_LONG = 'number too long for Excel: format this column as Text';

/** A cell as text: numbers without exponent or float noise, dates as ISO, empty as ''. */
export function importCellText(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') {
    // Excel keeps 15 significant digits: a longer number (16 digits or more) (an account number typed as a number)
    // has already lost digits, so it becomes a note that fails validation instead of saving
    // wrong digits. Format such columns as Text in Excel.
    if (Number.isInteger(cell) && Math.abs(cell) > 999_999_999_999_999)
      return IMPORT_NUMBER_TOO_LONG;
    return String(cell);
  }
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  if (typeof cell === 'boolean') return cell ? 'Yes' : 'No';
  const text = String(cell).trim();
  // Our CSV export puts an apostrophe before text starting with = + - @ (so Excel never runs
  // it); take it off again, so an exported phone like +91 ... comes back as it was.
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
}

export type PartyImportRow = Partial<Record<PartyImportColumn, string>>;

/**
 * Sheet rows (header first) to import rows. Fully empty rows are dropped; `line` keeps the
 * spreadsheet row number (header = 1) so reports point at the right line.
 */
export function partyImportRowsFromSheet(sheet: readonly (readonly unknown[])[]): {
  header: (PartyImportColumn | null)[];
  rows: { line: number; values: PartyImportRow }[];
} {
  const [first = [], ...rest] = sheet;
  const header = mapPartyImportHeader(first);
  const rows: { line: number; values: PartyImportRow }[] = [];
  rest.forEach((cells, i) => {
    const values: PartyImportRow = {};
    header.forEach((key, c) => {
      if (!key) return;
      const text = importCellText(cells[c]);
      if (text) values[key] = text;
    });
    if (Object.keys(values).length) rows.push({ line: i + 2, values });
  });
  return { header, rows };
}

/** Columns that must be in the header row. */
export const PARTY_IMPORT_REQUIRED: readonly PartyImportColumn[] = [
  'tallyName',
  'legalName',
  'group',
];

const cellSchema = z.string().max(1000, 'A cell has more than 1,000 characters.');

export const partyImportRequestSchema = z.object({
  rows: z
    .array(
      z.object({
        line: z.number().int().min(2).max(1_000_000),
        values: z.partialRecord(
          z.enum(PARTY_IMPORT_COLUMN_KEYS as [PartyImportColumn, ...PartyImportColumn[]]),
          cellSchema,
        ),
      }),
    )
    .min(1, 'The file has no rows to import.')
    .max(
      PARTY_IMPORT_MAX_ROWS,
      `Import at most ${PARTY_IMPORT_MAX_ROWS} rows at a time; split the file.`,
    ),
  /** Check only; save nothing. */
  dryRun: z.boolean(),
  /** Lines whose possible duplicates the user looked at and wants imported anyway. */
  acceptDuplicateLines: z.array(z.number().int()).max(PARTY_IMPORT_MAX_ROWS).optional(),
});
export type PartyImportRequest = z.output<typeof partyImportRequestSchema>;

export const PARTY_IMPORT_STATUSES = ['ready', 'error', 'duplicate', 'created', 'skipped'] as const;
export type PartyImportStatus = (typeof PARTY_IMPORT_STATUSES)[number];

export const partyImportResultSchema = z.object({
  dryRun: z.boolean(),
  rows: z.array(
    z.object({
      line: z.number().int(),
      tallyName: z.string(),
      status: z.enum(PARTY_IMPORT_STATUSES),
      errors: z.array(z.string()),
      duplicates: z.array(z.string()),
      partyId: z.string().nullable(),
    }),
  ),
  ready: z.number().int(),
  errors: z.number().int(),
  duplicates: z.number().int(),
  created: z.number().int(),
  skipped: z.number().int(),
});
export type PartyImportResult = z.infer<typeof partyImportResultSchema>;

// ---------------------------------------------------------------------------------------------
// Reading cell values (shared so the template and the API agree)

/** Yes/No cells: Yes, Y, True, 1 and No, N, False, 0 (any case). Empty: null. */
export function parseYesNo(text: string | undefined): boolean | null | 'invalid' {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return null;
  if (['yes', 'y', 'true', '1'].includes(t)) return true;
  if (['no', 'n', 'false', '0'].includes(t)) return false;
  return 'invalid';
}

function byLabelOrKey<K extends string>(
  text: string,
  keys: readonly K[],
  labels: Record<K, string>,
  extra: Record<string, K> = {},
): K | null {
  const t = nameKey(text);
  return (
    keys.find((k) => k === t || nameKey(labels[k]) === t) ?? (extra[t] as K | undefined) ?? null
  );
}

export function parseConstitution(text: string): Constitution | null {
  return byLabelOrKey(text, CONSTITUTIONS, CONSTITUTION_LABELS, {
    proprietor: 'individual',
    proprietorship: 'individual',
    'sole proprietor': 'individual',
    partnership: 'firm',
    'private limited': 'company',
    'public limited': 'company',
    society: 'trust',
  });
}

export function parseGstRegistration(text: string): GstRegistration | null {
  return byLabelOrKey(text, GST_REGISTRATIONS, GST_REGISTRATION_LABELS, {
    registered: 'regular',
    'regular registration': 'regular',
    consumer: 'unregistered',
    'unregistered/consumer': 'unregistered',
  });
}

/** A state by GST code ("27", "7" for 07) or by name (any case). */
export function parseStateCode(text: string): string | null {
  const t = text.trim();
  if (/^[0-9]{1,2}$/.test(t)) {
    const code = t.padStart(2, '0');
    return INDIAN_STATES.some((s) => s.code === code) ? code : null;
  }
  const k = nameKey(t);
  return INDIAN_STATES.find((s) => nameKey(s.name) === k)?.code ?? null;
}

/** The template file (CSV, opens in Excel): headers and one FAKE example row. */
export function partyImportTemplateCsvRows(): string[][] {
  return [
    PARTY_IMPORT_COLUMNS.map((c) => c.header),
    [
      'Demo Steel Traders',
      'Demo Steel Traders Private Limited',
      'Sundry Creditors',
      'Yes',
      'No',
      'Company',
      'Unregistered or consumer',
      '',
      '',
      '12 Example Road',
      'Pune',
      'Maharashtra',
      '411001',
      'A. Example',
      '9800000000',
      'accounts@example.com',
      '30',
      '',
      'Example only: delete this row',
      '',
      '',
      '',
      '',
      '',
    ],
  ];
}
