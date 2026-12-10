import { z } from 'zod';
const paise = z.string().regex(/^\d{1,15}$/);
export const labourLineSchema = z.object({
  trade: z.string().trim().min(1).max(80),
  workerDays: z.number().int().min(1).max(100000),
  ratePerDayPaise: paise,
});
export const labourStatementSchema = z.object({
  projectId: z.string().uuid(),
  contractorId: z.string().uuid(),
  period: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  deductionPaise: paise,
  lines: z.array(labourLineSchema).min(1).max(100),
  note: z.string().trim().max(500).optional(),
});
export const labourActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export type LabourStatementInput = z.infer<typeof labourStatementSchema>;
export type LabourLineInput = z.infer<typeof labourLineSchema>;
