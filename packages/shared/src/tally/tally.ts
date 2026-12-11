import { z } from 'zod';

const paise = z.string().regex(/^\d{1,15}$/);
export const tallyMappingSchema = z.object({
  mappings: z
    .array(
      z.object({ accountId: z.string().uuid(), ledgerName: z.string().trim().min(1).max(120) }),
    )
    .max(500),
});
export const tallyOpeningImportSchema = z
  .object({
    sourceName: z.string().trim().min(1).max(200),
    sourceReference: z.string().trim().min(1).max(120),
    asOfDate: z.string().date(),
    rows: z
      .array(z.object({ accountId: z.string().uuid(), debitPaise: paise, creditPaise: paise }))
      .min(1)
      .max(1000),
  })
  .refine(
    (v) =>
      v.rows.every((row) => (BigInt(row.debitPaise) === 0n) !== (BigInt(row.creditPaise) === 0n)),
    {
      path: ['rows'],
      message: 'Each opening row must have a debit or a credit, not both or neither.',
    },
  )
  .refine(
    (v) =>
      v.rows.reduce((s, row) => s + BigInt(row.debitPaise), 0n) ===
      v.rows.reduce((s, row) => s + BigInt(row.creditPaise), 0n),
    {
      path: ['rows'],
      message: 'Opening debits and credits must balance.',
    },
  );
export const tallyExportQuerySchema = z
  .object({ from: z.string().date(), to: z.string().date() })
  .refine((v) => v.from <= v.to);
export const tallyExportSchema = tallyExportQuerySchema.extend({
  companyName: z.string().trim().min(1).max(120),
  voucherType: z.string().trim().min(1).max(80),
});
export const tallyReconciliationQuerySchema = z.object({ batchId: z.string().uuid() });
export type TallyMappingInput = z.infer<typeof tallyMappingSchema>;
export type TallyOpeningImportInput = z.infer<typeof tallyOpeningImportSchema>;
export type TallyExportQuery = z.infer<typeof tallyExportQuerySchema>;
export type TallyExportInput = z.infer<typeof tallyExportSchema>;
export type TallyAccountMapping = {
  accountId: string;
  code: string;
  name: string;
  ledgerName: string | null;
  active: boolean;
};
export type TallyOpeningBatchView = {
  id: string;
  sourceName: string;
  sourceReference: string;
  asOfDate: string;
  rowCount: number;
  debitPaise: string;
  creditPaise: string;
  createdAt: string;
};
export type TallyExportView = {
  id: string;
  from: string;
  to: string;
  createdAt: string;
  journalCount: number;
  xml: string;
  csv: string;
};
export type TallyReconciliationView = {
  batchId: string;
  asOfDate: string;
  rows: Array<{
    accountId: string;
    code: string;
    erpName: string;
    tallyName: string;
    erpBalancePaise: string;
    tallyBalancePaise: string;
    variancePaise: string;
  }>;
  balanced: boolean;
};
