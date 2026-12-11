import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

const date = z.string().refine(isValidIsoDate, 'Enter a valid date.') as z.ZodType<IsoDate>;
const paise = z.string().regex(/^\d{1,15}$/, 'Enter an amount in whole paise.');
const key = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);

export const tdsCategorySettingsSchema = z.object({
  key,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(10000),
});
export type TdsCategorySettings = z.infer<typeof tdsCategorySettingsSchema>;
export const updateTdsCategorySchema = tdsCategorySettingsSchema.omit({ key: true });

export const createTdsRateSchema = z.object({
  categoryKey: key,
  effectiveFrom: date,
  sectionRef: z.string().trim().min(1).max(80),
  rateBp: z.number().int().min(0).max(10000),
  thresholdPaise: paise,
  singleTransactionThresholdPaise: paise,
  noPanRateBp: z.number().int().min(0).max(10000),
  note: z.string().trim().max(500).optional(),
});
export type CreateTdsRate = z.infer<typeof createTdsRateSchema>;
export type TdsRateView = CreateTdsRate & {
  id: string;
  categoryName: string;
  createdByName: string;
  createdAt: string;
  current: boolean;
  future: boolean;
};
export type TdsCategoryView = TdsCategorySettings & { rateVersions: TdsRateView[] };

export const tdsRegisterQuerySchema = z.object({
  taxYear: z
    .string()
    .regex(/^20\d{2}-\d{2}$/)
    .optional(),
});
export const createTdsDepositSchema = z.object({
  taxYear: z.string().regex(/^20\d{2}-\d{2}$/),
  depositDate: date,
  challanNumber: z.string().trim().min(1).max(50),
  bsrCode: z.string().regex(/^\d{7}$/),
  serialNumber: z.string().regex(/^\d{5}$/),
  amountPaise: paise.refine((v) => BigInt(v) > 0n),
  note: z.string().trim().max(500).optional(),
});
export type CreateTdsDeposit = z.infer<typeof createTdsDepositSchema>;
export type TdsDeductionView = {
  id: string;
  paymentId: string;
  paymentNumber: string | null;
  projectId: string;
  projectCode: string;
  vendorId: string;
  vendorName: string;
  sourceBillIds: string[];
  categoryKey: string;
  categoryName: string;
  sectionRef: string;
  effectiveFrom: IsoDate;
  deductionDate: IsoDate;
  taxYear: string;
  rateBp: number;
  basePaise: string;
  amountPaise: string;
  panAvailable: boolean;
};
export type TdsDepositView = CreateTdsDeposit & {
  id: string;
  createdByName: string;
  createdAt: string;
};
export type TdsRegisterView = {
  taxYear: string;
  deductions: TdsDeductionView[];
  deposits: TdsDepositView[];
  deductedPaise: string;
  depositedPaise: string;
  balancePaise: string;
};
