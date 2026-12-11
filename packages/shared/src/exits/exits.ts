import { z } from 'zod';
const paise = z.string().regex(/^\d{1,15}$/);
export const exitClearanceSchema = z.object({
  department: z.string().trim().min(1).max(80),
  cleared: z.boolean(),
  note: z.string().trim().max(300).optional(),
});
const employeeExitObjectSchema = z.object({
  employeeId: z.string().uuid(),
  lastWorkingDate: z.string().date(),
  reason: z.string().trim().min(1).max(500),
  clearances: z.array(exitClearanceSchema).min(1).max(30),
  grossSettlementPaise: paise,
  deductionsPaise: paise,
  note: z.string().trim().max(500).optional(),
});
export const employeeExitSchema = employeeExitObjectSchema.refine(
  (v) => BigInt(v.deductionsPaise) <= BigInt(v.grossSettlementPaise),
  'Deductions cannot exceed gross settlement',
);
export const employeeExitUpdateSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: employeeExitObjectSchema.omit({ employeeId: true }),
});
export const employeeExitActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export type EmployeeExitInput = z.infer<typeof employeeExitSchema>;
export type EmployeeExitValues = Omit<EmployeeExitInput, 'employeeId'>;
