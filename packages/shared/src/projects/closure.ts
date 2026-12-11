import { z } from 'zod';
export const closureChecklistItemSchema = z.object({
  key: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(160),
  complete: z.boolean(),
  note: z.string().trim().max(500).optional().default(''),
});
export const closureSaveSchema = z.object({
  items: z.array(closureChecklistItemSchema).min(1).max(80),
  note: z.string().trim().max(4000).optional().default(''),
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
});
export const closureActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(1000).optional().default(''),
});
export type ClosureSaveInput = z.input<typeof closureSaveSchema>;
export type ClosureItem = z.infer<typeof closureChecklistItemSchema>;
export type ProjectClosureView = {
  id: string;
  projectId: string;
  projectCode: string;
  status: 'draft' | 'submitted' | 'approved' | 'returned';
  items: ClosureItem[];
  note: string;
  updatedAt: string;
  requestedByName: string | null;
  approvedByName: string | null;
};
export const closureTemplateSchema = z
  .object({
    checklist: z
      .array(closureChecklistItemSchema.omit({ complete: true, note: true }))
      .min(1)
      .max(80),
  })
  .superRefine((v, ctx) => {
    const keys = v.checklist.map((x) => x.key);
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({
        code: 'custom',
        path: ['checklist'],
        message: 'Checklist item keys must be unique.',
      });
  });
export type ClosureTemplate = z.infer<typeof closureTemplateSchema>;
