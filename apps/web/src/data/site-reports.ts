import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
const list = z.array(z.custom<Record<string, unknown>>((x) => !!x && typeof x === 'object'));
const obj = z.custom<Record<string, unknown>>((x) => !!x && typeof x === 'object');
const key = ['site-reports'] as const;
export const useSiteReports = (projectId?: string) =>
  useQuery({
    queryKey: [...key, projectId],
    queryFn: () =>
      apiFetch(`/site-reports${projectId ? `?projectId=${projectId}` : ''}`, { schema: list }),
  });
export const useCreateSiteReport = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => apiFetch('/site-reports', { method: 'POST', body, schema: obj }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useUpdateSiteReport = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: Record<string, unknown>;
    }) =>
      apiFetch(`/site-reports/${id}`, {
        method: 'PATCH',
        body: { ...values, expectedUpdatedAt },
        schema: obj,
      }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useSiteReportAction = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      expectedUpdatedAt,
    }: {
      id: string;
      action: 'submit' | 'approve';
      expectedUpdatedAt: string;
    }) =>
      apiFetch(`/site-reports/${id}/${action}`, {
        method: 'POST',
        body: { expectedUpdatedAt },
        schema: obj,
      }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
