import { z } from 'zod';
import { INDIAN_STATES, isValidGstin } from '../settings/company.js';

const uuid = z.uuid();
const paise = z.string().regex(/^\d{1,15}$/, 'Enter an amount in paise.');
const positivePaise = paise.refine(
  (value) => BigInt(value) > 0n,
  'Amount must be greater than zero.',
);
const label = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const isoDate = z.string().date();

export const SALES_LEAD_STATUSES = ['new', 'contacted', 'qualified', 'lost'] as const;
export const SALES_UNIT_STATUSES = ['available', 'reserved', 'sold', 'inactive'] as const;
export const SALES_BOOKING_STATUSES = ['draft', 'confirmed', 'cancelled'] as const;
export type SalesLeadStatus = (typeof SALES_LEAD_STATUSES)[number];
export type SalesUnitStatus = (typeof SALES_UNIT_STATUSES)[number];
export type SalesBookingStatus = (typeof SALES_BOOKING_STATUSES)[number];

export const salesLeadSchema = z.object({
  projectId: uuid,
  name: label(160),
  phone: optionalText(40),
  email: z.email().trim().max(254).optional().or(z.literal('')),
  source: label(80),
  expectedBudgetPaise: paise.optional(),
  note: optionalText(1000),
});
export const updateSalesLeadSchema = salesLeadSchema.omit({ projectId: true }).extend({
  status: z.enum(SALES_LEAD_STATUSES),
  expectedUpdatedAt: z.iso.datetime(),
});
export type SalesLeadInput = z.infer<typeof salesLeadSchema>;
export type UpdateSalesLeadInput = z.infer<typeof updateSalesLeadSchema>;

export const salesUnitSchema = z.object({
  projectId: uuid,
  blockId: uuid.nullable().optional(),
  code: label(40),
  unitType: label(80),
  area: z.string().trim().max(40).optional(),
  pricePaise: positivePaise,
  note: optionalText(500),
});
export const updateSalesUnitSchema = salesUnitSchema.omit({ projectId: true }).extend({
  status: z.enum(SALES_UNIT_STATUSES),
  expectedUpdatedAt: z.iso.datetime(),
});
export type SalesUnitInput = z.infer<typeof salesUnitSchema>;
export type UpdateSalesUnitInput = z.infer<typeof updateSalesUnitSchema>;

export const salesBookingSchema = z.object({
  projectId: uuid,
  unitId: uuid,
  leadId: uuid.nullable().optional(),
  buyerName: label(160),
  phone: optionalText(40),
  email: z.email().trim().max(254).optional().or(z.literal('')),
  bookedOn: isoDate,
  salePricePaise: positivePaise,
  note: optionalText(1000),
});
export const salesActionSchema = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  note: optionalText(500),
});
export type SalesBookingInput = z.infer<typeof salesBookingSchema>;

export const salesCollectionSchema = z.object({
  receivedOn: isoDate,
  amountPaise: positivePaise,
  method: label(60),
  reference: optionalText(120),
  note: optionalText(500),
});
export type SalesCollectionInput = z.infer<typeof salesCollectionSchema>;

const stateCode = z.enum(INDIAN_STATES.map((state) => state.code) as [string, ...string[]]);
export const salesInvoiceSchema = z
  .object({
    issueDate: isoDate,
    description: label(240),
    buyerStateCode: stateCode,
    buyerGstin: z.string().trim().max(15).optional().or(z.literal('')),
    gstRateBp: z.number().int().min(0).max(10000),
  })
  .superRefine((value, ctx) => {
    if (value.buyerGstin) {
      if (!isValidGstin(value.buyerGstin))
        ctx.addIssue({ code: 'custom', path: ['buyerGstin'], message: 'Enter a valid GSTIN.' });
      else if (value.buyerGstin.slice(0, 2) !== value.buyerStateCode)
        ctx.addIssue({
          code: 'custom',
          path: ['buyerGstin'],
          message: 'Buyer GSTIN state must match the selected state.',
        });
    }
  });
export type SalesInvoiceInput = z.infer<typeof salesInvoiceSchema>;
export const salesInvoiceRateQuerySchema = z.object({ date: isoDate });

export const salesSettingsSchema = z.object({
  leadSources: z.array(label(80)).min(1).max(30),
  unitTypes: z.array(label(80)).min(1).max(50),
  collectionMethods: z.array(label(60)).min(1).max(20),
});
export type SalesSettings = z.infer<typeof salesSettingsSchema>;
export const salesSettingsViewSchema = salesSettingsSchema.extend({
  updatedAt: z.iso.datetime(),
  updatedByName: z.string().nullable(),
});

export interface SalesLeadView {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
  status: (typeof SALES_LEAD_STATUSES)[number];
  expectedBudgetPaise: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface SalesUnitView {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  blockId: string | null;
  blockName: string | null;
  code: string;
  unitType: string;
  area: string | null;
  pricePaise: string;
  status: (typeof SALES_UNIT_STATUSES)[number];
  note: string | null;
  updatedAt: string;
}
export interface SalesCollectionView {
  id: string;
  receivedOn: string;
  amountPaise: string;
  method: string;
  reference: string | null;
  note: string | null;
  recordedByName: string;
  createdAt: string;
}
export interface SalesInvoiceView {
  id: string;
  number: string;
  issueDate: string;
  description: string;
  buyerName: string;
  buyerStateCode: string;
  buyerGstin: string | null;
  taxablePaise: string;
  gstRateBp: number;
  cgstPaise: string;
  sgstPaise: string;
  igstPaise: string;
  totalPaise: string;
  createdByName: string;
  createdAt: string;
}
export interface SalesBookingView {
  id: string;
  number: string;
  projectId: string;
  projectCode: string;
  unitId: string;
  unitCode: string;
  leadId: string | null;
  buyerName: string;
  phone: string | null;
  email: string | null;
  bookedOn: string;
  salePricePaise: string;
  collectedPaise: string;
  balancePaise: string;
  invoice: SalesInvoiceView | null;
  status: (typeof SALES_BOOKING_STATUSES)[number];
  note: string | null;
  createdByName: string;
  confirmedByName: string | null;
  updatedAt: string;
  collections: SalesCollectionView[];
}

export const salesProjectQuerySchema = z.object({ projectId: uuid.optional() });
