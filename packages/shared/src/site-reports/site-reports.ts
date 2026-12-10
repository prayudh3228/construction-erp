import { z } from 'zod';
export const siteMeasurementSchema = z.object({
  item: z.string().trim().min(1).max(100),
  quantity: z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/),
  unit: z.string().trim().min(1).max(30),
});
export const siteReportSchema = z.object({
  projectId: z.string().uuid(),
  reportDate: z.string().date(),
  weather: z.string().trim().max(80).optional(),
  workforceCount: z.number().int().min(0).max(100000),
  workCompleted: z.string().trim().min(1).max(3000),
  delays: z.array(z.string().trim().min(1).max(300)).max(50),
  safetyIssues: z.array(z.string().trim().min(1).max(300)).max(50),
  tomorrowPlan: z.string().trim().max(2000).optional(),
  measurements: z.array(siteMeasurementSchema).max(100),
  note: z.string().trim().max(1000).optional(),
});
export const siteReportActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export type SiteReportValues = z.infer<typeof siteReportSchema>;
