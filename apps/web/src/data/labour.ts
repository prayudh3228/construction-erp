import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
const list = z.array(z.custom<Record<string, unknown>>((x) => !!x && typeof x === 'object'));
const obj = z.custom<Record<string, unknown>>((x) => !!x && typeof x === 'object');
const key = ['labour'] as const;
export const useLabourStatements = () =>
  useQuery({ queryKey: key, queryFn: () => apiFetch('/labour-statements', { schema: list }) });
export const useLabourOptions = () =>
  useQuery({
    queryKey: [...key, 'options'],
    queryFn: () => apiFetch('/labour-statements/options', { schema: obj }),
  });
export const useCreateLabourStatement = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch('/labour-statements', { method: 'POST', body, schema: obj }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useLabourAction = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      expectedUpdatedAt,
    }: {
      id: string;
      action: 'submit' | 'approve' | 'paid';
      expectedUpdatedAt: string;
    }) =>
      apiFetch(`/labour-statements/${id}/${action}`, {
        method: 'POST',
        body: { expectedUpdatedAt },
        schema: obj,
      }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
