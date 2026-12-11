import { z } from 'zod';
import { type IsoDate } from '../dates/dates.js';

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const paise = z.string().regex(/^\d{1,15}$/);
export const GST_ITC_STATUSES = ['pending', 'eligible', 'blocked'] as const;
export const GST_STATEMENT_MATCH = [
  'unchecked',
  'matched',
  'mismatch',
  'not_in_statement',
] as const;
export const gstCreditReviewSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
    status: z.enum(GST_ITC_STATUSES),
    statementMatch: z.enum(GST_STATEMENT_MATCH),
    statementTaxPaise: paise.optional(),
    reason: z.string().trim().max(500).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.status !== 'eligible' || v.statementMatch === 'matched', {
    path: ['statementMatch'],
    message: 'Confirm a match to the supplier statement before marking credit eligible.',
  })
  .refine(
    (v) =>
      !(
        v.status === 'blocked' ||
        v.statementMatch === 'mismatch' ||
        v.statementMatch === 'not_in_statement'
      ) || Boolean(v.reason?.trim()),
    {
      path: ['reason'],
      message: 'Explain blocked credit or a statement mismatch.',
    },
  )
  .refine((v) => v.status !== 'eligible' || v.statementTaxPaise !== undefined, {
    path: ['statementTaxPaise'],
    message: 'Enter the tax amount from the supplier statement before marking credit eligible.',
  });
export type GstCreditReviewInput = z.infer<typeof gstCreditReviewSchema>;
export const gstRegisterQuerySchema = z.object({ period: month.optional() });
export type GstCreditReviewView = {
  id: string | null;
  billId: string;
  projectId: string;
  projectCode: string;
  billNumber: string | null;
  supplierInvoiceNumber: string;
  invoiceDate: IsoDate;
  vendorId: string;
  vendorName: string;
  vendorGstin: string | null;
  status: (typeof GST_ITC_STATUSES)[number];
  statementMatch: (typeof GST_STATEMENT_MATCH)[number];
  statementTaxPaise: string | null;
  taxablePaise: string;
  cgstPaise: string;
  sgstPaise: string;
  igstPaise: string;
  totalTaxPaise: string;
  reason: string | null;
  note: string | null;
  updatedAt: string | null;
};
export type GstRegisterView = {
  period: string;
  rows: GstCreditReviewView[];
  eligibleTaxPaise: string;
  pendingTaxPaise: string;
  blockedTaxPaise: string;
  truncated: boolean;
};
