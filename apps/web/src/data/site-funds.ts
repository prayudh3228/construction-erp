import { type CreateSiteFund, type SettleSiteFund, type SiteFundView } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const view = z.custom<SiteFundView>((v) => typeof v === 'object' && v !== null);
const list = z.custom<SiteFundView[]>((v) => Array.isArray(v));
const key = ['site-funds'] as const;
export const siteFundsClient = {
  list: () => apiFetch('/site-funds', { schema: list }),
  create: (value: CreateSiteFund) =>
    apiFetch('/site-funds', { method: 'POST', body: value, schema: view }),
  update: (id: string, expectedUpdatedAt: string, values: CreateSiteFund) =>
    apiFetch(`/site-funds/${id}`, {
      method: 'PATCH',
      body: { expectedUpdatedAt, values },
      schema: view,
    }),
  action: (
    id: string,
    action: 'submit' | 'approve' | 'return' | 'issue',
    expectedUpdatedAt: string,
    note?: string,
  ) =>
    apiFetch(`/site-funds/${id}/${action}`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: view,
    }),
  settle: (id: string, values: SettleSiteFund) =>
    apiFetch(`/site-funds/${id}/settle`, { method: 'POST', body: values, schema: view }),
};
export function useSiteFunds(enabled = true) {
  return useQuery({ queryKey: key, queryFn: siteFundsClient.list, enabled });
}
export function useSiteFundMutation() {
  const query = useQueryClient();
  return useMutation({
    mutationFn: (
      input:
        | { op: 'create'; values: CreateSiteFund }
        | { op: 'update'; id: string; expectedUpdatedAt: string; values: CreateSiteFund }
        | {
            op: 'action';
            id: string;
            action: 'submit' | 'approve' | 'return' | 'issue';
            expectedUpdatedAt: string;
            note?: string;
          }
        | { op: 'settle'; id: string; values: SettleSiteFund },
    ) => {
      if (input.op === 'create') return siteFundsClient.create(input.values);
      if (input.op === 'update')
        return siteFundsClient.update(input.id, input.expectedUpdatedAt, input.values);
      if (input.op === 'action')
        return siteFundsClient.action(input.id, input.action, input.expectedUpdatedAt, input.note);
      return siteFundsClient.settle(input.id, input.values);
    },
    onSuccess: () => query.invalidateQueries({ queryKey: key }),
  });
}
