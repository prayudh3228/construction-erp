import { z } from 'zod';
import { formatINR, multiply, type Paise, rupees, sum, toPaiseString } from '../money/money.js';
import { divRound, parseDecimal } from '../money/rounding.js';
import { IMPORT_NUMBER_TOO_LONG } from '../parties/import.js';

/**
 * Bill of quantities (Phase 7). A project's BOQ is kept as numbered revisions (R0, R1, ...).
 * A revision is a draft until someone with the documents APPROVE permission approves it; then it
 * is the project's current BOQ and can no longer change (the database refuses), and the one it
 * replaces becomes superseded. A new revision starts as a copy of an earlier one, or from an
 * Excel import.
 *
 * Lines are headings (section titles, levels 1 to 3) or items (description, unit, quantity and,
 * for people allowed to see tender pricing, a rate). Amount = quantity x rate, rounded half up to
 * the paisa once per line; heading and grand totals add the rounded line amounts.
 *
 * Rates and amounts are tender pricing (a sensitive module): the API leaves them out unless the
 * user holds tender_pricing VIEW and asks for them, and records each such look in the audit log.
 */

export const BOQ_ERROR_CODES = {
  notFound: 'BOQ_NOT_FOUND',
  itemNotFound: 'BOQ_ITEM_NOT_FOUND',
  locked: 'BOQ_LOCKED',
  stale: 'BOQ_CHANGED_SINCE_READ',
  approveRefused: 'BOQ_APPROVE_REFUSED',
  importRefused: 'BOQ_IMPORT_REFUSED',
  ratesForbidden: 'BOQ_RATES_FORBIDDEN',
} as const;

export const BOQ_STATUSES = ['draft', 'approved', 'superseded'] as const;
export const boqStatusSchema = z.enum(BOQ_STATUSES);
export type BoqStatus = z.infer<typeof boqStatusSchema>;
export const BOQ_STATUS_LABELS: Record<BoqStatus, string> = {
  draft: 'Draft',
  approved: 'Current (approved)',
  superseded: 'Superseded',
};

export const BOQ_LINE_KINDS = ['heading', 'item'] as const;
export type BoqLineKind = (typeof BOQ_LINE_KINDS)[number];

export const BOQ_MAX_ROWS = 5000;
export const BOQ_HEADING_MAX_LEVEL = 3;
export const BOQ_DESCRIPTION_MAX = 2000;
export const BOQ_ITEM_REF_MAX = 30;
export const BOQ_UNIT_MAX = 20;
/** Quantities keep three decimals (NUMERIC(15,3)). */
export const BOQ_QUANTITY_DECIMALS = 3;
const QUANTITY_MAX_UNITS = 999_999_999_999n; // 999,999,999.999 in thousandths
/** A rate or a line amount is at most 10^15 paise (₹1 lakh crore). */
/** Largest rate or line amount (₹1 lakh crore in paise); keeps every total inside bigint. */
export const BOQ_AMOUNT_MAX_PAISE = 10n ** 15n;
const AMOUNT_MAX_PAISE = BOQ_AMOUNT_MAX_PAISE;
/** A line amount in the file may differ from quantity x rate by this much before a warning. */
export const BOQ_AMOUNT_TOLERANCE_PAISE = 100n;

export const boqRevisionLabel = (revision: number): string => `R${revision}`;

// ---------------------------------------------------------------------------------------------
// Units: the common ways of writing a unit, read as one plain form. Anything else is kept as typed.

const UNIT_SYNONYMS: Record<string, string> = {
  cum: 'cum',
  cumt: 'cum',
  cm: 'cum',
  m3: 'cum',
  'cu m': 'cum',
  'cubic metre': 'cum',
  'cubic meter': 'cum',
  'cubic metres': 'cum',
  sqm: 'sqm',
  sqmt: 'sqm',
  m2: 'sqm',
  'sq m': 'sqm',
  'sq mt': 'sqm',
  'square metre': 'sqm',
  'square meter': 'sqm',
  sqft: 'sqft',
  sft: 'sqft',
  'sq ft': 'sqft',
  cft: 'cft',
  'cu ft': 'cft',
  m: 'm',
  mtr: 'm',
  mtrs: 'm',
  metre: 'm',
  meter: 'm',
  metres: 'm',
  rmt: 'rmt',
  rm: 'rmt',
  'running metre': 'rmt',
  'running meter': 'rmt',
  nos: 'nos',
  no: 'nos',
  nr: 'nos',
  number: 'nos',
  numbers: 'nos',
  each: 'nos',
  ea: 'nos',
  pcs: 'nos',
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  mt: 'MT',
  tonne: 'MT',
  tonnes: 'MT',
  ton: 'MT',
  tons: 'MT',
  t: 'MT',
  quintal: 'qtl',
  qtl: 'qtl',
  ls: 'LS',
  'lump sum': 'LS',
  lumpsum: 'LS',
  job: 'LS',
  ltr: 'ltr',
  litre: 'ltr',
  liter: 'ltr',
  l: 'ltr',
  bag: 'bag',
  bags: 'bag',
  day: 'day',
  days: 'day',
  month: 'month',
  months: 'month',
  hour: 'hr',
  hours: 'hr',
  hr: 'hr',
  hrs: 'hr',
  set: 'set',
  sets: 'set',
  pair: 'pair',
};

/** A unit in its plain form: "Cu.M." -> "cum", "Sq. mtr" -> "sqm", "Nos." -> "nos". */
export function normalizeUnit(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[.]/g, ' ').replace(/\s+/g, ' ').trim();
  return UNIT_SYNONYMS[key] ?? UNIT_SYNONYMS[key.replace(/ /g, '')] ?? raw.trim();
}

// ---------------------------------------------------------------------------------------------
// Import layout

export const BOQ_IMPORT_COLUMNS = [
  {
    key: 'itemRef',
    header: 'Item no',
    aliases: [
      'item',
      'item no',
      'item number',
      'item ref',
      'item code',
      'sl no',
      's no',
      'sr no',
      'serial no',
      'sno',
      'slno',
      'srno',
      'no',
      'boq ref',
      'ref',
    ],
  },
  {
    key: 'description',
    header: 'Description',
    aliases: [
      'description of item',
      'description of work',
      'description of items',
      'item description',
      'particulars',
      'specification',
      'details',
      'name of item',
      'work description',
    ],
  },
  {
    key: 'unit',
    header: 'Unit',
    aliases: ['units', 'uom', 'u o m', 'unit of measurement', 'unit of measure'],
  },
  {
    key: 'quantity',
    header: 'Quantity',
    aliases: ['qty', 'quantities', 'boq qty', 'tender qty', 'estimated quantity', 'approx qty'],
  },
  {
    key: 'rate',
    header: 'Rate',
    aliases: ['unit rate', 'rate in figures', 'quoted rate', 'rate per unit', 'basic rate'],
  },
  {
    key: 'amount',
    header: 'Amount',
    aliases: ['total', 'total amount', 'value', 'amount in figures', 'total value'],
  },
  {
    key: 'costCode',
    header: 'Cost code',
    aliases: ['costcode', 'cost head', 'cost centre code', 'cost center code'],
  },
] as const;

export type BoqImportColumn = (typeof BOQ_IMPORT_COLUMNS)[number]['key'];
export const BOQ_IMPORT_COLUMN_KEYS = BOQ_IMPORT_COLUMNS.map((c) => c.key) as BoqImportColumn[];
export const BOQ_IMPORT_REQUIRED: readonly BoqImportColumn[] = ['description', 'unit', 'quantity'];

/** "Rate (Rs.)" -> "rate", "Qty." -> "qty", "Sl. No." -> "sl no". */
function headerKey(cell: unknown): string {
  return String(cell ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Which column key each header cell means (null for unused columns); each key used once. */
export function mapBoqHeader(cells: readonly unknown[]): (BoqImportColumn | null)[] {
  const used = new Set<BoqImportColumn>();
  return cells.map((cell) => {
    const h = headerKey(cell);
    if (!h) return null;
    const col = BOQ_IMPORT_COLUMNS.find(
      (c) => headerKey(c.header) === h || (c.aliases as readonly string[]).includes(h),
    );
    if (!col || used.has(col.key)) return null;
    used.add(col.key);
    return col.key;
  });
}

/** How far down a sheet the header row may be (BOQs often start with a title block). */
export const BOQ_HEADER_SEARCH_ROWS = 30;

/** A number cell as plain decimal text, without float noise (0.1 + 0.2 -> "0.3"). */
export function boqNumberText(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (Number.isInteger(n) && Math.abs(n) > 999_999_999_999_999) return IMPORT_NUMBER_TOO_LONG;
  const clean = Number(n.toPrecision(15));
  let text = String(clean);
  if (/e/i.test(text)) {
    text = Math.abs(clean) < 1 ? clean.toFixed(12) : clean.toFixed(0);
    if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  }
  return text;
}

/** A cell as text: numbers without float noise, everything else trimmed; empty as ''. */
export function boqCellText(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return boqNumberText(cell);
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  if (typeof cell === 'boolean') return cell ? 'Yes' : 'No';
  const text = String(cell).replace(/\s+/g, ' ').trim();
  // Our CSV export guards text starting with = + - @ with an apostrophe; take it off again.
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
}

export type BoqImportRow = Partial<Record<BoqImportColumn, string>>;

export interface BoqSheetRows {
  /** Spreadsheet row number of the header (1-based), or null when none was found. */
  headerLine: number | null;
  header: (BoqImportColumn | null)[];
  rows: { line: number; values: BoqImportRow }[];
}

/**
 * Finds the header row (the first of the top 30 rows naming a description and a quantity
 * column), then turns every row below it into import rows. Fully empty rows are dropped; `line`
 * is the spreadsheet row number, so reports point at the right line.
 */
export function boqRowsFromSheet(sheet: readonly (readonly unknown[])[]): BoqSheetRows {
  let headerIndex = -1;
  let header: (BoqImportColumn | null)[] = [];
  for (let i = 0; i < Math.min(sheet.length, BOQ_HEADER_SEARCH_ROWS); i += 1) {
    const mapped = mapBoqHeader(sheet[i] ?? []);
    if (mapped.includes('description') && mapped.includes('quantity')) {
      headerIndex = i;
      header = mapped;
      break;
    }
  }
  if (headerIndex < 0) return { headerLine: null, header: [], rows: [] };
  const rows: { line: number; values: BoqImportRow }[] = [];
  for (let i = headerIndex + 1; i < sheet.length; i += 1) {
    const cells = sheet[i] ?? [];
    const values: BoqImportRow = {};
    header.forEach((key, c) => {
      if (!key) return;
      const text = boqCellText(cells[c]);
      if (text) values[key] = text;
    });
    if (Object.keys(values).length) rows.push({ line: i + 1, values });
  }
  return { headerLine: headerIndex + 1, header, rows };
}

/** Missing required columns, as messages for the person importing. */
export function boqHeaderProblems(header: readonly (BoqImportColumn | null)[]): string[] {
  return BOQ_IMPORT_REQUIRED.filter((k) => !header.includes(k)).map((k) => {
    const label = BOQ_IMPORT_COLUMNS.find((c) => c.key === k)?.header ?? k;
    return `The sheet needs a "${label}" column in its header row.`;
  });
}

// ---------------------------------------------------------------------------------------------
// Reading quantities, rates and amounts

/** Text like "1,23,456.50", "₹ 1,200", "Rs. 45" as a plain decimal string, or null. */
function plainNumber(text: string): string | null {
  const t = text
    .replace(/₹|rs\.?|inr/gi, '')
    .replace(/[,\s]/g, '')
    .trim();
  return /^-?\d+(\.\d+)?$/.test(t) ? t.replace(/^(-?)0+(?=\d)/, '$1') : null;
}

export interface ParsedQuantity {
  /** Thousandths, exact. */
  units: bigint;
  /** "12.500" style (three decimals). */
  text: string;
  rounded: boolean;
}

/** A decimal string as thousandths, rounding half up beyond three decimals. */
export function quantityUnits(decimal: string): { units: bigint; rounded: boolean } {
  const { units, scale, decimals } = parseDecimal(decimal);
  if (decimals <= BOQ_QUANTITY_DECIMALS) {
    return { units: units * 10n ** BigInt(BOQ_QUANTITY_DECIMALS - decimals), rounded: false };
  }
  const exact = divRound(units * 1000n, scale);
  return { units: exact, rounded: exact * scale !== units * 1000n };
}

/** Thousandths as "12.500". */
export function quantityText(units: bigint): string {
  const negative = units < 0n;
  const m = negative ? -units : units;
  return `${negative ? '-' : ''}${m / 1000n}.${(m % 1000n).toString().padStart(3, '0')}`;
}

/** A quantity cell: zero or more, up to 999,999,999.999. */
export function parseQuantity(text: string): ParsedQuantity | string {
  const plain = plainNumber(text);
  if (plain === null) return `Quantity "${text}" is not a number.`;
  if (plain.startsWith('-')) return 'Quantity cannot be negative.';
  const { units, rounded } = quantityUnits(plain);
  if (units > QUANTITY_MAX_UNITS) return 'Quantity is too large.';
  return { units, text: quantityText(units), rounded };
}

/** A rupee cell as paise (half up beyond two decimals), zero or more. */
export function parseRupees(
  text: string,
  what: string,
): { paise: Paise; rounded: boolean } | string {
  const plain = plainNumber(text);
  if (plain === null) return `${what} "${text}" is not an amount.`;
  if (plain.startsWith('-')) return `${what} cannot be negative.`;
  const fraction = plain.split('.')[1] ?? '';
  const paise = rupees(plain, 'HALF_UP');
  if (paise > AMOUNT_MAX_PAISE) return `${what} is too large.`;
  return { paise, rounded: fraction.length > 2 && /[1-9]/.test(fraction.slice(2)) };
}

/** quantity x rate, rounded half up to the paisa. */
export function boqLineAmount(quantity: string, rate: Paise): Paise {
  return multiply(rate, quantity);
}

// ---------------------------------------------------------------------------------------------
// Checking import rows (the API runs this; the result is the import report)

/** Rows that are totals in the file, which the system works out itself. */
const TOTAL_LINE =
  /^(grand\s+total|sub[\s-]?total|total|carried\s+(forward|over)|brought\s+forward|c\/f|b\/f)\b/i;

export const BOQ_ROW_STATUSES = ['item', 'heading', 'skipped', 'error'] as const;
export type BoqRowStatus = (typeof BOQ_ROW_STATUSES)[number];

export interface BoqCheckedRow {
  line: number;
  status: BoqRowStatus;
  level: number | null;
  itemRef: string | null;
  description: string;
  unit: string | null;
  /** Three decimals. */
  quantity: string | null;
  /** Paise strings. */
  rate: string | null;
  amount: string | null;
  costCode: string | null;
  errors: string[];
  warnings: string[];
}

export interface BoqCheckOptions {
  /** Whether rates and amounts may be imported (tender_pricing CREATE). */
  allowRates: boolean;
  /** Whether the code can be booked to in this project (usable); undefined = unknown code. */
  costCode?: (code: string) => 'usable' | 'not_usable' | undefined;
}

/** A heading's level from its item number: "2" -> 1, "2.1" -> 2, "2.1.3" -> 3 (at most 3). */
export function headingLevel(itemRef: string | null): number {
  if (!itemRef) return 1;
  const parts = itemRef.split('.').filter((p) => p.trim() !== '');
  return Math.min(Math.max(parts.length, 1), BOQ_HEADING_MAX_LEVEL);
}

/**
 * Every row checked on its own and against the others (repeated item numbers). Pure, so the
 * import report reads the same in tests, the API and the screens.
 */
export function checkBoqRows(
  rows: readonly { line: number; values: BoqImportRow }[],
  options: BoqCheckOptions,
): BoqCheckedRow[] {
  const seenRefs = new Map<string, number>();
  return rows.map(({ line, values }) => {
    const v = (k: BoqImportColumn) => (values[k] ?? '').trim();
    const errors: string[] = [];
    const warnings: string[] = [];
    const itemRef = v('itemRef') || null;
    const description = v('description');
    const unitText = v('unit');
    const qtyText = v('quantity');
    const rateText = v('rate');
    const amountText = v('amount');
    const costCodeText = v('costCode') || null;
    const base = {
      line,
      itemRef,
      description,
      unit: null as string | null,
      quantity: null as string | null,
      rate: null as string | null,
      amount: null as string | null,
      costCode: costCodeText,
      level: null as number | null,
    };

    if (itemRef && itemRef.length > BOQ_ITEM_REF_MAX) {
      errors.push(`Item no is longer than ${BOQ_ITEM_REF_MAX} characters.`);
    }
    if (description.length > BOQ_DESCRIPTION_MAX) {
      errors.push(`Description is longer than ${BOQ_DESCRIPTION_MAX} characters.`);
    }

    // A total row of the file: the system adds up itself.
    if (!qtyText && !rateText && TOTAL_LINE.test(description)) {
      return {
        ...base,
        status: 'skipped' as const,
        errors: [],
        warnings: ['Total line in the file: the system works out totals itself.'],
      };
    }
    // Nothing but an item number (or a stray value) without a description and quantity.
    if (!description && !qtyText) {
      return {
        ...base,
        status: 'skipped' as const,
        errors: [],
        warnings: ['No description or quantity: line left out.'],
      };
    }
    // A heading: words without unit, quantity or rate.
    if (!qtyText && !unitText && !rateText) {
      if (amountText) warnings.push('Amount on a heading line is ignored.');
      return {
        ...base,
        status: errors.length ? ('error' as const) : ('heading' as const),
        level: headingLevel(itemRef),
        costCode: null,
        errors,
        warnings,
      };
    }

    // An item.
    if (!description) errors.push('Description is missing.');
    let unit: string | null = null;
    if (!unitText) errors.push('Unit is missing.');
    else if (unitText.length > BOQ_UNIT_MAX) {
      errors.push(`Unit is longer than ${BOQ_UNIT_MAX} characters.`);
    } else unit = normalizeUnit(unitText);

    let quantity: string | null = null;
    if (!qtyText) errors.push('Quantity is missing.');
    else {
      const q = parseQuantity(qtyText);
      if (typeof q === 'string') errors.push(q);
      else {
        quantity = q.text;
        if (q.rounded) warnings.push(`Quantity rounded to three decimals (${q.text}).`);
      }
    }

    let rate: Paise | null = null;
    let amount: Paise | null = null;
    if ((rateText || amountText) && !options.allowRates) {
      errors.push(
        'You may not import rates or amounts (tender pricing). Remove the Rate and Amount columns, or ask for access.',
      );
    } else {
      if (rateText) {
        const r = parseRupees(rateText, 'Rate');
        if (typeof r === 'string') errors.push(r);
        else {
          rate = r.paise;
          if (r.rounded) warnings.push('Rate rounded to the paisa.');
        }
      }
      if (rate !== null && quantity !== null) {
        amount = boqLineAmount(quantity, rate);
        if (amount > AMOUNT_MAX_PAISE) {
          errors.push('Amount is too large.');
          amount = null;
        }
      }
      if (amountText) {
        const a = parseRupees(amountText, 'Amount');
        if (typeof a === 'string') errors.push(a);
        else if (rate === null && !rateText) {
          warnings.push('Amount without a rate is ignored: enter the rate.');
        } else if (amount !== null) {
          const diff = a.paise > amount ? a.paise - amount : amount - a.paise;
          if (diff > BOQ_AMOUNT_TOLERANCE_PAISE) {
            warnings.push(
              `Amount in the file (${formatINR(a.paise)}) differs from quantity x rate (${formatINR(amount)}); quantity x rate is used.`,
            );
          }
        }
      }
    }

    if (costCodeText) {
      const state = options.costCode?.(costCodeText);
      if (state === undefined)
        errors.push(`There is no cost code ${costCodeText} in this project.`);
      else if (state === 'not_usable') {
        errors.push(`Cost code ${costCodeText} is a heading or switched off; use a code under it.`);
      }
    }

    if (itemRef) {
      const first = seenRefs.get(itemRef.toLowerCase());
      if (first !== undefined) warnings.push(`Item no ${itemRef} is also on line ${first}.`);
      else seenRefs.set(itemRef.toLowerCase(), line);
    }

    return {
      ...base,
      status: errors.length ? ('error' as const) : ('item' as const),
      unit,
      quantity,
      rate: rate === null ? null : toPaiseString(rate),
      amount: amount === null ? null : toPaiseString(amount),
      errors,
      warnings,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Totals

export interface BoqTotalLine {
  kind: BoqLineKind;
  level: number | null;
  amount: Paise | null;
}

/**
 * The grand total and each heading's total: a heading adds the items below it up to the next
 * heading of the same or a higher level (a smaller level number). Lines without an amount add
 * nothing. Index i of `headings` is the total for line i (null for items).
 */
export function boqTotals(lines: readonly BoqTotalLine[]): {
  total: Paise;
  headings: (Paise | null)[];
} {
  const headings: (Paise | null)[] = lines.map(() => null);
  const open: { index: number; level: number; items: Paise[] }[] = [];
  const items: Paise[] = [];
  const close = (level: number) => {
    while (open.length && open[open.length - 1]!.level >= level) {
      const h = open.pop()!;
      headings[h.index] = sum(h.items);
    }
  };
  lines.forEach((line, i) => {
    if (line.kind === 'heading') {
      const level = line.level ?? 1;
      close(level);
      open.push({ index: i, level, items: [] });
    } else if (line.amount !== null) {
      items.push(line.amount);
      for (const h of open) h.items.push(line.amount);
    }
  });
  close(0);
  return { total: sum(items), headings };
}

// ---------------------------------------------------------------------------------------------
// Requests and answers

const cellSchema = z.string().max(BOQ_DESCRIPTION_MAX + 100, 'A cell is too long.');

export const boqImportRequestSchema = z.object({
  projectId: z.uuid('Choose a project.'),
  /** Replace the lines of this draft; leave out to start a new draft revision. */
  boqId: z.uuid().optional(),
  title: z.string().trim().max(120).optional(),
  sourceFileName: z.string().trim().max(200).optional(),
  rows: z
    .array(
      z.object({
        line: z.number().int().min(1).max(1_000_000),
        values: z.partialRecord(
          z.enum(BOQ_IMPORT_COLUMN_KEYS as [BoqImportColumn, ...BoqImportColumn[]]),
          cellSchema,
        ),
      }),
    )
    .min(1, 'The sheet has no lines to import.')
    .max(BOQ_MAX_ROWS, `Import at most ${BOQ_MAX_ROWS} lines at a time.`),
  dryRun: z.boolean(),
  /** The draft's updatedAt when replacing its lines. */
  expectedUpdatedAt: z.iso.datetime().optional(),
});
export type BoqImportRequest = z.output<typeof boqImportRequestSchema>;

export const boqSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  revision: z.number().int(),
  title: z.string(),
  status: boqStatusSchema,
  sourceFileName: z.string().nullable(),
  note: z.string().nullable(),
  itemCount: z.number().int(),
  headingCount: z.number().int(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  approvedByName: z.string().nullable(),
  approvedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type BoqSummary = z.infer<typeof boqSummarySchema>;

export const boqImportResultSchema = z.object({
  dryRun: z.boolean(),
  rows: z.array(
    z.object({
      line: z.number().int(),
      status: z.enum(BOQ_ROW_STATUSES),
      level: z.number().int().nullable(),
      itemRef: z.string().nullable(),
      description: z.string(),
      unit: z.string().nullable(),
      quantity: z.string().nullable(),
      rate: z.string().nullable(),
      amount: z.string().nullable(),
      costCode: z.string().nullable(),
      errors: z.array(z.string()),
      warnings: z.array(z.string()),
    }),
  ),
  items: z.number().int(),
  headings: z.number().int(),
  skipped: z.number().int(),
  errors: z.number().int(),
  warnings: z.number().int(),
  /** Paise; null when the file has no rates. */
  total: z.string().nullable(),
  /** The saved revision (not on a dry run or when the file has errors). */
  boq: boqSummarySchema.nullable(),
});
export type BoqImportResult = z.infer<typeof boqImportResultSchema>;

export const boqItemViewSchema = z.object({
  id: z.string(),
  position: z.number().int(),
  kind: z.enum(BOQ_LINE_KINDS),
  level: z.number().int().nullable(),
  itemRef: z.string().nullable(),
  description: z.string(),
  unit: z.string().nullable(),
  quantity: z.string().nullable(),
  /** Paise strings, only when rates are shown. */
  rate: z.string().nullable(),
  amount: z.string().nullable(),
  costCodeId: z.string().nullable(),
  costCode: z.string().nullable(),
});
export type BoqItemView = z.infer<typeof boqItemViewSchema>;

export const boqDetailSchema = boqSummarySchema.extend({
  items: z.array(boqItemViewSchema),
  /** Whether this answer carries rates and amounts. */
  ratesShown: z.boolean(),
  /** Grand total (paise) when rates are shown. */
  total: z.string().nullable(),
});
export type BoqDetail = z.infer<typeof boqDetailSchema>;

export const boqQuerySchema = z.object({ projectId: z.uuid('Choose a project.') });
export const boqDetailQuerySchema = z.object({ rates: z.enum(['true', 'false']).optional() });

export const updateBoqRequestSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title.').max(120).optional(),
  note: z
    .string()
    .trim()
    .max(1000)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateBoqRequest = z.output<typeof updateBoqRequestSchema>;

const decimalText = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Use a number with at most three decimals.');

/** Change one line of a draft. Rates need tender_pricing EDIT. */
export const updateBoqItemRequestSchema = z.object({
  itemRef: z
    .string()
    .trim()
    .max(BOQ_ITEM_REF_MAX)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  description: z
    .string()
    .trim()
    .min(1, 'Enter the description.')
    .max(BOQ_DESCRIPTION_MAX)
    .optional(),
  level: z.number().int().min(1).max(BOQ_HEADING_MAX_LEVEL).optional(),
  unit: z.string().trim().min(1, 'Enter the unit.').max(BOQ_UNIT_MAX).optional(),
  quantity: decimalText.optional(),
  rate: z
    .string()
    .regex(/^\d{1,15}$/, 'Use a rate in paise.')
    .nullable()
    .optional(),
  costCodeId: z.uuid().nullable().optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export type UpdateBoqItemRequest = z.output<typeof updateBoqItemRequestSchema>;

export const approveBoqRequestSchema = z.object({ expectedUpdatedAt: z.iso.datetime() });
export const reviseBoqRequestSchema = z.object({
  title: z.string().trim().max(120).optional(),
});

/** The template (CSV, opens in Excel): headers and FAKE example lines. */
export function boqImportTemplateCsvRows(): string[][] {
  return [
    BOQ_IMPORT_COLUMNS.map((c) => c.header),
    ['1', 'Earthwork', '', '', '', '', ''],
    [
      '1.1',
      'Excavation in ordinary soil up to 1.5 m depth (example)',
      'cum',
      '250',
      '320',
      '80000',
      '',
    ],
    ['1.2', 'Backfilling with excavated earth (example)', 'cum', '120.5', '145', '17472.50', ''],
    ['2', 'Concrete work', '', '', '', '', ''],
    ['2.1', 'PCC 1:4:8 below foundations (example)', 'cum', '35', '5600', '196000', ''],
    ['', 'Total', '', '', '', '293472.50', ''],
  ];
}
