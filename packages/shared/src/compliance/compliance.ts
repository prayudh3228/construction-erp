import { z } from 'zod';

export const COMPLIANCE_AREAS = ['quality', 'safety', 'legal'] as const;
export type ComplianceArea = (typeof COMPLIANCE_AREAS)[number];
export const COMPLIANCE_STATUSES = ['open', 'in_progress', 'closed'] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const complianceRecordSchema = z.object({
  projectId: z.string().uuid(),
  area: z.enum(COMPLIANCE_AREAS),
  category: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).optional().default(''),
  dueDate: z.string().date().nullable().optional(),
  status: z.enum(COMPLIANCE_STATUSES).default('open'),
});
export type ComplianceRecordInput = z.input<typeof complianceRecordSchema>;
export type ComplianceRecordView = {
  id: string;
  projectId: string;
  projectCode: string;
  area: ComplianceArea;
  category: string;
  title: string;
  description: string;
  dueDate: string | null;
  status: ComplianceStatus;
  createdByName: string;
  updatedAt: string;
};
