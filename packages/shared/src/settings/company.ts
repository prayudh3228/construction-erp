import { z } from 'zod';

/**
 * Company profile (Admin > Company settings). One row for the company. Tax registration numbers
 * are checked for FORMAT only (and the GSTIN check digit); whether they are the company's real
 * numbers is for the company's CA to confirm. Demo data never carries real numbers.
 */

/** Indian states and union territories with their GST state codes (first two GSTIN digits). */
export const INDIAN_STATES = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
] as const;

export type StateCode = (typeof INDIAN_STATES)[number]['code'];
const STATE_CODES = INDIAN_STATES.map((s) => s.code) as unknown as readonly [string, ...string[]];

export function stateName(code: string): string | undefined {
  return INDIAN_STATES.find((s) => s.code === code)?.name;
}

export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const TAN_PATTERN = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const CIN_PATTERN = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
export const PIN_CODE_PATTERN = /^[1-9][0-9]{5}$/;

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * The GSTIN check character (15th) for the first 14 characters: each character's value (0-9,
 * A-Z = 10-35) times 1 or 2 alternately; each product adds its base-36 digits; the check value
 * makes the total a multiple of 36.
 */
export function gstinCheckChar(first14: string): string {
  let total = 0;
  for (let i = 0; i < 14; i++) {
    const value = GSTIN_CHARS.indexOf(first14[i] ?? '');
    if (value < 0) throw new RangeError(`Invalid GSTIN character "${first14[i]}"`);
    const product = value * (i % 2 === 0 ? 1 : 2);
    total += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (total % 36)) % 36]!;
}

/** Format, a known state code and the check character. */
export function isValidGstin(value: string): boolean {
  if (!GSTIN_PATTERN.test(value)) return false;
  if (!(STATE_CODES as readonly string[]).includes(value.slice(0, 2))) return false;
  return gstinCheckChar(value.slice(0, 14)) === value[14];
}

/** Upper-cased, trimmed; an empty string becomes null (the field is optional). */
const optionalCode = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .max(32)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .refine((v) => v === null || pattern.test(v), message);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const companyProfileSchema = z.object({
  legalName: z.string().trim().min(1, 'Enter the legal name.').max(160),
  tradeName: optionalText(160),
  addressLine1: z.string().trim().min(1, 'Enter the address.').max(160),
  addressLine2: optionalText(160),
  city: z.string().trim().min(1, 'Enter the city.').max(80),
  stateCode: z.enum(STATE_CODES, { error: 'Choose a state.' }),
  pinCode: z
    .string()
    .trim()
    .regex(PIN_CODE_PATTERN, 'A PIN code is 6 digits, not starting with 0.'),
  gstin: optionalCode(GSTIN_PATTERN, 'A GSTIN looks like 27ABCDE1234F1Z5 (15 characters).'),
  pan: optionalCode(PAN_PATTERN, 'A PAN looks like ABCDE1234F (10 characters).'),
  tan: optionalCode(TAN_PATTERN, 'A TAN looks like ABCD12345E (10 characters).'),
  cin: optionalCode(CIN_PATTERN, 'A CIN has 21 characters, like U45200MH2020PTC123456.'),
  phone: optionalText(40),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .refine((v) => v === null || z.email().safeParse(v).success, 'Enter a valid email address.'),
  website: optionalText(200),
});

/** The rules between fields: GSTIN matches the state and contains the PAN. */
export function companyProfileProblems(p: {
  stateCode: string;
  gstin: string | null;
  pan: string | null;
}): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  if (p.gstin) {
    if (!isValidGstin(p.gstin)) {
      problems.push({ path: 'gstin', message: 'This GSTIN fails its check: look for a typo.' });
    } else if (p.gstin.slice(0, 2) !== p.stateCode) {
      problems.push({
        path: 'gstin',
        message: `This GSTIN is registered in ${stateName(p.gstin.slice(0, 2)) ?? 'another state'}, not the state chosen above.`,
      });
    }
    if (p.pan && p.gstin.slice(2, 12) !== p.pan) {
      problems.push({
        path: 'pan',
        message: 'The PAN must match characters 3 to 12 of the GSTIN.',
      });
    }
  }
  return problems;
}

export const updateCompanyProfileRequestSchema = companyProfileSchema.superRefine((p, ctx) => {
  for (const problem of companyProfileProblems(p)) {
    ctx.addIssue({ code: 'custom', path: [problem.path], message: problem.message });
  }
});
export type CompanyProfileInput = z.input<typeof companyProfileSchema>;
export type CompanyProfileFields = z.output<typeof companyProfileSchema>;

/** GET/PUT /api/admin/settings/company */
export interface CompanyProfile extends CompanyProfileFields {
  updatedAt: string;
  updatedBy: string | null;
}
