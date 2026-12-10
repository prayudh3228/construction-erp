import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

const uuid = z.uuid();
const date = z.string().refine(isValidIsoDate, 'Enter a valid date.') as z.ZodType<IsoDate>;
const positiveQty = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/)
  .refine((v) => {
    const [whole, fraction = ''] = v.split('.');
    return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0')) > 0n;
  }, 'Quantity must be greater than zero.');
const lineSchema = z.object({ purchaseOrderLineId: uuid, quantity: positiveQty });

export const createStockIssueSchema = z
  .object({
    projectId: uuid,
    locationId: uuid,
    issuedOn: date,
    issuedTo: z.string().trim().min(1).max(160),
    purpose: z.string().trim().min(1).max(500),
    lines: z.array(lineSchema).min(1).max(200),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.lines.map((x) => x.purchaseOrderLineId)).size !== v.lines.length)
      ctx.addIssue({
        code: 'custom',
        path: ['lines'],
        message: 'Each item may appear once on an issue.',
      });
  });
export type CreateStockIssue = z.infer<typeof createStockIssueSchema>;

export const createStockTransferSchema = z
  .object({
    projectId: uuid,
    sourceLocationId: uuid,
    destinationLocationId: uuid,
    transferredOn: date,
    reason: z.string().trim().min(1).max(500),
    lines: z.array(lineSchema).min(1).max(200),
  })
  .superRefine((v, ctx) => {
    if (v.sourceLocationId === v.destinationLocationId)
      ctx.addIssue({
        code: 'custom',
        path: ['destinationLocationId'],
        message: 'Choose a different destination.',
      });
    if (new Set(v.lines.map((x) => x.purchaseOrderLineId)).size !== v.lines.length)
      ctx.addIssue({
        code: 'custom',
        path: ['lines'],
        message: 'Each item may appear once on a transfer.',
      });
  });
export type CreateStockTransfer = z.infer<typeof createStockTransferSchema>;

export const stockDocumentPostSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});
export interface StockMovementLineView {
  id: string;
  purchaseOrderLineId: string;
  description: string;
  unit: string;
  quantity: string;
}
export interface StockIssueView {
  id: string;
  projectId: string;
  projectCode: string;
  locationId: string;
  locationName: string;
  number: string;
  issuedOn: IsoDate;
  issuedTo: string;
  purpose: string;
  status: 'draft' | 'posted' | 'cancelled';
  lines: StockMovementLineView[];
  createdByName: string;
  postedByName: string | null;
  postedAt: string | null;
  updatedAt: string;
}
export interface StockTransferView {
  id: string;
  projectId: string;
  projectCode: string;
  sourceLocationId: string;
  sourceLocationName: string;
  destinationLocationId: string;
  destinationLocationName: string;
  number: string;
  transferredOn: IsoDate;
  reason: string;
  status: 'draft' | 'posted' | 'cancelled';
  lines: StockMovementLineView[];
  createdByName: string;
  postedByName: string | null;
  postedAt: string | null;
  updatedAt: string;
}
