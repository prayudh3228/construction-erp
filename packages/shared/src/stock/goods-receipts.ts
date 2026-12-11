import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

export const GOODS_RECEIPT_ERROR_CODES = {
  notFound: 'GOODS_RECEIPT_NOT_FOUND',
  locked: 'GOODS_RECEIPT_LOCKED',
  stale: 'GOODS_RECEIPT_CHANGED_SINCE_READ',
  refused: 'GOODS_RECEIPT_REFUSED',
  overReceived: 'GOODS_RECEIPT_EXCEEDS_PO',
  noLocation: 'STOCK_LOCATION_NOT_FOUND',
} as const;

export const GOODS_RECEIPT_MAX_LINES = 200;
const label = (max: number) => z.string().trim().min(1).max(max);
const quantity = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/, 'Use a quantity with up to three decimal places.');
const uuid = z.uuid();
const date = z.string().refine(isValidIsoDate, 'Enter a valid date.') as z.ZodType<IsoDate>;

export const createStockLocationRequestSchema = z.object({
  projectId: uuid,
  blockId: uuid.nullable().optional(),
  code: label(30),
  name: label(100),
});
export type CreateStockLocationRequest = z.infer<typeof createStockLocationRequestSchema>;

export const createGoodsReceiptRequestSchema = z
  .object({
    purchaseOrderId: uuid,
    locationId: uuid,
    receivedOn: date,
    deliveryNote: z.string().trim().max(100).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    lines: z
      .array(
        z.object({
          purchaseOrderLineId: uuid,
          receivedQty: quantity,
          acceptedQty: quantity,
          rejectedQty: quantity,
          rejectionNote: z.string().trim().max(500).nullable().optional(),
        }),
      )
      .min(1)
      .max(GOODS_RECEIPT_MAX_LINES),
  })
  .superRefine((request, ctx) => {
    const seen = new Set<string>();
    request.lines.forEach((line, index) => {
      if (seen.has(line.purchaseOrderLineId))
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'purchaseOrderLineId'],
          message: 'Each purchase order line can appear once per receipt.',
        });
      seen.add(line.purchaseOrderLineId);
      const units = (v: string) => {
        const [whole, fraction = ''] = v.split('.');
        return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0'));
      };
      const received = units(line.receivedQty);
      const accepted = units(line.acceptedQty);
      const rejected = units(line.rejectedQty);
      if (received <= 0n)
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'receivedQty'],
          message: 'Received quantity must be greater than zero.',
        });
      if (accepted + rejected !== received)
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'acceptedQty'],
          message: 'Accepted and rejected quantities must add up to the received quantity.',
        });
      if (rejected > 0n && !line.rejectionNote?.trim())
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'rejectionNote'],
          message: 'Enter a reason for rejected quantity.',
        });
    });
  });
export type CreateGoodsReceiptRequest = z.infer<typeof createGoodsReceiptRequestSchema>;

export const stockExpectedUpdatedAtSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});
export const stockListQuerySchema = z.object({
  projectId: uuid.optional(),
  locationId: uuid.optional(),
  before: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export interface StockLocationView {
  id: string;
  projectId: string;
  blockId: string | null;
  code: string;
  name: string;
  active: boolean;
}
export interface GoodsReceiptLineView {
  id: string;
  purchaseOrderLineId: string;
  description: string;
  unit: string;
  orderedQty: string;
  receivedQty: string;
  acceptedQty: string;
  rejectedQty: string;
  rejectionNote: string | null;
}
export interface GoodsReceiptView {
  id: string;
  projectId: string;
  projectCode: string;
  locationId: string;
  locationName: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string;
  vendorName: string;
  number: string;
  receivedOn: IsoDate;
  deliveryNote: string | null;
  status: 'draft' | 'posted' | 'cancelled';
  notes: string | null;
  lines: GoodsReceiptLineView[];
  createdByName: string;
  postedByName: string | null;
  postedAt: string | null;
  updatedAt: string;
}
export interface StockBalanceView {
  projectId: string;
  locationId: string;
  purchaseOrderLineId: string | null;
  description: string;
  unit: string;
  quantity: string;
}
export interface OrderableStockLineView {
  projectId: string;
  projectCode: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string;
  vendorName: string;
  lineId: string;
  description: string;
  unit: string;
  orderedQty: string;
  receivedQty: string;
  remainingQty: string;
}

export function availableReceiptQuantity(ordered: string, received: string): string {
  const units = (v: string) => {
    const [whole, fraction = ''] = v.split('.');
    return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0'));
  };
  const remaining = units(ordered) - units(received);
  if (remaining < 0n) return '0';
  const whole = remaining / 1000n;
  const fraction = String(remaining % 1000n)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}
