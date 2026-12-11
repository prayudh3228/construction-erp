import {
  type ComplianceArea,
  type ComplianceRecordInput,
  type ComplianceRecordView,
  type ComplianceStatus,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
const row = z.custom<ComplianceRecordView>((v) => typeof v === 'object' && v !== null);
const rows = z.array(row);
export const useComplianceRecords = (area: ComplianceArea, projectId?: string) =>
  useQuery({
    queryKey: ['compliance', area, projectId],
    queryFn: () =>
      apiFetch(`/compliance/${area}${projectId ? `?projectId=${projectId}` : ''}`, {
        schema: rows,
      }),
  });
export const useCreateComplianceRecord = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: ComplianceRecordInput) =>
      apiFetch(`/compliance/${v.area}`, { method: 'POST', body: v, schema: row }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: ['compliance'] });
    },
  });
};
export const useUpdateComplianceStatus = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: string;
      area: ComplianceArea;
      status: ComplianceStatus;
      expectedUpdatedAt: string;
    }) =>
      apiFetch(`/compliance/${v.area}/${v.id}`, {
        method: 'PATCH',
        body: { status: v.status, expectedUpdatedAt: v.expectedUpdatedAt },
        schema: row,
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: ['compliance'] });
    },
  });
};
