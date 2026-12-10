import { z } from 'zod';
const isoDate = z.string().date();

const paise = z.string().regex(/^\d{1,15}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
export const createSiteFundSchema = z.object({
  projectId: z.string().uuid(),
  date: isoDate,
  custodian: text(120),
  purpose: text(500),
  amountPaise: paise,
});
export const updateSiteFundSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: createSiteFundSchema,
});
export const siteFundActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export const settleSiteFundSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime({ offset: true }),
    settledOn: isoDate,
    expenses: z
      .array(
        z.object({
          date: isoDate,
          description: text(240),
          category: text(100),
          amountPaise: paise,
          receiptReference: z.string().trim().max(120).optional(),
        }),
      )
      .max(100),
    returnedPaise: paise,
    note: z.string().trim().max(500).optional(),
  })
  .refine(
    (v) =>
      v.expenses.reduce((s, x) => s + BigInt(x.amountPaise), 0n) + BigInt(v.returnedPaise) > 0n,
    {
      path: ['expenses'],
      message: 'Enter expenses or a cash return.',
    },
  );
export type CreateSiteFund = z.infer<typeof createSiteFundSchema>;
export type UpdateSiteFund = z.infer<typeof updateSiteFundSchema>;
export type SettleSiteFund = z.infer<typeof settleSiteFundSchema>;
export type SiteFundView = {
  id: string;
  number: string | null;
  projectId: string;
  projectCode: string;
  date: string;
  custodian: string;
  purpose: string;
  amountPaise: string;
  status: 'draft' | 'submitted' | 'approved' | 'issued' | 'settled' | 'returned';
  returnedPaise: string;
  updatedAt: string;
  expenses: Array<{
    id: string;
    date: string;
    description: string;
    category: string;
    amountPaise: string;
    receiptReference: string | null;
  }>;
};
