import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
const list = z.array(z.custom<Record<string, unknown>>((x) => !!x && typeof x === 'object'));
const obj = z.custom<Record<string, unknown>>((x) => !!x && typeof x === 'object');
const key = ['employee-exits'] as const;
export const useEmployeeExits = () =>
  useQuery({ queryKey: key, queryFn: () => apiFetch('/employee-exits', { schema: list }) });
export const useCreateExit = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch('/employee-exits', { method: 'POST', body, schema: obj }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useUpdateExit = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: unknown;
    }) =>
      apiFetch(`/employee-exits/${id}`, {
        method: 'PATCH',
        body: { expectedUpdatedAt, values },
        schema: obj,
      }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useExitAction = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      expectedUpdatedAt,
    }: {
      id: string;
      action: 'submit' | 'approve' | 'complete';
      expectedUpdatedAt: string;
    }) =>
      apiFetch(`/employee-exits/${id}/${action}`, {
        method: 'POST',
        body: { expectedUpdatedAt },
        schema: obj,
      }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
