import { z } from 'zod';
import {
  GSTIN_PATTERN,
  INDIAN_STATES,
  isValidGstin,
  PAN_PATTERN,
  PIN_CODE_PATTERN,
  stateName,
} from '../settings/company.js';

/**
 * Party master (Phase 6): the vendors, sub-contractors, consultants, clients and customers the
 * company deals with. One record per party with roles (creditor, debtor or both), as in Tally
 * (A5). Each party sits in one Tally-style group under Sundry Creditors or Sundry Debtors.
 *
 * Two names: the Tally ledger name (unique, what Tally and our screens show) and the legal name
 * (as on the GST registration or PAN, what goes on documents).
 */

export const PARTY_ERROR_CODES = {
  notFound: 'PARTY_NOT_FOUND',
  stale: 'PARTY_CHANGED_SINCE_READ',
  tallyNameTaken: 'PARTY_TALLY_NAME_TAKEN',
  gstinTaken: 'PARTY_GSTIN_TAKEN',
  possibleDuplicate: 'PARTY_POSSIBLE_DUPLICATE',
  merged: 'PARTY_MERGED',
  mergeRefused: 'PARTY_MERGE_REFUSED',
  deleteRefused: 'PARTY_DELETE_REFUSED',
  badGroup: 'PARTY_BAD_GROUP',
  importRefused: 'PARTY_IMPORT_REFUSED',
  groupNotFound: 'PARTY_GROUP_NOT_FOUND',
  groupNameTaken: 'PARTY_GROUP_NAME_TAKEN',
  groupLocked: 'PARTY_GROUP_LOCKED',
  groupInUse: 'PARTY_GROUP_IN_USE',
  bankAccountNotFound: 'BANK_ACCOUNT_NOT_FOUND',
  clientNotUsable: 'PARTY_NOT_USABLE_AS_CLIENT',
} as const;

// ---------------------------------------------------------------------------------------------
// Groups (Tally-style)

/** What a group holds: money the company owes (creditors) or is owed (debtors). */
export const PARTY_NATURES = ['creditor', 'debtor'] as const;
export type PartyNature = (typeof PARTY_NATURES)[number];
export const PARTY_NATURE_LABELS: Record<PartyNature, string> = {
  creditor: 'Creditor',
  debtor: 'Debtor',
};

/** The two Tally primary groups every party group sits under. Inserted by the migration. */
export const PRIMARY_PARTY_GROUPS: Record<PartyNature, string> = {
  creditor: 'Sundry Creditors',
  debtor: 'Sundry Debtors',
};

/** Groups nest under a primary group, at most this many levels including the primary one. */
export const PARTY_GROUP_MAX_DEPTH = 4;

/** Names as Tally keeps them: trimmed, single spaces. */
export function tidyName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** For "same name" checks: case and spacing ignored. */
export function nameKey(value: string): string {
  return tidyName(value).toLowerCase();
}

const nameField = (label: string, max: number) =>
  z
    .string()
    .transform(tidyName)
    .pipe(
      z
        .string()
        .min(1, `Enter the ${label}.`)
        .max(max, `Use ${max} characters or fewer.`)
        // Tally refuses these in names, and they break its XML import.
        .refine((v) => !/[<>"\\]/.test(v), 'Do not use < > " or \\ in the name.'),
    );

export const createPartyGroupRequestSchema = z.object({
  name: nameField('group name', 80),
  parentId: z.uuid('Choose the group it sits under.'),
});
export type CreatePartyGroupRequest = z.output<typeof createPartyGroupRequestSchema>;

export const updatePartyGroupRequestSchema = z.object({
  name: nameField('group name', 80).optional(),
  active: z.boolean().optional(),
});
export type UpdatePartyGroupRequest = z.output<typeof updatePartyGroupRequestSchema>;

export const partyGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  nature: z.enum(PARTY_NATURES),
  parentId: z.string().nullable(),
  /** "Sundry Creditors / Materials / Steel", for pickers. */
  path: z.string(),
  depth: z.number().int(),
  /** A primary group (Sundry Creditors or Sundry Debtors): cannot be renamed or removed. */
  system: z.boolean(),
  active: z.boolean(),
  partyCount: z.number().int(),
});
export type PartyGroup = z.infer<typeof partyGroupSchema>;

/**
 * Work out each group's nature, path and depth from the flat list (parents first or not).
 * Groups whose chain is broken or loops are left out (the database prevents both).
 */
export function describePartyGroups<
  G extends { id: string; name: string; parentId: string | null; nature: PartyNature | null },
>(groups: readonly G[]): (G & { nature: PartyNature; path: string; depth: number })[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const out: (G & { nature: PartyNature; path: string; depth: number })[] = [];
  for (const g of groups) {
    const chain: G[] = [];
    let at: G | undefined = g;
    // The bound only guards against a loop (the database prevents them and limits depth).
    while (at && chain.length <= 50) {
      chain.unshift(at);
      at = at.parentId ? byId.get(at.parentId) : undefined;
    }
    const root = chain[0];
    if (!root || root.parentId !== null || !root.nature) continue;
    out.push({
      ...g,
      nature: root.nature,
      path: chain.map((c) => c.name).join(' / '),
      depth: chain.length,
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, 'en-IN'));
}

// ---------------------------------------------------------------------------------------------
// Party fields

/** Kind of legal person: decides the PAN's fourth letter and, later, TDS treatment. */
export const CONSTITUTIONS = [
  'individual',
  'huf',
  'firm',
  'llp',
  'company',
  'trust',
  'aop',
  'government',
  'other',
] as const;
export type Constitution = (typeof CONSTITUTIONS)[number];
export const CONSTITUTION_LABELS: Record<Constitution, string> = {
  individual: 'Individual or proprietor',
  huf: 'Hindu undivided family',
  firm: 'Partnership firm',
  llp: 'LLP',
  company: 'Company',
  trust: 'Trust or society',
  aop: 'Association of persons',
  government: 'Government body',
  other: 'Other',
};

/** The PAN's fourth letter for each constitution (income-tax PAN structure). */
const PAN_FOURTH_LETTER: Partial<Record<Constitution, readonly string[]>> = {
  individual: ['P'],
  huf: ['H'],
  firm: ['F'],
  llp: ['F'],
  company: ['C'],
  trust: ['T', 'A'],
  aop: ['A', 'B'],
  government: ['G', 'L', 'J'],
};

/**
 * A gentle warning when the PAN's fourth letter does not fit the constitution (for example a
 * company with a personal PAN). Not a hard rule: the form shows it and the user decides.
 */
export function panConstitutionWarning(
  pan: string | null | undefined,
  constitution: Constitution,
): string | null {
  const letters = PAN_FOURTH_LETTER[constitution];
  if (!pan || !PAN_PATTERN.test(pan) || !letters) return null;
  const fourth = pan[3]!;
  if (letters.includes(fourth)) return null;
  return `For the constitution "${CONSTITUTION_LABELS[constitution]}", the fourth letter of the PAN is usually "${letters.join('" or "')}"; this one has "${fourth}". Check the PAN and the constitution.`;
}

export const GST_REGISTRATIONS = ['regular', 'composition', 'unregistered', 'overseas'] as const;
export type GstRegistration = (typeof GST_REGISTRATIONS)[number];
export const GST_REGISTRATION_LABELS: Record<GstRegistration, string> = {
  regular: 'Registered (regular)',
  composition: 'Registered (composition)',
  unregistered: 'Unregistered or consumer',
  overseas: 'Overseas',
};
/** Registrations that come with a GSTIN. */
export function gstRegistrationNeedsGstin(r: GstRegistration): boolean {
  return r === 'regular' || r === 'composition';
}

export const BANK_ACCOUNT_NUMBER_PATTERN = /^[0-9]{6,20}$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const CREDIT_PERIOD_MAX_DAYS = 365;
/** One import file at most (bigger lists: split the file). */
export const PARTY_IMPORT_MAX_ROWS = 500;

const STATE_CODES = INDIAN_STATES.map((s) => s.code) as unknown as readonly [string, ...string[]];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer.`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const optionalCode = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .max(32)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .refine((v) => v === null || v === undefined || pattern.test(v), message);

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional()
  .refine(
    (v) => v === null || v === undefined || z.email().safeParse(v).success,
    'Enter a valid email address.',
  );

/** A TDS category key from the TDS categories setting (or none). */
export const TDS_CATEGORY_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

const partyFieldsSchema = z.object({
  tallyName: nameField('Tally ledger name', 120),
  legalName: nameField('legal name', 160),
  groupId: z.uuid('Choose a group.'),
  isCreditor: z.boolean(),
  isDebtor: z.boolean(),
  constitution: z.enum(CONSTITUTIONS, { error: 'Choose the constitution.' }),
  gstRegistration: z.enum(GST_REGISTRATIONS, { error: 'Choose the GST registration.' }),
  gstin: optionalCode(GSTIN_PATTERN, 'A GSTIN looks like 27ABCDE1234F1Z5 (15 characters).'),
  pan: optionalCode(PAN_PATTERN, 'A PAN looks like ABCDE1234F (10 characters).'),
  stateCode: z.enum(STATE_CODES, { error: 'Choose a state.' }).nullable().optional(),
  address: optionalText(300),
  city: optionalText(60),
  pinCode: optionalCode(PIN_CODE_PATTERN, 'A PIN code is 6 digits, not starting with 0.'),
  contactPerson: optionalText(80),
  phone: optionalText(40),
  email,
  creditPeriodDays: z
    .number({ error: 'Enter a number of days.' })
    .int('Use whole days.')
    .min(0, 'Use 0 or more days.')
    .max(CREDIT_PERIOD_MAX_DAYS, `Use ${CREDIT_PERIOD_MAX_DAYS} days or fewer.`)
    .nullable()
    .optional(),
  tdsCategory: z
    .string()
    .regex(TDS_CATEGORY_KEY_PATTERN, 'Choose a TDS category.')
    .nullable()
    .optional(),
  notes: optionalText(1000),
});

export interface PartyRuleInput {
  isCreditor?: boolean | undefined;
  isDebtor?: boolean | undefined;
  gstRegistration?: GstRegistration | undefined;
  gstin?: string | null | undefined;
  pan?: string | null | undefined;
  stateCode?: string | null | undefined;
}

/** The rules between fields, shared by the API (on the merged record) and the web form. */
export function partyProblems(p: PartyRuleInput): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  if (p.isCreditor === false && p.isDebtor === false) {
    problems.push({ path: 'isCreditor', message: 'Tick creditor, debtor or both.' });
  }
  if (p.gstRegistration && gstRegistrationNeedsGstin(p.gstRegistration) && !p.gstin) {
    problems.push({ path: 'gstin', message: 'Enter the GSTIN of a registered party.' });
  }
  if (p.gstRegistration && !gstRegistrationNeedsGstin(p.gstRegistration) && p.gstin) {
    problems.push({
      path: 'gstin',
      message:
        'An unregistered or overseas party has no GSTIN. Change the registration or clear it.',
    });
  }
  if (p.gstin) {
    if (!isValidGstin(p.gstin)) {
      problems.push({ path: 'gstin', message: 'This GSTIN fails its check: look for a typo.' });
    } else {
      if (p.stateCode && p.gstin.slice(0, 2) !== p.stateCode) {
        problems.push({
          path: 'stateCode',
          message: `The GSTIN is registered in ${stateName(p.gstin.slice(0, 2)) ?? 'another state'}, not the state chosen.`,
        });
      }
      if (p.pan && p.gstin.slice(2, 12) !== p.pan) {
        problems.push({
          path: 'pan',
          message: 'The PAN must match characters 3 to 12 of the GSTIN.',
        });
      }
    }
  }
  return problems;
}

function addProblems(v: PartyRuleInput, ctx: z.RefinementCtx): void {
  for (const p of partyProblems(v))
    ctx.addIssue({ code: 'custom', path: [p.path], message: p.message });
}

/**
 * Fill what the GSTIN already says: the PAN (characters 3 to 12) and the state (first two).
 * Only when the GSTIN is valid and the field is empty.
 */
export function withGstinDefaults<T extends PartyRuleInput>(p: T): T {
  if (!p.gstin || !isValidGstin(p.gstin)) return p;
  return {
    ...p,
    pan: p.pan ?? p.gstin.slice(2, 12),
    stateCode: p.stateCode ?? p.gstin.slice(0, 2),
  };
}

export const createPartyRequestSchema = partyFieldsSchema
  .extend({
    /** Save even though possible duplicates were found (the user looked at them). */
    acceptDuplicates: z.boolean().optional(),
  })
  .superRefine(addProblems);
export type CreatePartyRequest = z.output<typeof createPartyRequestSchema>;
export type CreatePartyInput = z.input<typeof createPartyRequestSchema>;

/**
 * An edit. `expectedUpdatedAt` is the `updatedAt` the editor saw (409 when someone saved in
 * between). Switching a party off keeps it for history; it disappears from pickers.
 */
export const updatePartyRequestSchema = partyFieldsSchema.partial().extend({
  active: z.boolean().optional(),
  inactiveReason: optionalText(300),
  acceptDuplicates: z.boolean().optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
// No cross-field rules here: an edit sends only what changed, so the API checks the rules on the
// party as it will be after the edit (partyProblems on the merged record).
export type UpdatePartyRequest = z.output<typeof updatePartyRequestSchema>;
export type UpdatePartyInput = z.input<typeof updatePartyRequestSchema>;

/** Check a party before saving: the same fields as the form; `id` when editing that party. */
export const partyCheckRequestSchema = z.object({
  id: z.uuid().optional(),
  tallyName: z.string().max(200).optional(),
  legalName: z.string().max(200).optional(),
  gstin: z.string().max(32).nullable().optional(),
  pan: z.string().max(32).nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  email: z.string().max(254).nullable().optional(),
});
export type PartyCheckRequest = z.output<typeof partyCheckRequestSchema>;

export const mergePartyRequestSchema = z.object({
  /** The party that stays. This party (the one in the URL) is folded into it. */
  intoId: z.uuid('Choose the party to keep.'),
  reason: z.string().trim().min(1, 'Write down why.').max(300, 'Use 300 characters or fewer.'),
  expectedUpdatedAt: z.iso.datetime(),
});
export type MergePartyRequest = z.output<typeof mergePartyRequestSchema>;

/** Why a possible duplicate was found. Hard reasons block saving; soft ones need a confirm. */
export const DUPLICATE_REASONS = [
  'tally_name',
  'gstin',
  'pan',
  'name',
  'phone',
  'email',
  'bank_account',
] as const;
export type DuplicateReason = (typeof DUPLICATE_REASONS)[number];
export const HARD_DUPLICATE_REASONS: readonly DuplicateReason[] = ['tally_name', 'gstin'];
export const DUPLICATE_REASON_LABELS: Record<DuplicateReason, string> = {
  tally_name: 'Same Tally ledger name',
  gstin: 'Same GSTIN',
  pan: 'Same PAN',
  name: 'Very similar name',
  phone: 'Same phone number',
  email: 'Same email address',
  bank_account: 'Same bank account number',
};

export const partyDuplicateSchema = z.object({
  id: z.string(),
  tallyName: z.string(),
  legalName: z.string(),
  active: z.boolean(),
  mergedIntoName: z.string().nullable(),
  reasons: z.array(z.enum(DUPLICATE_REASONS)),
  /** At least one reason blocks saving (same Tally name or same GSTIN). */
  blocking: z.boolean(),
});
export type PartyDuplicate = z.infer<typeof partyDuplicateSchema>;

/** One line per match, for messages and import reports. */
export function describeDuplicate(d: PartyDuplicate): string {
  const state = d.mergedIntoName
    ? ` (merged into ${d.mergedIntoName})`
    : d.active
      ? ''
      : ' (switched off)';
  return `${d.reasons.map((r) => DUPLICATE_REASON_LABELS[r]).join(', ')} as ${d.tallyName}${state}`;
}

/** Words that do not tell two businesses apart ("M/s", "Pvt", "Ltd", "and" ...). */
const NOISE_WORDS = new Set([
  'ms',
  'messrs',
  'the',
  'and',
  'pvt',
  'private',
  'ltd',
  'limited',
  'llp',
  'co',
  'company',
  'corp',
  'corporation',
  'inc',
]);

/**
 * A rough key for "very similar name" checks: lower case, "&" as "and", punctuation dropped,
 * noise words dropped, words sorted. "M/s. Sharma & Sons Pvt. Ltd." and "Sharma and Sons
 * Private Limited" give the same key. Empty when nothing meaningful is left.
 */
export function partyMatchKey(name: string): string {
  const words = name
    .toLowerCase()
    // "M/s" and "Messrs" mean nothing; single initials (A. M. Patel) are kept.
    .replace(/(^|[^\p{L}])m\s*\/\s*s\b\.?/gu, '$1 ')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w && !NOISE_WORDS.has(w));
  return [...new Set(words)].sort().join(' ');
}

/** Digits only, the last ten (an Indian mobile or landline with or without +91 / 0). */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-10) : null;
}

// ---------------------------------------------------------------------------------------------
// The party as the API returns it

export const partyDetailSchema = z.object({
  id: z.string(),
  tallyName: z.string(),
  legalName: z.string(),
  groupId: z.string(),
  groupPath: z.string(),
  isCreditor: z.boolean(),
  isDebtor: z.boolean(),
  constitution: z.enum(CONSTITUTIONS),
  gstRegistration: z.enum(GST_REGISTRATIONS),
  gstin: z.string().nullable(),
  pan: z.string().nullable(),
  stateCode: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  pinCode: z.string().nullable(),
  contactPerson: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  creditPeriodDays: z.number().int().nullable(),
  tdsCategory: z.string().nullable(),
  notes: z.string().nullable(),
  active: z.boolean(),
  inactiveReason: z.string().nullable(),
  mergedIntoId: z.string().nullable(),
  mergedIntoName: z.string().nullable(),
  mergedAt: z.string().nullable(),
  /** Projects that name this party as their client. */
  projectCount: z.number().int(),
  bankAccountCount: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PartyDetail = z.infer<typeof partyDetailSchema>;

/** Short form for pickers (project client and others later). */
export const partyOptionSchema = z.object({
  id: z.string(),
  tallyName: z.string(),
  legalName: z.string(),
  city: z.string().nullable(),
  gstin: z.string().nullable(),
});
export type PartyOption = z.infer<typeof partyOptionSchema>;

export function partyRolesLabel(p: { isCreditor: boolean; isDebtor: boolean }): string {
  if (p.isCreditor && p.isDebtor) return 'Creditor and debtor';
  return p.isCreditor ? 'Creditor' : 'Debtor';
}

/** A party can be used on new records only while active and not merged away. */
export function partyUsable(p: { active: boolean; mergedIntoId: string | null }): boolean {
  return p.active && p.mergedIntoId === null;
}

// ---------------------------------------------------------------------------------------------
// TDS categories (a setting; Phase 19 adds dated rates and thresholds to each)

export const tdsCategorySchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  active: z.boolean(),
});
export type TdsCategory = z.infer<typeof tdsCategorySchema>;

// ---------------------------------------------------------------------------------------------
// Bank accounts (sensitive: the vendor_bank_details module)

export const createBankAccountRequestSchema = z.object({
  accountName: nameField('account holder name', 120),
  accountNumber: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(BANK_ACCOUNT_NUMBER_PATTERN, 'Use 6 to 20 digits.')),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(z.string().regex(IFSC_PATTERN, 'An IFSC looks like SBIN0001234 (11 characters).')),
  bankName: z.string().trim().min(1, 'Enter the bank name.').max(80, 'Use 80 characters or fewer.'),
  branch: optionalText(80),
  primary: z.boolean().optional(),
  acceptDuplicates: z.boolean().optional(),
});
export type CreateBankAccountRequest = z.output<typeof createBankAccountRequestSchema>;
export type CreateBankAccountInput = z.input<typeof createBankAccountRequestSchema>;

/** The account number itself never changes: add a new account and switch the old one off. */
export const updateBankAccountRequestSchema = z.object({
  accountName: nameField('account holder name', 120).optional(),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(z.string().regex(IFSC_PATTERN, 'An IFSC looks like SBIN0001234 (11 characters).'))
    .optional(),
  bankName: z
    .string()
    .trim()
    .min(1, 'Enter the bank name.')
    .max(80, 'Use 80 characters or fewer.')
    .optional(),
  branch: optionalText(80),
  primary: z.boolean().optional(),
  active: z.boolean().optional(),
});
export type UpdateBankAccountRequest = z.output<typeof updateBankAccountRequestSchema>;

export const bankAccountSchema = z.object({
  id: z.string(),
  partyId: z.string(),
  accountName: z.string(),
  /** Masked, like XXXXXX1234. The full number comes only from the audited reveal call. */
  accountNumberMasked: z.string(),
  ifsc: z.string(),
  bankName: z.string(),
  branch: z.string().nullable(),
  primary: z.boolean(),
  active: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BankAccount = z.infer<typeof bankAccountSchema>;

export function maskAccountNumber(last4: string, length: number): string {
  return `${'X'.repeat(Math.max(2, length - last4.length))}${last4}`;
}
