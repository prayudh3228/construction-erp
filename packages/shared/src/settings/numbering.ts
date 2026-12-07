import { z } from 'zod';
import { type ModuleKey } from '../access/modules.js';
import { type IsoDate, financialYearOf } from '../dates/dates.js';

/**
 * Numbering series: how each kind of document is numbered (PO/2026-27/0001). One series per
 * document type; the document types are fixed in code (later phases add theirs here), the
 * pattern, padding, reset and starting number are company settings.
 *
 * Pattern tokens:
 *   {FY}      financial year, long form    2026-27
 *   {FYS}     financial year, short form   26-27
 *   {PROJECT} project code                 RIV-01
 *   {SEQ:n}   running number, padded to n digits (1 to 9); {SEQ} = no padding
 * Everything else is copied as written. Exactly one {SEQ} is required.
 */

export interface DocumentTypeInfo {
  key: string;
  label: string;
  /** The module whose documents use the series (for later phases). */
  module: ModuleKey;
  defaultPattern: string;
  defaultReset: NumberingReset;
  defaultScope: NumberingScope;
  /**
   * A tax invoice or note under GST: numbers must be unique in the financial year, at most 16
   * characters, and use only letters, digits, "-" and "/" (verify with the company's CA).
   */
  gstDocument?: boolean;
  /** The phase that starts issuing these numbers. */
  phase: number;
}

export const NUMBERING_RESETS = ['yearly', 'never'] as const;
export type NumberingReset = (typeof NUMBERING_RESETS)[number];
export const NUMBERING_SCOPES = ['company', 'project'] as const;
export type NumberingScope = (typeof NUMBERING_SCOPES)[number];

export const DOCUMENT_TYPES: readonly DocumentTypeInfo[] = [
  doc('intake', 'Project intake (enquiry)', 'documents', 'INT/{FY}/{SEQ:4}', 'company', 7),
  doc(
    'indent',
    'Indent (material request)',
    'indents',
    'IND/{PROJECT}/{FY}/{SEQ:4}',
    'project',
    10,
  ),
  doc('rfq', 'Request for quotation', 'rfqs', 'RFQ/{FY}/{SEQ:4}', 'company', 11),
  doc('purchase_order', 'Purchase order', 'purchase_orders', 'PO/{FY}/{SEQ:4}', 'company', 12),
  doc('goods_receipt', 'Goods receipt note', 'stock', 'GRN/{PROJECT}/{FY}/{SEQ:4}', 'project', 13),
  doc('material_issue', 'Material issue', 'stock', 'MI/{PROJECT}/{FY}/{SEQ:4}', 'project', 14),
  doc('stock_transfer', 'Site-to-site transfer', 'stock', 'TRF/{FY}/{SEQ:4}', 'company', 14),
  doc('hire_agreement', 'Hire agreement', 'hire', 'HIRE/{FY}/{SEQ:4}', 'company', 15),
  doc(
    'vendor_bill',
    'Vendor bill (our reference)',
    'bills_payments',
    'BILL/{FY}/{SEQ:5}',
    'company',
    16,
  ),
  doc('payment_voucher', 'Payment voucher', 'bills_payments', 'PV/{FY}/{SEQ:5}', 'company', 16),
  doc('receipt_voucher', 'Receipt voucher', 'bills_payments', 'RV/{FY}/{SEQ:5}', 'company', 16),
  doc('debit_note', 'Debit note', 'bills_payments', 'DN/{FYS}/{SEQ:4}', 'company', 16, true),
  doc('credit_note', 'Credit note', 'bills_payments', 'CN/{FYS}/{SEQ:4}', 'company', 16, true),
  doc('journal', 'Journal voucher', 'journals', 'JV/{FY}/{SEQ:5}', 'company', 17),
  doc(
    'site_fund_voucher',
    'Site fund voucher',
    'site_funds',
    'SFV/{PROJECT}/{FY}/{SEQ:4}',
    'project',
    21,
  ),
  doc('work_order', 'Labour work order', 'labour_contractors', 'WO/{FY}/{SEQ:4}', 'company', 25),
  doc(
    'sales_invoice',
    'Tax invoice (sales and running bills)',
    'sales',
    'INV/{FYS}/{SEQ:5}',
    'company',
    30,
    true,
  ),
  doc('booking', 'Unit booking', 'sales', 'BKG/{PROJECT}/{SEQ:4}', 'project', 30, false, 'never'),
];

function doc(
  key: string,
  label: string,
  module: ModuleKey,
  defaultPattern: string,
  defaultScope: NumberingScope,
  phase: number,
  gstDocument = false,
  defaultReset: NumberingReset = 'yearly',
): DocumentTypeInfo {
  return { key, label, module, defaultPattern, defaultScope, defaultReset, phase, gstDocument };
}

export const DOCUMENT_TYPE_KEYS = DOCUMENT_TYPES.map((d) => d.key);

export function getDocumentType(key: string): DocumentTypeInfo | undefined {
  return DOCUMENT_TYPES.find((d) => d.key === key);
}

/** GST rule for invoice numbers (verify with the company's CA before go-live). */
export const GST_NUMBER_MAX_LENGTH = 16;
/** Project codes are at most this long (Phase 5 enforces it on the project master). */
export const PROJECT_CODE_MAX_LENGTH = 12;
/** The running number is checked as if it had grown to at least this many digits. */
const SEQ_WIDTH_FOR_CHECK = 5;

const TOKEN = /\{([A-Z]+)(?::(\d+))?\}/g;

export interface NumberParts {
  date: IsoDate;
  sequence: number;
  projectCode?: string | undefined;
}

/** The number for a pattern, date, running number and project. Assumes a valid pattern. */
export function formatDocumentNumber(pattern: string, parts: NumberParts): string {
  const fy = financialYearOf(parts.date);
  return pattern.replace(TOKEN, (_whole, name: string, width?: string) => {
    switch (name) {
      case 'FY':
        return fy.label;
      case 'FYS':
        return `${String(fy.startYear % 100).padStart(2, '0')}-${String((fy.startYear + 1) % 100).padStart(2, '0')}`;
      case 'PROJECT':
        if (!parts.projectCode) throw new RangeError('This series needs a project.');
        return parts.projectCode;
      case 'SEQ':
        return String(parts.sequence).padStart(width ? Number(width) : 0, '0');
      default:
        throw new RangeError(`Unknown token {${name}}`);
    }
  });
}

/** The counter a number comes from: per financial year (or ever), per project (or company). */
export function counterPeriod(reset: NumberingReset, date: IsoDate): string {
  return reset === 'yearly' ? financialYearOf(date).label : 'all';
}

export interface SeriesShape {
  pattern: string;
  reset: NumberingReset;
  scope: NumberingScope;
}

/** Everything wrong with a series, in words for the settings screen. Empty when fine. */
export function numberingProblems(series: SeriesShape, gstDocument = false): string[] {
  const problems: string[] = [];
  const { pattern } = series;
  const tokens = [...pattern.matchAll(TOKEN)];
  const names = tokens.map((t) => t[1]);
  for (const t of tokens) {
    if (!['FY', 'FYS', 'PROJECT', 'SEQ'].includes(t[1]!)) {
      problems.push(`{${t[1]}} is not a known part. Use {FY}, {FYS}, {PROJECT} or {SEQ:4}.`);
    } else if (t[2] !== undefined && t[1] !== 'SEQ') {
      problems.push(`Only {SEQ} takes a number of digits.`);
    } else if (t[1] === 'SEQ' && t[2] !== undefined && (Number(t[2]) < 1 || Number(t[2]) > 9)) {
      problems.push('The running number can be padded to 1 to 9 digits.');
    }
  }
  const literal = pattern.replace(TOKEN, '');
  if (/[{}]/.test(literal)) problems.push('Braces { } are only for the parts like {SEQ:4}.');
  const seqCount = names.filter((n) => n === 'SEQ').length;
  if (seqCount !== 1)
    problems.push('The pattern needs exactly one running number, {SEQ} or {SEQ:4}.');
  if (series.reset === 'yearly' && !names.some((n) => n === 'FY' || n === 'FYS')) {
    problems.push(
      'A series that restarts every financial year needs {FY} or {FYS}, or numbers would repeat.',
    );
  }
  if (series.scope === 'project' && !names.includes('PROJECT')) {
    problems.push('A series counted per project needs {PROJECT}, or numbers would repeat.');
  }
  if (gstDocument) {
    if (/[^A-Za-z0-9/-]/.test(literal)) {
      problems.push('GST invoice numbers may only use letters, digits, "-" and "/".');
    }
    const longest = worstCaseLength(pattern);
    if (longest > GST_NUMBER_MAX_LENGTH) {
      problems.push(
        `GST invoice numbers may be at most ${GST_NUMBER_MAX_LENGTH} characters; this pattern can reach ${longest}.`,
      );
    }
  } else if (/[^A-Za-z0-9/\-_.]/.test(literal)) {
    problems.push('Use only letters, digits and / - _ . between the parts.');
  }
  if (pattern.length > 60) problems.push('The pattern is too long (60 characters at most).');
  return problems;
}

/** The longest number a pattern can produce (running number up to 5 digits, longest project code). */
export function worstCaseLength(pattern: string): number {
  return pattern.replace(TOKEN, (_w, name: string, width?: string) => {
    switch (name) {
      case 'FY':
        return 'x'.repeat(7);
      case 'FYS':
        return 'x'.repeat(5);
      case 'PROJECT':
        return 'x'.repeat(PROJECT_CODE_MAX_LENGTH);
      case 'SEQ':
        return 'x'.repeat(Math.max(width ? Number(width) : 0, SEQ_WIDTH_FOR_CHECK));
      default:
        return '';
    }
  }).length;
}

/** A numbering series as the settings screen shows it (GET /api/admin/numbering). */
export interface NumberingSeries {
  key: string;
  label: string;
  gstDocument: boolean;
  phase: number;
  pattern: string;
  reset: NumberingReset;
  scope: NumberingScope;
  /** First running number of each new counter (new year, new project). */
  startAt: number;
  /** Numbers issued so far, all counters together. */
  issuedCount: number;
  /** What the next number would look like today (for a sample project when per project). */
  nextPreview: string;
  updatedAt: string;
}

export const updateNumberingRequestSchema = z.object({
  pattern: z.string().trim().min(1, 'Enter a pattern.').max(60),
  reset: z.enum(NUMBERING_RESETS),
  scope: z.enum(NUMBERING_SCOPES),
  startAt: z.coerce.number().int().min(1).max(999_999_999),
});
export type UpdateNumberingRequest = z.infer<typeof updateNumberingRequestSchema>;

export const NUMBERING_ERROR_CODES = {
  seriesNotFound: 'NUMBERING_SERIES_NOT_FOUND',
  invalidSeries: 'NUMBERING_SERIES_INVALID',
  projectRequired: 'NUMBERING_PROJECT_REQUIRED',
  tooLong: 'NUMBERING_NUMBER_TOO_LONG',
  exhausted: 'NUMBERING_NUMBERS_USED',
} as const;
