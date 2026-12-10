import {
  type AddIndentLinesRequest,
  type CreateIndentRequest,
  type IndentDetail,
  type IndentLineChangeResult,
  type IndentStatus,
  type IndentSummary,
  type MaterialView,
  type PurchaseSettings,
  type PurchaseSettingsView,
  type UpdateIndentLineRequest,
  type UpdateIndentRequest,
} from '@erp/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';

/** Phase 10 calls: indents (material requests) and the purchase settings. Tests swap in fakes. */

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const enc = encodeURIComponent;
const query = (params: Record<string, string | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  const text = q.toString();
  return text ? `?${text}` : '';
};

export interface IndentListFilter {
  projectId?: string | undefined;
  status?: IndentStatus | undefined;
}

export interface IndentsClient {
  /** Newest first; every visible project when no project is given. */
  list(filter?: IndentListFilter): Promise<IndentSummary[]>;
  get(id: string): Promise<IndentDetail>;
  create(input: CreateIndentRequest): Promise<IndentSummary>;
  update(id: string, input: UpdateIndentRequest): Promise<IndentSummary>;
  addLines(id: string, input: AddIndentLinesRequest): Promise<IndentLineChangeResult>;
  updateLine(
    id: string,
    lineId: string,
    input: UpdateIndentLineRequest,
  ): Promise<IndentLineChangeResult>;
  removeLine(
    id: string,
    lineId: string,
    expectedUpdatedAt: string,
  ): Promise<IndentLineChangeResult>;
  submit(id: string, expectedUpdatedAt: string, overBudgetReason?: string): Promise<IndentSummary>;
  withdraw(id: string, expectedUpdatedAt: string): Promise<IndentSummary>;
  approve(id: string, expectedUpdatedAt: string, note?: string): Promise<IndentSummary>;
  returnToDraft(id: string, expectedUpdatedAt: string, reason: string): Promise<IndentSummary>;
  reject(id: string, expectedUpdatedAt: string, reason: string): Promise<IndentSummary>;
  cancel(id: string, expectedUpdatedAt: string, reason: string): Promise<IndentSummary>;
  remove(id: string): Promise<void>;
  exportCsv(filter?: IndentListFilter): Promise<void>;
  getSettings(): Promise<PurchaseSettingsView>;
  /** Only the fields given change (the API accepts a partial body). */
  saveSettings(input: Partial<PurchaseSettings>): Promise<PurchaseSettingsView>;
  /** The material list that indent lines are picked from (Q12). */
  listMaterials(): Promise<MaterialView[]>;
}

const path = (id: string) => `/indents/${enc(id)}`;
const post = (p: string, body: unknown) =>
  apiFetch(p, { method: 'POST', body, schema: as<IndentSummary>() });

export const httpIndentsClient: IndentsClient = {
  list: (filter) => apiFetch(`/indents${query({ ...filter })}`, { schema: list<IndentSummary>() }),
  get: (id) => apiFetch(path(id), { schema: as<IndentDetail>() }),
  create: (input) => post('/indents', input),
  update: (id, input) =>
    apiFetch(path(id), { method: 'PATCH', body: input, schema: as<IndentSummary>() }),
  addLines: (id, input) =>
    apiFetch(`${path(id)}/lines`, {
      method: 'POST',
      body: input,
      schema: as<IndentLineChangeResult>(),
    }),
  updateLine: (id, lineId, input) =>
    apiFetch(`${path(id)}/lines/${enc(lineId)}`, {
      method: 'PATCH',
      body: input,
      schema: as<IndentLineChangeResult>(),
    }),
  removeLine: (id, lineId, expectedUpdatedAt) =>
    apiFetch(`${path(id)}/lines/${enc(lineId)}${query({ expectedUpdatedAt })}`, {
      method: 'DELETE',
      schema: as<IndentLineChangeResult>(),
    }),
  submit: (id, expectedUpdatedAt, overBudgetReason) =>
    post(`${path(id)}/submit`, {
      expectedUpdatedAt,
      ...(overBudgetReason ? { overBudgetReason } : {}),
    }),
  withdraw: (id, expectedUpdatedAt) => post(`${path(id)}/withdraw`, { expectedUpdatedAt }),
  approve: (id, expectedUpdatedAt, note) =>
    post(`${path(id)}/approve`, { expectedUpdatedAt, ...(note ? { note } : {}) }),
  returnToDraft: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/return`, { expectedUpdatedAt, reason }),
  reject: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/reject`, { expectedUpdatedAt, reason }),
  cancel: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/cancel`, { expectedUpdatedAt, reason }),
  remove: (id) => apiFetch(path(id), { method: 'DELETE' }),
  exportCsv: (filter) => downloadCsv(`/indents/export${query({ ...filter })}`, 'indents.csv'),
  getSettings: () => apiFetch('/admin/settings/purchase', { schema: as<PurchaseSettingsView>() }),
  saveSettings: (input) =>
    apiFetch('/admin/settings/purchase', {
      method: 'PUT',
      body: input,
      schema: as<PurchaseSettingsView>(),
    }),
  listMaterials: () => apiFetch('/materials', { schema: list<MaterialView>() }),
};

let indents: IndentsClient = httpIndentsClient;
export const indentsClient = (): IndentsClient => indents;
export function setIndentsClient(next: IndentsClient): void {
  indents = next;
}

export const indentKeys = {
  all: ['indents'] as const,
  list: (filter: IndentListFilter = {}) =>
    ['indents', 'list', filter.projectId ?? 'all', filter.status ?? 'any'] as const,
  one: (id: string) => ['indents', 'one', id] as const,
  settings: ['purchase', 'settings'] as const,
  materials: ['purchase', 'materials'] as const,
};

/** Any indent change can move other indents' budget checks, so the lists and details refresh. */
export function invalidateIndents(queryClient: QueryClient): Promise<unknown> {
  return queryClient.invalidateQueries({ queryKey: indentKeys.all });
}

export function useIndents(filter: IndentListFilter = {}, enabled = true) {
  return useQuery({
    queryKey: indentKeys.list(filter),
    queryFn: () => indentsClient().list(filter),
    enabled,
  });
}

export function useIndent(id: string, enabled = true) {
  return useQuery({
    queryKey: indentKeys.one(id),
    queryFn: () => indentsClient().get(id),
    enabled: enabled && id !== '',
  });
}

/** One mutation that refreshes the indent lists and details when it succeeds. */
function useIndentMutation<TVars, TResult>(run: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => invalidateIndents(queryClient),
  });
}

export const useCreateIndent = () =>
  useIndentMutation((input: CreateIndentRequest) => indentsClient().create(input));
export const useUpdateIndent = () =>
  useIndentMutation((v: { id: string; input: UpdateIndentRequest }) =>
    indentsClient().update(v.id, v.input),
  );
export const useAddIndentLines = () =>
  useIndentMutation((v: { id: string; input: AddIndentLinesRequest }) =>
    indentsClient().addLines(v.id, v.input),
  );
export const useUpdateIndentLine = () =>
  useIndentMutation((v: { id: string; lineId: string; input: UpdateIndentLineRequest }) =>
    indentsClient().updateLine(v.id, v.lineId, v.input),
  );
export const useRemoveIndentLine = () =>
  useIndentMutation((v: { id: string; lineId: string; expectedUpdatedAt: string }) =>
    indentsClient().removeLine(v.id, v.lineId, v.expectedUpdatedAt),
  );
export const useSubmitIndent = () =>
  useIndentMutation((v: { id: string; expectedUpdatedAt: string; overBudgetReason?: string }) =>
    indentsClient().submit(v.id, v.expectedUpdatedAt, v.overBudgetReason),
  );
export const useWithdrawIndent = () =>
  useIndentMutation((v: { id: string; expectedUpdatedAt: string }) =>
    indentsClient().withdraw(v.id, v.expectedUpdatedAt),
  );
export const useApproveIndent = () =>
  useIndentMutation((v: { id: string; expectedUpdatedAt: string; note?: string }) =>
    indentsClient().approve(v.id, v.expectedUpdatedAt, v.note),
  );
export const useReturnIndent = () =>
  useIndentMutation((v: { id: string; expectedUpdatedAt: string; reason: string }) =>
    indentsClient().returnToDraft(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useRejectIndent = () =>
  useIndentMutation((v: { id: string; expectedUpdatedAt: string; reason: string }) =>
    indentsClient().reject(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useCancelIndent = () =>
  useIndentMutation((v: { id: string; expectedUpdatedAt: string; reason: string }) =>
    indentsClient().cancel(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useDeleteIndent = () => useIndentMutation((id: string) => indentsClient().remove(id));

export function usePurchaseSettings(enabled = true) {
  return useQuery({
    queryKey: indentKeys.settings,
    queryFn: () => indentsClient().getSettings(),
    enabled,
  });
}

export function useSavePurchaseSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<PurchaseSettings>) => indentsClient().saveSettings(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(indentKeys.settings, saved);
      // The over-budget rule on open indents and the RFQ comparisons come from these settings.
      void queryClient.invalidateQueries({ queryKey: ['rfqs'] });
      return invalidateIndents(queryClient);
    },
  });
}

/** The material list; it rarely changes, so it is kept for the session. */
export function useMaterials(enabled = true) {
  return useQuery({
    queryKey: indentKeys.materials,
    queryFn: () => indentsClient().listMaterials(),
    staleTime: Infinity,
    enabled,
  });
}
