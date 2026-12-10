import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

const uuid = z.uuid();
const date = z.string().refine(isValidIsoDate, 'Enter a valid date.') as z.ZodType<IsoDate>;
const quantity = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/)
  .refine((v) => {
    const [w, f = ''] = v.split('.');
    return BigInt(w!) * 1000n + BigInt(f.padEnd(3, '0')) > 0n;
  }, 'Quantity must be greater than zero.');
const paise = z.string().regex(/^\d{1,15}$/, 'Enter the rate as whole paise.');

export const HIRE_BILLING_PERIODS = ['daily', 'weekly', 'monthly'] as const;
export type HireBillingPeriod = (typeof HIRE_BILLING_PERIODS)[number];
export const HIRE_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'active',
  'returned',
  'closed',
  'cancelled',
] as const;
export type HireStatus = (typeof HIRE_STATUSES)[number];

export const createHireAgreementSchema = z
  .object({
    projectId: uuid,
    vendorId: uuid,
    description: z.string().trim().min(1).max(300),
    unit: z.string().trim().min(1).max(20),
    quantity,
    billingPeriod: z.enum(HIRE_BILLING_PERIODS),
    billingPeriods: z.number().int().min(1).max(3650),
    ratePaise: paise,
    startOn: date,
    expectedReturn: date,
    terms: z.string().trim().max(2000).default(''),
  })
  .refine((v) => v.expectedReturn >= v.startOn, {
    path: ['expectedReturn'],
    message: 'Expected return must be on or after the hire start date.',
  });
export type CreateHireAgreement = z.infer<typeof createHireAgreementSchema>;

export const hireExpectedUpdatedAtSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});
export const hireNoteSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export const hireReasonSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().min(1).max(500),
});
export const hireReturnSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  actualReturn: date,
  note: z.string().trim().min(1).max(500),
});
export const createHireLogSchema = z.object({
  occurredOn: date,
  eventType: z.enum(['USAGE', 'NOTE']),
  quantity: quantity.optional(),
  note: z.string().trim().min(1).max(500),
});
export type CreateHireLog = z.infer<typeof createHireLogSchema>;

export const hireListQuerySchema = z.object({ projectId: uuid.optional() });
export interface HireLogView {
  id: string;
  eventType: 'DELIVERED' | 'USAGE' | 'RETURNED' | 'NOTE';
  occurredOn: IsoDate;
  quantity: string | null;
  note: string | null;
  createdByName: string;
}
export interface HireApprovalView {
  step: number;
  userName: string;
  roleName: string;
  note: string | null;
  at: string;
}
export interface HireVendorView {
  id: string;
  name: string;
}
export const DEFAULT_HIRE_TERMS =
  'Demo terms: transport, operator, fuel and overtime are included only when stated. Verify and edit before approval.';
export const updateHireSettingsSchema = z.object({ defaultTerms: z.string().trim().max(2000) });
export type UpdateHireSettings = z.infer<typeof updateHireSettingsSchema>;
export interface HireSettingsView {
  defaultTerms: string;
  updatedAt: string | null;
  updatedByName: string | null;
}
export interface HireAgreementView {
  id: string;
  projectId: string;
  projectCode: string;
  vendorId: string;
  vendorName: string;
  number: string | null;
  description: string;
  unit: string;
  quantity: string;
  billingPeriod: HireBillingPeriod;
  billingPeriods: number;
  ratePaise: string;
  amountPaise: string | null;
  startOn: IsoDate;
  expectedReturn: IsoDate;
  actualReturn: IsoDate | null;
  terms: string;
  status: HireStatus;
  createdByName: string;
  updatedAt: string;
  approvals: HireApprovalView[];
  logs: HireLogView[];
}

/** Rounded half-up to the nearest paise; money values remain integer paise throughout. */
export function hireAmountPaise(rate: string, qty: string, periods: number): string {
  const [whole, fraction = ''] = qty.split('.');
  const numerator =
    BigInt(rate) * (BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0'))) * BigInt(periods);
  return ((numerator + 500n) / 1000n).toString();
}
