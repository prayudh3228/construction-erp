import { z } from 'zod';

const paise = z.string().regex(/^\d{1,15}$/);
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const payrollPolicySchema = z.object({
  effectiveFrom: z.string().date(),
  employeePfRateBp: z.number().int().min(0).max(10000),
  employeeEsiRateBp: z.number().int().min(0).max(10000),
  incomeTaxRateBp: z.number().int().min(0).max(10000),
  employerPfRateBp: z.number().int().min(0).max(10000),
  employerEsiRateBp: z.number().int().min(0).max(10000),
  professionalTaxMonthlyPaise: paise,
  incomeTaxMonthlyPaise: paise,
  note: z.string().trim().max(500).optional(),
});
export const employeePaySchema = z.object({
  employeeId: z.string().uuid(),
  effectiveFrom: z.string().date(),
  monthlyGrossPaise: paise,
  note: z.string().trim().max(500).optional(),
});
export const payrollRunSchema = z.object({ period: month });
export const payrollActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export type PayrollPolicyInput = z.infer<typeof payrollPolicySchema>;
export type EmployeePayInput = z.infer<typeof employeePaySchema>;
export type PayrollRunInput = z.infer<typeof payrollRunSchema>;
export type PayrollRunView = {
  id: string;
  period: string;
  status: 'draft' | 'submitted' | 'approved' | 'paid';
  employeeCount: number;
  grossPaise: string;
  employeeDeductionsPaise: string;
  employerContributionsPaise: string;
  netPaise: string;
  updatedAt: string;
  slips: Array<{
    id: string;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    calendarDays: number;
    payableDays: number;
    grossPaise: string;
    employeePfPaise: string;
    employeeEsiPaise: string;
    professionalTaxPaise: string;
    incomeTaxPaise: string;
    employerContributionsPaise: string;
    netPaise: string;
  }>;
};
