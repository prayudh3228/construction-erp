import {
  type CreateTdsRate,
  type TdsCategoryView,
  type TdsCategorySettings,
  type CreateTdsDeposit,
  type TdsRegisterView,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const list = z.custom<TdsCategoryView[]>((v) => Array.isArray(v));
export const tdsClient = {
  list: () => apiFetch('/admin/settings/tds', { schema: list }),
  updateCategory: (key: string, value: Omit<TdsCategorySettings, 'key'>) =>
    apiFetch(`/admin/settings/tds/categories/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: value,
      schema: list,
    }),
  addRate: (value: CreateTdsRate) =>
    apiFetch('/admin/settings/tds/rates', { method: 'POST', body: value, schema: list }),
  removeRate: (id: string) =>
    apiFetch(`/admin/settings/tds/rates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      schema: list,
    }),
  register: (taxYear?: string) => {
    const query = taxYear ? `?taxYear=${encodeURIComponent(taxYear)}` : '';
    return apiFetch(`/tds/register${query}`, {
      schema: z.custom<TdsRegisterView>((v) => typeof v === 'object' && v !== null),
    });
  },
  recordDeposit: (input: CreateTdsDeposit) =>
    apiFetch('/tds/deposits', {
      method: 'POST',
      body: input,
      schema: z.custom<TdsRegisterView>((v) => typeof v === 'object' && v !== null),
    }),
};
const key = ['tds-settings'];
export function useTdsSettings(enabled = true) {
  return useQuery({ queryKey: key, queryFn: tdsClient.list, enabled });
}

export function useTdsRegister(taxYear?: string, enabled = true) {
  return useQuery({
    queryKey: ['tds-register', taxYear ?? 'current'],
    queryFn: () => tdsClient.register(taxYear),
    enabled,
  });
}
export function useRecordTdsDeposit() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: tdsClient.recordDeposit,
    onSuccess: () => q.invalidateQueries({ queryKey: ['tds-register'] }),
  });
}
export function useTdsSettingsMutation() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (
      x:
        | { op: 'category'; key: string; value: Omit<TdsCategorySettings, 'key'> }
        | { op: 'rate'; value: CreateTdsRate }
        | { op: 'remove'; id: string },
    ) => {
      if (x.op === 'category') return tdsClient.updateCategory(x.key, x.value);
      if (x.op === 'rate') return tdsClient.addRate(x.value);
      return tdsClient.removeRate(x.id);
    },
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
}
