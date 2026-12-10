import {
  type CreateJournal,
  type JournalAccountView,
  type JournalView,
  type TrialBalanceRow,
  type UpdateJournalAccounts,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
export const journalsClient = {
  list: () => apiFetch('/journals', { schema: list<JournalView>() }),
  accounts: () => apiFetch('/journals/accounts', { schema: list<JournalAccountView>() }),
  settingsAccounts: () =>
    apiFetch('/admin/settings/journals/accounts', { schema: list<JournalAccountView>() }),
  saveAccounts: (input: UpdateJournalAccounts) =>
    apiFetch('/admin/settings/journals/accounts', {
      method: 'PUT',
      body: input,
      schema: list<JournalAccountView>(),
    }),
  create: (input: CreateJournal) =>
    apiFetch('/journals', { method: 'POST', body: input, schema: as<JournalView>() }),
  update: (id: string, expectedUpdatedAt: string, values: CreateJournal) =>
    apiFetch(`/journals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { expectedUpdatedAt, values },
      schema: as<JournalView>(),
    }),
  submit: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`/journals/${encodeURIComponent(id)}/submit`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<JournalView>(),
    }),
  approve: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`/journals/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<JournalView>(),
    }),
  return: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`/journals/${encodeURIComponent(id)}/return`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<JournalView>(),
    }),
  trialBalance: (from: string, to: string) =>
    apiFetch(
      `/journals/trial-balance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      {
        schema: as<{
          rows: TrialBalanceRow[];
          debitTotalPaise: string;
          creditTotalPaise: string;
        }>(),
      },
    ),
};
const key = ['journals'];
export function useJournals(enabled = true) {
  return useQuery({ queryKey: key, queryFn: journalsClient.list, enabled });
}
export function useJournalAccounts(enabled = true) {
  return useQuery({
    queryKey: ['journals', 'accounts'],
    queryFn: journalsClient.accounts,
    enabled,
  });
}
export function useJournalSettingsAccounts(enabled = true) {
  return useQuery({
    queryKey: ['journal-settings', 'accounts'],
    queryFn: journalsClient.settingsAccounts,
    enabled,
  });
}
export function useSaveJournalAccounts() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: journalsClient.saveAccounts,
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: ['journal-settings'] });
      await q.invalidateQueries({ queryKey: ['journals', 'accounts'] });
    },
  });
}
export function useCreateJournal() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: journalsClient.create,
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
}
export function useUpdateJournal() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: CreateJournal;
    }) => journalsClient.update(id, expectedUpdatedAt, values),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
}
function useActionMutation(
  fn: (id: string, expectedUpdatedAt: string, note: string) => Promise<JournalView>,
) {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      expectedUpdatedAt,
      note,
    }: {
      id: string;
      expectedUpdatedAt: string;
      note: string;
    }) => fn(id, expectedUpdatedAt, note),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
}
export const useSubmitJournal = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      journalsClient.submit(id, expectedUpdatedAt),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useApproveJournal = () => useActionMutation(journalsClient.approve);
export const useReturnJournal = () => useActionMutation(journalsClient.return);
export function useTrialBalance(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: ['journals', 'trial-balance', from, to],
    queryFn: () => journalsClient.trialBalance(from, to),
    enabled: enabled && !!from && !!to,
  });
}
