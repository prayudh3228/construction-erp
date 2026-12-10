import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

const uuid = z.uuid();
const isoDate = z.string().refine(isValidIsoDate, 'Enter a valid date.') as z.ZodType<IsoDate>;
const paise = z.string().regex(/^\d{1,15}$/, 'Enter a whole-paise amount.');

export const OCR_LANGUAGES = [
  { key: 'eng', label: 'English' },
  { key: 'hin', label: 'Hindi' },
  { key: 'guj', label: 'Gujarati' },
  { key: 'mar', label: 'Marathi' },
  { key: 'ben', label: 'Bengali' },
  { key: 'pan', label: 'Punjabi' },
  { key: 'tam', label: 'Tamil' },
  { key: 'tel', label: 'Telugu' },
  { key: 'kan', label: 'Kannada' },
  { key: 'mal', label: 'Malayalam' },
] as const;
export const ocrLanguageSchema = z.enum(OCR_LANGUAGES.map((x) => x.key) as [string, ...string[]]);
export type OcrLanguage = (typeof OCR_LANGUAGES)[number]['key'];

export const createInvoiceScanSchema = z.object({
  projectId: uuid,
  documentId: uuid,
  extractedText: z.string().trim().max(100_000),
  suggestedInvoiceNumber: z.string().trim().max(80).optional(),
  suggestedInvoiceDate: isoDate.optional(),
  suggestedTotalPaise: paise.optional(),
});
export type CreateInvoiceScan = z.infer<typeof createInvoiceScanSchema>;

export const invoiceScanReviewSchema = z
  .object({
    vendorId: uuid,
    supplierInvoiceNumber: z.string().trim().min(1).max(80),
    invoiceDate: isoDate,
    dueDate: isoDate,
    description: z.string().trim().min(1).max(300),
    unit: z.string().trim().min(1).max(20),
    taxablePaise: paise,
    gstRateBp: z.number().int().min(0).max(10_000),
    nonPoReason: z.string().trim().min(1).max(500),
  })
  .refine((v) => v.dueDate >= v.invoiceDate, {
    path: ['dueDate'],
    message: 'Due date must not be before the invoice date.',
  });
export const updateInvoiceScanReviewSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: invoiceScanReviewSchema,
});
export type InvoiceScanReview = z.infer<typeof updateInvoiceScanReviewSchema>['values'];

export const invoiceScanListSchema = z.object({ projectId: uuid.optional() });
export const invoiceScanFoldersSchema = z.object({ projectId: uuid });
export type InvoiceScanFolderView = { id: string; name: string };
export const expectedInvoiceScanSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});
export const updateInvoiceScanSettingsSchema = z.object({ language: ocrLanguageSchema });
export type UpdateInvoiceScanSettings = z.infer<typeof updateInvoiceScanSettingsSchema>;

export type InvoiceScanView = {
  id: string;
  projectId: string;
  projectCode: string;
  documentId: string;
  documentTitle: string;
  sourceVersionNo: number;
  fileName: string;
  status: 'captured' | 'reviewed' | 'converted';
  extractedText: string;
  suggestedInvoiceNumber: string | null;
  suggestedInvoiceDate: IsoDate | null;
  suggestedTotalPaise: string | null;
  review: InvoiceScanReview | null;
  billId: string | null;
  billNumber: string | null;
  createdByName: string;
  updatedAt: string;
};
export type InvoiceScanSettingsView = {
  language: OcrLanguage;
  updatedAt: string | null;
  updatedByName: string | null;
};
