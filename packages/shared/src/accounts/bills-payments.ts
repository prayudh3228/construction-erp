import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

const uuid = z.uuid();
const paise = z.string().regex(/^\d{1,15}$/, 'Enter an amount in whole paise.');
const date = z.string().refine(isValidIsoDate, 'Enter a valid date.') as z.ZodType<IsoDate>;
const quantity = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/)
  .refine((v) => {
    const [w, f = ''] = v.split('.');
    return BigInt(w!) * 1000n + BigInt(f.padEnd(3, '0')) > 0n;
  }, 'Quantity must be greater than zero.');

export const VENDOR_BILL_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'part_paid',
  'paid',
  'rejected',
  'cancelled',
] as const;
export type VendorBillStatus = (typeof VENDOR_BILL_STATUSES)[number];
export const PAYMENT_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'paid',
  'rejected',
  'cancelled',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const DEFAULT_PAYMENT_METHODS = [
  { key: 'bank_transfer', label: 'Bank transfer' },
  { key: 'cheque', label: 'Cheque' },
  { key: 'cash', label: 'Cash' },
  { key: 'upi', label: 'UPI' },
  { key: 'other', label: 'Other' },
] as const;

export const vendorBillLineSchema = z.object({
  purchaseOrderLineId: uuid.optional(),
  receiptLineId: uuid.optional(),
  description: z.string().trim().min(1).max(300),
  unit: z.string().trim().min(1).max(20),
  quantity,
  ratePaise: paise,
  taxablePaise: paise,
  gstRateBp: z.number().int().min(0).max(10000),
  cgstPaise: paise,
  sgstPaise: paise,
  igstPaise: paise,
});
export const createVendorBillSchema = z
  .object({
    projectId: uuid,
    vendorId: uuid,
    supplierInvoiceNumber: z.string().trim().min(1).max(80),
    invoiceDate: date,
    dueDate: date,
    purchaseOrderId: uuid.optional(),
    nonPoReason: z.string().trim().max(500).optional(),
    lines: z.array(vendorBillLineSchema).min(1).max(200),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.dueDate >= v.invoiceDate, {
    path: ['dueDate'],
    message: 'Due date must be on or after the invoice date.',
  })
  .refine((v) => (v.purchaseOrderId ? !v.nonPoReason : Boolean(v.nonPoReason?.trim())), {
    path: ['nonPoReason'],
    message: 'Give a reason for a non-PO bill.',
  })
  .refine(
    (v) =>
      v.purchaseOrderId
        ? v.lines.every((l) => l.purchaseOrderLineId && l.receiptLineId)
        : v.lines.every((l) => !l.purchaseOrderLineId && !l.receiptLineId),
    {
      path: ['lines'],
      message: 'PO bills must match received PO lines; non-PO bills cannot include PO references.',
    },
  )
  .refine(
    (v) =>
      !v.purchaseOrderId || new Set(v.lines.map((l) => l.receiptLineId)).size === v.lines.length,
    {
      path: ['lines'],
      message: 'A receipt line can appear only once on a bill.',
    },
  );
export type CreateVendorBill = z.infer<typeof createVendorBillSchema>;
export const updateVendorBillSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: createVendorBillSchema,
});
export type UpdateVendorBill = z.infer<typeof updateVendorBillSchema>;

export const billListQuerySchema = z.object({
  projectId: uuid.optional(),
  status: z.enum(VENDOR_BILL_STATUSES).optional(),
  vendorId: uuid.optional(),
});
export const billExpectedUpdatedAtSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});
export const noteActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().min(1).max(500),
});

export const createPaymentSchema = z
  .object({
    projectId: uuid,
    vendorId: uuid,
    paymentDate: date,
    method: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{0,39}$/),
    reference: z.string().trim().max(100).optional(),
    note: z.string().trim().max(500).optional(),
    allocations: z
      .array(z.object({ billId: uuid, amountPaise: paise }))
      .min(1)
      .max(100),
  })
  .refine((v) => new Set(v.allocations.map((a) => a.billId)).size === v.allocations.length, {
    path: ['allocations'],
    message: 'Each bill can appear only once in a payment.',
  })
  .refine((v) => v.allocations.some((a) => BigInt(a.amountPaise) > 0n), {
    path: ['allocations'],
    message: 'Payment allocations must total more than zero.',
  });
export type CreatePayment = z.infer<typeof createPaymentSchema>;
export const updatePaymentSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: createPaymentSchema,
});
export type UpdatePayment = z.infer<typeof updatePaymentSchema>;
export const paymentListQuerySchema = z.object({
  projectId: uuid.optional(),
  status: z.enum(PAYMENT_STATUSES).optional(),
  vendorId: uuid.optional(),
});

export interface VendorBillLineView extends Omit<z.infer<typeof vendorBillLineSchema>, 'quantity'> {
  id: string;
  quantity: string;
  totalPaise: string;
}
export interface VendorBillView {
  id: string;
  projectId: string;
  projectCode: string;
  vendorId: string;
  vendorName: string;
  number: string | null;
  supplierInvoiceNumber: string;
  invoiceDate: IsoDate;
  dueDate: IsoDate;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  nonPoReason: string | null;
  taxablePaise: string;
  taxPaise: string;
  totalPaise: string;
  paidPaise: string;
  outstandingPaise: string;
  status: VendorBillStatus;
  note: string | null;
  updatedAt: string;
  lines: VendorBillLineView[];
}
export interface PaymentView {
  id: string;
  projectId: string;
  projectCode: string;
  vendorId: string;
  vendorName: string;
  number: string | null;
  paymentDate: IsoDate;
  method: string;
  methodLabel: string;
  reference: string | null;
  totalPaise: string;
  grossPaise: string;
  tdsPaise: string;
  status: PaymentStatus;
  note: string | null;
  updatedAt: string;
  allocations: {
    billId: string;
    billNumber: string | null;
    supplierInvoiceNumber: string;
    amountPaise: string;
  }[];
}
export interface BillMatchOptions {
  vendors: { id: string; name: string; stateCode: string | null }[];
  projects: { id: string; code: string; name: string; stateCode: string | null }[];
  companyStateCode: string | null;
  purchaseOrders: {
    id: string;
    number: string;
    projectId: string;
    projectCode: string;
    vendorId: string;
    vendorName: string;
    supplyType: 'intra' | 'inter';
    lines: {
      purchaseOrderLineId: string;
      description: string;
      unit: string;
      ratePaise: string;
      discountBp: number;
      gstRateBp: number;
      receipts: { receiptLineId: string; receiptNumber: string; acceptedRemaining: string }[];
    }[];
  }[];
}

export const updateAccountsSettingsSchema = z
  .object({
    paymentMethods: z
      .array(
        z.object({
          key: z
            .string()
            .trim()
            .regex(/^[a-z][a-z0-9_]{0,39}$/),
          label: z.string().trim().min(1).max(60),
        }),
      )
      .min(1)
      .max(20),
  })
  .refine((v) => new Set(v.paymentMethods.map((x) => x.key)).size === v.paymentMethods.length, {
    path: ['paymentMethods'],
    message: 'Payment method keys must be unique.',
  })
  .refine(
    (v) =>
      new Set(v.paymentMethods.map((x) => x.label.toLocaleLowerCase('en-IN'))).size ===
      v.paymentMethods.length,
    {
      path: ['paymentMethods'],
      message: 'Payment method names must be unique.',
    },
  );
export type UpdateAccountsSettings = z.infer<typeof updateAccountsSettingsSchema>;
export interface AccountsSettingsView extends UpdateAccountsSettings {
  updatedAt: string | null;
  updatedByName: string | null;
}

/** Sum paise strings with bigint; never route or display money through floating point. */
export function sumPaise(values: readonly string[]): string {
  return values.reduce((sum, value) => sum + BigInt(value), 0n).toString();
}
