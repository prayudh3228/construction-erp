import { type ClosureSaveInput, type ProjectClosureView, type ClosureTemplate } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
const row = z.custom<ProjectClosureView>((v) => typeof v === 'object' && v !== null);
const path = (id: string) => `/projects/${id}/closure`;
export const useProjectClosure = (id?: string) =>
  useQuery({
    queryKey: ['project-closure', id],
    queryFn: () => apiFetch(path(id!), { schema: row.nullable() }),
    enabled: !!id,
  });
export const useProjectClosureTemplate = (id?: string) =>
  useQuery({
    queryKey: ['project-closure-template', id],
    queryFn: () =>
      apiFetch(`/projects/${id}/closure/template`, {
        schema: z.custom<ClosureTemplate>((v) => typeof v === 'object' && v !== null),
      }),
    enabled: !!id,
  });
export const useSaveProjectClosure = (id: string) => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: ClosureSaveInput) =>
      apiFetch(path(id), { method: 'PUT', body: v, schema: row }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: ['project-closure', id] });
    },
  });
};
export const useAdminClosureTemplate = () =>
  useQuery({
    queryKey: ['admin', 'project-closure-template'],
    queryFn: () =>
      apiFetch('/admin/settings/project-closure', {
        schema: z.custom<ClosureTemplate & { updatedAt?: string; updatedByName?: string | null }>(
          (v) => typeof v === 'object' && v !== null,
        ),
      }),
  });
export const useSaveAdminClosureTemplate = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: ClosureTemplate) =>
      apiFetch('/admin/settings/project-closure', {
        method: 'PUT',
        body: v,
        schema: z.custom<ClosureTemplate & { updatedAt: string; updatedByName: string | null }>(
          (v) => typeof v === 'object' && v !== null,
        ),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: ['admin', 'project-closure-template'] });
      await q.invalidateQueries({ queryKey: ['project-closure-template'] });
    },
  });
};
export const useProjectClosureAction = (id: string, action: 'submit' | 'approve' | 'return') => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: { expectedUpdatedAt: string; note?: string }) =>
      apiFetch(`${path(id)}/${action}`, { method: 'POST', body: v, schema: row }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: ['project-closure', id] });
    },
  });
};
